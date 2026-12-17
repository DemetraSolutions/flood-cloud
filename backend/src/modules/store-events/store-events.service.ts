import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { storeOrderItem } from '../store-integration-orders/store-integration-orders.mapper.ts';
import type { StoreOrderItem } from '../store-integration-orders/store-integration-orders.mapper.ts';
import { createStoreIntegrationOrdersRepository } from '../store-integration-orders/store-integration-orders.repository.ts';
import type { StoreIntegrationOrdersRepository } from '../store-integration-orders/store-integration-orders.repository.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import { toStorePaymentView } from '../table-payments/table-payments.mapper.ts';
import type { StorePaymentView } from '../table-payments/table-payments.mapper.ts';
import { createTablePaymentsRepository } from '../table-payments/table-payments.repository.ts';
import type { TablePaymentsRepository } from '../table-payments/table-payments.repository.ts';
import { reservationItemOf } from '../store-table-reservations/store-table-reservations.document.ts';
import type { ReservationItem } from '../store-table-reservations/store-table-reservations.document.ts';
import { createStoreTableReservationsRepository } from '../store-table-reservations/store-table-reservations.repository.ts';
import type { StoreTableReservationsRepository } from '../store-table-reservations/store-table-reservations.repository.ts';
import { STORE_EVENTS_MAX_LIMIT, STORE_PRESENCE_STEP_MS } from './store-events.document.ts';
import type { StoreEventResourceKind, StoreEventType, StoredStoreEvent } from './store-events.document.ts';
import { createStoreEventsRepository } from './store-events.repository.ts';
import type { StoreEventsRepository } from './store-events.repository.ts';
import type { StoreEventsMetrics } from './store-events.metrics.ts';
import type { StoreEventsQuery } from './store-events.schemas.ts';

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StoreEventsContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** An event as the store reads it, with the current state of the resource (`null` when it was deleted or is not of this point of sale). */
export interface StoreEventItem {
  readonly seq: number;
  readonly type: StoreEventType;
  readonly occurredAt: string;
  readonly resource: { readonly kind: StoreEventResourceKind; readonly id: string };
  readonly current: StoreOrderItem | ReservationItem | StorePaymentView | null;
}

/** A page of events: the items and the number to pass as `after` to continue, `null` on the last page. */
export interface StoreEventsPage {
  readonly items: readonly StoreEventItem[];
  readonly next: number | null;
}

/** The position of a store: the last number of its registry and the last one it confirmed (`null` when it never did). */
export interface StoreEventsPosition {
  readonly last: number;
  readonly acknowledged: number | null;
}

/** The events of the stores (step OP1): the registry the server of a point of sale reads and confirms. */
export interface StoreEventsService {
  /**
   * Announces after the commit that the registry of a point of sale reached `seq`, so the connection of the store can be told. One repetition on failure; a second failure is logged (ids and the name of the error) and **never** rejects: the event is already stored.
   *
   * @param groupId The group.
   * @param placeId The point of sale.
   * @param seq The number of the last event of the committed transaction.
   */
  announce(groupId: ObjectId, placeId: ObjectId, seq: number): Promise<void>;
  /**
   * Ends the streams of the point of sale on every instance, after its store key was revoked: the generation of its channel is incremented and its connection cleared, which every instance holding a stream of it sees through its change stream (and in any case at its next check, within a minute).
   * It is repeated once and never rejects: a second failure is logged (the id of the point of sale and the name of the error) and the revocation, which is already committed, stays.
   *
   * @param placeId The point of sale whose key ended.
   */
  invalidate(placeId: ObjectId): Promise<void>;
  /**
   * A page of the events after a number, each with the current state of its resource. A successful read also marks the store as seen (a failure of that is logged and does not fail the read).
   *
   * @param ctx The store key and the verified access.
   * @param query The validated query.
   * @throws {AppError} `CONFLICT` (`after` / `eventsExpired`) when the events after `after` are no longer all there: the first one is not `after + 1`, there are none but `after` is below the last number, or `after` is above it (database restored from a backup).
   */
  list(ctx: StoreEventsContext, query: StoreEventsQuery): Promise<StoreEventsPage>;
  /**
   * The last number of the registry of the point of sale and the one the store confirmed.
   *
   * @param ctx The store key and the verified access.
   */
  position(ctx: StoreEventsContext): Promise<StoreEventsPosition>;
  /**
   * Confirms that the store saved everything up to `value`. It never moves back (a smaller value changes nothing), except that a confirmation above the last number (backup restored) is brought down to it.
   *
   * @param ctx The store key and the verified access.
   * @param value The number the store confirms.
   * @throws {AppError} `VALIDATION_ERROR` (`acknowledged` / `maximum`) when `value` is above the last number of the registry.
   */
  acknowledge(ctx: StoreEventsContext, value: number): Promise<void>;
}

