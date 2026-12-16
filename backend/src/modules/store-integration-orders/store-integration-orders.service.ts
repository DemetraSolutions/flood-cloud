import { MongoServerError } from 'mongodb';
import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { isPublicOrder } from '../public-orders/public-orders.origin.ts';
import { createPublicOrdersRepository } from '../public-orders/public-orders.repository.ts';
import type { PublicOrdersRepository } from '../public-orders/public-orders.repository.ts';
import { OPEN_STATUSES, canTransition, statusOf, typeOf } from '../public-orders/public-orders.states.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import { buildOrderChanges, providerIdOf } from './store-integration-orders.document.ts';
import type { IntegrationOrdersIndexGuard } from './store-integration-orders.indexes.ts';
import { storeOrderItem } from './store-integration-orders.mapper.ts';
import type { StoreOrderItem } from './store-integration-orders.mapper.ts';
import { createStoreIntegrationOrdersRepository } from './store-integration-orders.repository.ts';
import type { StoreIntegrationOrdersRepository } from './store-integration-orders.repository.ts';
import { STORE_ORDERS_MAX_LIMIT } from './store-integration-orders.schemas.ts';
import type { PutOrderBody, ReceiptBody, StatusBody, StoreOrdersQuery } from './store-integration-orders.schemas.ts';

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StoreIntegrationOrdersContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** A page of the orders: the items and where the next page starts, `null` on the last one. */
export interface StoreOrdersPage {
  readonly items: readonly StoreOrderItem[];
  readonly next: ObjectId | null;
}

/** The orders of the integrations for the server of a point of sale (step OI). */
export interface StoreIntegrationOrdersService {
  /**
   * A page of the orders of the point of sale of the key, in the order of their ids.
   *
   * @param ctx The store key and the verified access.
   * @param query The validated query.
   */
  list(ctx: StoreIntegrationOrdersContext, query: StoreOrdersQuery): Promise<StoreOrdersPage>;
  /**
   * One order of the point of sale of the key.
   *
   * @param ctx The store key and the verified access.
   * @param orderId The id of the path: the one the store chose, or the `_id` of a provider's order.
   * @throws {AppError} `NOT_FOUND` when the point of sale has no such order (an order of another point of sale or group is the same answer).
   */
  get(ctx: StoreIntegrationOrdersContext, orderId: string): Promise<StoreOrderItem>;
  /**
   * Creates or replaces an order (idempotent): the fields this backend owns are replaced by the body, the others of an existing order survive.
   *
   * @param ctx The store key and the verified access.
   * @param orderId The id of the path.
   * @param body The validated body.
   * @returns The order and whether it was created.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the unique index is not there; `CONFLICT` (`orderId` / `orderConflict`) when the key is held by an order of another point of sale (it is left as it is), and (`orderId` / `publicOrder`) when the id is the one of an order of the
   * public API, which the store never replaces.
   */
  put(ctx: StoreIntegrationOrdersContext, orderId: string, body: PutOrderBody): Promise<{ readonly item: StoreOrderItem; readonly created: boolean }>;
  /**
   * Takes an order in charge (idempotent): marks it received, keeps the first `receivedAt`, and records the outcome and the reason when given.
   *
   * @param ctx The store key and the verified access.
   * @param orderId The id of the path.
   * @param body The validated body.
   * @throws {AppError} `NOT_FOUND` when the point of sale has no such order; `CONFLICT` (`orderId` / `publicOrder`) when it is an order of the public API (it changes state through {@link StoreIntegrationOrdersService.setStatus}).
   */
  receipt(ctx: StoreIntegrationOrdersContext, orderId: string, body: ReceiptBody): Promise<void>;
  /**
   * Deletes an order of the point of sale of the key; nothing happens when there is none. An order of the public API is never deleted: the integrator must still read it. The store ends it: it goes to `canceled` (`canceledBy: 'store'`) unless it is in a final state already.
   *
   * @param ctx The store key and the verified access.
   * @param orderId The id of the path.
   */
  remove(ctx: StoreIntegrationOrdersContext, orderId: string): Promise<void>;
  /**
   * Moves an order of the public API to a state, as the store (idempotent: the state it is in already is no write, except a new estimate of an order that is still open). The order is read and the move decided on the state it has; if another write moved it in between, it is read
   * again and decided on the new state. Nothing is recorded as an event: the store is the one that moved the order.
   *
   * @param ctx The store key and the verified access.
   * @param orderId The id of the path (the `id` of the order).
   * @param body The validated body.
   * @throws {AppError} `NOT_FOUND` when the point of sale has no such order; `CONFLICT` (`orderId` / `notPublic`) when it is an order of a provider, (`status` / `canceled`) when it is canceled already and (`status` / `invalidTransition`) when the move is not allowed; `VALIDATION_ERROR`
   * (`eta` / `minimum`) when the estimate is not in the future.
   */
  setStatus(ctx: StoreIntegrationOrdersContext, orderId: string, body: StatusBody): Promise<void>;
}

/** What the service needs. The clock and the repository can be replaced by tests. */
export interface StoreIntegrationOrdersServiceDeps {
  readonly databases: Databases;
  readonly indexes: IntegrationOrdersIndexGuard;
  /** The clock in epoch milliseconds. */
  readonly now: () => number;
  readonly repositoryOver?: (databases: Databases) => StoreIntegrationOrdersRepository;
  readonly publicOrdersOver?: (databases: Databases) => PublicOrdersRepository;
}

/** How many times a change of state is decided again when another write moved the order in between: the state of an order only goes forward, so a few reads are always enough, and the bound keeps a request from looping. */
export const STATUS_ATTEMPTS = 5;