/** What the service needs. The clock and the repositories can be replaced by tests. */
export interface StoreEventsServiceDeps {
  readonly databases: Databases;
  readonly logger: Logger;
  /** The clock in epoch milliseconds. */
  readonly now: () => number;
  /** Receives the delay between the creation of an event and its acknowledgement; nothing is measured when absent. */
  readonly metrics?: Pick<StoreEventsMetrics, 'ackDelay'>;
  readonly repositoryOver?: (databases: Databases) => StoreEventsRepository;
  readonly ordersOver?: (databases: Databases) => StoreIntegrationOrdersRepository;
  readonly reservationsOver?: (databases: Databases) => StoreTableReservationsRepository;
  readonly paymentsOver?: (databases: Databases) => TablePaymentsRepository;
  /** The guard of the indexes of the payments, asked (best effort) when a feed carries payments. */
  readonly paymentIndexes?: KeyIndexGuard;
}

/** The fields of the log of a failure of the channel: the ids and the name of the error, never its message. */
const failureFields = (groupId: ObjectId, placeId: ObjectId, error: unknown) => ({ groupId: groupId.toHexString(), placeId: placeId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });

/**
 * Runs a write of a channel, and once more when it fails: both writes can be repeated without harm.
 *
 * @param write The write.
 * @returns `null` when it worked, otherwise the second failure (wrapped, because anything can be thrown).
 */
async function failureOfTwo(write: () => Promise<void>): Promise<{ readonly error: unknown } | null> {
  let failure: { readonly error: unknown } | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await write();
      return null;
    } catch (error) {
      failure = { error };
    }
  }
  return failure;
}

/** The `409` of a cursor the registry cannot continue from: the store must realign completely. */
const eventsExpired = (): AppError => new AppError('CONFLICT', { details: [{ field: 'after', issue: 'eventsExpired' }] });

/**
 * Builds the service of the events of the stores. The point of sale and the group are the ones of the store key, never of the request; nothing is recorded in the activity log.
 *
 * @param deps The collaborators.
 */