/** The `409` of a change that the state of the order does not allow. */
const statusConflict = (issue: 'canceled' | 'invalidTransition'): AppError => new AppError('CONFLICT', { details: [{ field: 'status', issue }] });

/** The `409` of an order of the public API that the till may not replace, take in charge by receipt or delete. */
const publicOrderConflict = (): AppError => new AppError('CONFLICT', { details: [{ field: 'orderId', issue: 'publicOrder' }] });

/** Whether a failure is the refusal of a duplicate key (a concurrent write of the same new order made it first). */
const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000;

/**
 * Builds the service of the orders of the integrations of a point of sale. The point of sale and the group are the ones of the store key, never of the request. Nothing is recorded in the activity log (it would hold data of customers).
 *
 * @param deps The collaborators.
 */
export function createStoreIntegrationOrdersService(deps: StoreIntegrationOrdersServiceDeps): StoreIntegrationOrdersService {
  const { databases, indexes, now } = deps;
  const repository = (deps.repositoryOver ?? createStoreIntegrationOrdersRepository)(databases);
  const publicOrders = (deps.publicOrdersOver ?? createPublicOrdersRepository)(databases);
  const callerOf = (ctx: StoreIntegrationOrdersContext) => storeCallerOf(ctx.store, null);

  const get: StoreIntegrationOrdersService['get'] = async (ctx, orderId) => {
    const found = await repository.findOne(callerOf(ctx), ctx.access, ctx.store.placeId, orderId);
    if (found === null) {
      throw new AppError('NOT_FOUND');
    }
    return storeOrderItem(found);
  };

  return {
    list: async (ctx, query) => {
      const limit = query.limit ?? STORE_ORDERS_MAX_LIMIT;
      const found = await repository.list(callerOf(ctx), ctx.access, ctx.store.placeId, query, limit + 1);
      const page = found.slice(0, limit);
      return { items: page.map(storeOrderItem), next: found.length > limit ? (page[page.length - 1]!['_id'] as ObjectId) : null };
    },

    get,

    put: async (ctx, orderId, body) => {
      // No order is written without the unique index: the write of an order is a replacement by key, and two orders with one key must never exist.
      if (!(await indexes.ensure(callerOf(ctx), ctx.access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const attempt = () => repository.write(callerOf(ctx), ctx.access, ctx.store.placeId, orderId, buildOrderChanges(body, new Date(now())), new Date(now()));
      let written;
      try {
        written = await attempt();
      } catch (error) {
        if (!isDuplicateKey(error)) {
          throw error;
        }
        // A concurrent write of the same new order committed first: now it is there, and the second attempt is a replacement.
        try {
          written = await attempt();
        } catch (again) {
          // Still a duplicate: the key is held by an order this point of sale does not own, which is never touched.
          throw isDuplicateKey(again) ? new AppError('CONFLICT', { details: [{ field: 'orderId', issue: 'orderConflict' }] }) : again;
        }
      }
      if (written === null) {
        throw publicOrderConflict();
      }
      return { item: storeOrderItem(written.document), created: written.created };
    },

    receipt: async (ctx, orderId, body) => {
      const result = await repository.receipt(callerOf(ctx), ctx.access, ctx.store.placeId, orderId, body.outcome, body.reason, new Date(now()));
      if (result === 'public') {
        throw publicOrderConflict();
      }
      if (result === 'missing') {
        throw new AppError('NOT_FOUND');
      }
    },

    remove: async (ctx, orderId) => {
      await repository.remove(callerOf(ctx), ctx.access, ctx.store.placeId, orderId);
      const id = providerIdOf(orderId);
      if (id !== null) {
        await publicOrders.change(callerOf(ctx), ctx.access, { placeId: ctx.store.placeId }, id, { from: OPEN_STATUSES, to: 'canceled', by: 'store', now: new Date(now()), markReceived: true });
      }
    },

    setStatus: async (ctx, orderId, body) => {
      const at = new Date(now());
      if (body.eta !== undefined && body.eta.getTime() <= at.getTime()) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'eta', issue: 'minimum' }] });
      }
      const { placeId } = ctx.store;
      let found = await repository.findOne(callerOf(ctx), ctx.access, placeId, orderId);
      for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt += 1) {
        if (found === null) {
          throw new AppError('NOT_FOUND');
        }
        if (!isPublicOrder(found)) {
          throw new AppError('CONFLICT', { details: [{ field: 'orderId', issue: 'notPublic' }] });
        }
        const item = storeOrderItem(found);
        const current = statusOf(item.status);
        const type = typeOf(item.type);
        if (current === null || type === null) {
          throw statusConflict('invalidTransition');
        }
        if (current === body.status) {
          // The state it is in already is no write. A new estimate of an order that is still open is the only thing that changes.
          if (body.eta === undefined || body.eta.toISOString() === item.eta || !OPEN_STATUSES.includes(current)) {
            return;
          }
        } else if (current === 'canceled') {
          throw statusConflict('canceled');
        } else if (!canTransition(current, body.status, 'store', type)) {
          throw statusConflict('invalidTransition');
        }
        const changed = await publicOrders.change(callerOf(ctx), ctx.access, { placeId }, found['_id'] as ObjectId, {
          from: [current],
          to: body.status,
          by: 'store',
          now: at,
          markReceived: true,
          ...(body.reason === undefined ? {} : { reason: body.reason }),
          ...(body.eta === undefined ? {} : { eta: body.eta }),
        });
        if (changed !== null) {
          return;
        }
        // Another write moved the order first: decide again on the state it has now.
        found = await repository.findOne(callerOf(ctx), ctx.access, placeId, orderId);
      }
      throw statusConflict('invalidTransition');
    },
  };
}