export function createStoreEventsService(deps: StoreEventsServiceDeps): StoreEventsService {
  const { databases, logger, now, metrics } = deps;
  const repository = (deps.repositoryOver ?? createStoreEventsRepository)(databases);
  const orders = (deps.ordersOver ?? createStoreIntegrationOrdersRepository)(databases);
  const reservations = (deps.reservationsOver ?? createStoreTableReservationsRepository)(databases);
  const payments = (deps.paymentsOver ?? createTablePaymentsRepository)(databases);
  const callerOf = (ctx: StoreEventsContext) => storeCallerOf(ctx.store, null);

  /** The current state of the resources of some events, one query per collection. */
  const currentOf = async (ctx: StoreEventsContext, page: readonly StoredStoreEvent[]): Promise<Map<string, StoreOrderItem | ReservationItem | StorePaymentView>> => {
    const idsOf = (kind: StoreEventResourceKind): ObjectId[] => [...new Map(page.filter((event) => event.resourceKind === kind).map((event) => [event.resourceId.toHexString(), event.resourceId])).values()];
    const orderIds = idsOf('order');
    const reservationIds = idsOf('tableReservation');
    const paymentIds = idsOf('tablePayment');
    const { store, access } = ctx;
    const [orderDocuments, reservationDocuments, paymentDocuments] = await Promise.all([
      orderIds.length === 0 ? [] : orders.findByIds(callerOf(ctx), access, store.placeId, orderIds),
      reservationIds.length === 0 ? [] : reservations.findByIds(callerOf(ctx), access, store.placeId, reservationIds),
      paymentIds.length === 0 ? [] : payments.findManyInPlace(callerOf(ctx), access, store.placeId, paymentIds),
    ]);
    if (paymentIds.length > 0) {
      await deps.paymentIndexes?.ensure(callerOf(ctx), access);
    }
    // The payments the store reads here are delivered: the first read of a confirmed one records it (the integrator sees it).
    const confirmed = paymentDocuments.filter((payment) => payment.status === 'confirmed' && !(payment.deliveredAt instanceof Date));
    const at = now();
    if (confirmed.length > 0) {
      // The record of a delivery never fails the feed: the store reads the payments all the same.
      try {
        await payments.markDelivered(callerOf(ctx), access, store.placeId, confirmed.map((payment) => payment.id), new Date(at));
      } catch (error) {
        logger.error('the delivery of a payment of a table could not be recorded', { errorName: String((error as { readonly name?: unknown } | null)?.name) });
      }
    }
    return new Map<string, StoreOrderItem | ReservationItem | StorePaymentView>([
      ...orderDocuments.map((document): [string, StoreOrderItem] => [`order:${(document['_id'] as ObjectId).toHexString()}`, storeOrderItem(document)]),
      ...reservationDocuments.map((document): [string, ReservationItem] => [`tableReservation:${(document['_id'] as ObjectId).toHexString()}`, reservationItemOf(document)]),
      ...paymentDocuments.map((payment): [string, StorePaymentView] => [`tablePayment:${payment.id.toHexString()}`, toStorePaymentView(payment, at)]),
    ]);
  };

  /** Reads the creation time of the event the cursor reached and reports the delay; a failure is logged (name only) and swallowed, so nothing is left unhandled. */
  const measureDelay = async (ctx: StoreEventsContext, seq: number, at: number, collector: Pick<StoreEventsMetrics, 'ackDelay'>): Promise<void> => {
    try {
      const created = await repository.eventTime(callerOf(ctx), ctx.access, ctx.store.placeId, seq);
      if (created !== null) {
        collector.ackDelay(at - created.getTime());
      }
    } catch (error) {
      logger.error('the acknowledge delay of a store event could not be measured', { errorName: String((error as { readonly name?: unknown } | null)?.name) });
    }
  };

  return {
    announce: async (groupId, placeId, seq) => {
      // A failure of the channel must never reach the writer of the event, whose data is already committed.
      const failure = await failureOfTwo(() => repository.announce(groupId, placeId, seq));
      if (failure === null) {
        return;
      }
      logger.error('the signal of a new event of a store could not be written', failureFields(groupId, placeId, failure.error));
    },

    invalidate: async (placeId) => {
      const failure = await failureOfTwo(() => repository.invalidateChannel(placeId));
      if (failure !== null) {
        logger.error('the streams of a store with a revoked key could not be closed', { placeId: placeId.toHexString(), errorName: String((failure.error as { readonly name?: unknown } | null)?.name) });
      }
    },

    list: async (ctx, query) => {
      const { store, access } = ctx;
      const limit = query.limit ?? STORE_EVENTS_MAX_LIMIT;
      // The counter first, then the events: an event the counter does not show yet may be in the page, never the opposite.
      const last = await repository.lastSeq(callerOf(ctx), access, store.placeId);
      const found = await repository.list(callerOf(ctx), access, store.placeId, query.after, limit + 1);
      const first = found[0];
      if (query.after > last || (first === undefined ? query.after < last : first.seq !== query.after + 1)) {
        throw eventsExpired();
      }
      // Only the contiguous prefix: the TTL may leave a hole in the middle, and an event after a hole must not be given (the store would move its cursor over what it never saw).
      let contiguous = 0;
      while (contiguous < found.length && found[contiguous]!.seq === query.after + 1 + contiguous) {
        contiguous += 1;
      }
      const page = found.slice(0, Math.min(contiguous, limit));
      const current = await currentOf(ctx, page);
      const items = page.map((event): StoreEventItem => ({
        seq: event.seq,
        type: event.type,
        occurredAt: event.occurredAt.toISOString(),
        resource: { kind: event.resourceKind, id: event.resourceId.toHexString() },
        current: current.get(`${event.resourceKind}:${event.resourceId.toHexString()}`) ?? null,
      }));
      // Anything after the page (more events than the limit, or a hole after the prefix) means there is more to read: the next read starts at the last number given, and meets the hole as `409` if it is one.
      const more = found.length > page.length;
      try {
        const step = Math.floor(now() / STORE_PRESENCE_STEP_MS) * STORE_PRESENCE_STEP_MS;
        await repository.markSeen(access.groupId, store.placeId, new Date(step));
      } catch (error) {
        logger.error('the presence of a store could not be written', failureFields(access.groupId, store.placeId, error));
      }
      return { items, next: more ? page[page.length - 1]!.seq : null };
    },

    position: async (ctx) => {
      const [last, acknowledged] = await Promise.all([repository.lastSeq(callerOf(ctx), ctx.access, ctx.store.placeId), repository.acknowledged(ctx.store.placeId)]);
      return { last, acknowledged };
    },

    acknowledge: async (ctx, value) => {
      const { store, access } = ctx;
      // The stored number first and the counter after it: the write lowers the stored number only if it is still the one read here, so a newer event and a higher confirmation in between never make an old `last` win.
      const before = await repository.acknowledged(store.placeId);
      const last = await repository.lastSeq(callerOf(ctx), access, store.placeId);
      if (value > last) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'acknowledged', issue: 'maximum' }] });
      }
      const at = now();
      await repository.acknowledge(access.groupId, store.placeId, value, before, last, new Date(at));
      if (metrics !== undefined && value > (before ?? 0)) {
        // The cursor moved: how long the event it reached waited. It is measured after the answer is decided and never awaited: the confirmation is already written and must not wait for a read that only feeds a metric. It never rejects.
        void measureDelay(ctx, value, at, metrics);
      }
    },
  };
}
