import type { Document, Filter, ObjectId } from 'mongodb';
import { INTEGRATION_ORDERS_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';
import { DEFAULT_PROVIDER, STORE_PROJECTION, keyFilter, orderKey, providerFilter, providerIdOf } from './store-integration-orders.document.ts';
import type { OrderChanges } from './store-integration-orders.document.ts';
import type { ReceiptOutcome, StoreOrdersQuery } from './store-integration-orders.schemas.ts';

/** The result of a write: the order after it and whether it was created. */
export interface OrderWrite {
  readonly document: Document;
  readonly created: boolean;
}

/** The reads and writes of the orders of the integrations of one point of sale, always in the group database of the verified access and always bound to the point of sale. */
export interface StoreIntegrationOrdersRepository {
  /** The order of a point of sale an id stands for: the one with its key, else (for 24 hexadecimal characters) a provider's order with that `_id` and no key of ours; `null` when none. Read with the projection of the store. */
  findOne(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, orderId: string): Promise<Document | null>;
  /** The orders of a point of sale with the given `_id`s (at most one per id, none for an id of another point of sale or that does not exist), read with the projection of the store in one query. @throws {Error} When the list is empty. */
  findByIds(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, ids: readonly ObjectId[]): Promise<Document[]>;
  /** A page of the orders of a point of sale in the order of their `_id`, at most `limit` documents. */
  list(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, query: StoreOrdersQuery, limit: number): Promise<Document[]>;
  /**
   * Creates or replaces an order in one atomic operation per attempt: the order with the key is replaced; else a provider's order with that id; else a new one is created (needs the unique index). A duplicate key from a concurrent creation is thrown.
   * @throws {Error} When a change touches a field this backend does not own.
   */
  write(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, orderId: string, changes: OrderChanges, now: Date): Promise<OrderWrite>;
  /** Takes the order in charge: `received`, the first `receivedAt`, and the outcome and the reason when given. Returns `false` when the point of sale has no such order. */
  receipt(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, orderId: string, outcome: ReceiptOutcome | undefined, reason: string | undefined, now: Date): Promise<boolean>;
  /** Deletes the order an id stands for (the one with the key, else a provider's), of this point of sale only; nothing happens when there is none. */
  remove(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, orderId: string): Promise<void>;
}

/** Refuses a change that names a field this backend does not own (the first segment of the path is judged). */
function assertOwned(...maps: ReadonlyArray<Readonly<Record<string, unknown>>>): void {
  for (const name of maps.flatMap((map) => Object.keys(map))) {
    const root = name.split('.')[0]!;
    if (!INTEGRATION_ORDERS_OWNED_FIELDS.includes(root)) {
      throw new Error(`The orders of the integrations do not own the field ${root}`);
    }
  }
}

/**
 * The condition of the list: the point of sale (as an `ObjectId` or text), the orders whose `_id` is an `ObjectId` after the cursor, the flags and the period of the insertion.
 *
 * @param placeId The point of sale of the store key.
 * @param query The validated query.
 */
export function storeOrdersFilter(placeId: ObjectId, query: StoreOrdersQuery): Filter<Document> {
  const conditions: Filter<Document>[] = [{ placeId: either(placeId) }, { _id: query.cursor === undefined ? { $type: 'objectId' } : { $gt: query.cursor } }];
  for (const flag of ['received', 'canceled'] as const) {
    if (query[flag] !== undefined) {
      conditions.push({ [flag]: query[flag] === 'true' ? true : { $ne: true } });
    }
  }
  if (query.from !== undefined || query.to !== undefined) {
    conditions.push({ insertDate: { $type: 'date', ...(query.from === undefined ? {} : { $gte: query.from }), ...(query.to === undefined ? {} : { $lte: query.to }) } });
  }
  return { $and: conditions };
}

/**
 * Builds the repository of the orders of the integrations of a point of sale. Every read has a time limit and a bound and returns the allowlist of the fields and nothing else; a write names only the fields this backend owns.
 *
 * @param databases Database accessor.
 */
export function createStoreIntegrationOrdersRepository(databases: Databases): StoreIntegrationOrdersRepository {
  const orders = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('integration_orders');
  return {
    findOne: async (caller, access, placeId, orderId) => {
      const options = { projection: { ...STORE_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS };
      const own = await bounded(() => orders(caller, access).findOne(keyFilter(placeId, orderId), options));
      const id = providerIdOf(orderId);
      return own ?? (id === null ? null : await bounded(() => orders(caller, access).findOne(providerFilter(placeId, id), options)));
    },

    findByIds: (caller, access, placeId, ids) => {
      if (ids.length === 0) {
        throw new Error('The read of orders by id needs their ids');
      }
      return bounded(() => orders(caller, access).find({ $and: [{ placeId: either(placeId) }, { _id: { $in: [...ids] } }] }, { projection: { ...STORE_PROJECTION }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    },

    list: (caller, access, placeId, query, limit) =>
      bounded(() => orders(caller, access).find(storeOrdersFilter(placeId, query), { projection: { ...STORE_PROJECTION }, sort: { _id: 1 }, limit, allowDiskUse: true, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    write: async (caller, access, placeId, orderId, changes, now) => {
      const { set, unset } = changes;
      const unsets = unset.length === 0 ? {} : { $unset: Object.fromEntries(unset.map((name) => [name, ''])) };
      const replace = { $set: set, ...unsets };
      const created = { ...replace, $setOnInsert: { insertDate: now, placeId, 'floodCloud.key': orderKey(placeId, orderId), 'floodCloud.storeOrderId': orderId, ...(set['provider'] === undefined ? { provider: DEFAULT_PROVIDER } : {}) } };
      assertOwned(set, Object.fromEntries(unset.map((name) => [name, 1])), created.$setOnInsert);
      const options = { returnDocument: 'after' as const, projection: { ...STORE_PROJECTION }, includeResultMetadata: true as const, maxTimeMS: LIST_MAX_TIME_MS };
      const own = await bounded(() => orders(caller, access).findOneAndUpdate(keyFilter(placeId, orderId), replace, options));
      if (own.value !== null) {
        return { document: own.value, created: false };
      }
      const id = providerIdOf(orderId);
      const provider = id === null ? null : await bounded(() => orders(caller, access).findOneAndUpdate(providerFilter(placeId, id), replace, options));
      if (provider !== null && provider.value !== null) {
        return { document: provider.value, created: false };
      }
      const made = await bounded(() => orders(caller, access).findOneAndUpdate(keyFilter(placeId, orderId), created, { ...options, upsert: true }));
      return { document: made.value!, created: made.lastErrorObject?.['updatedExisting'] !== true };
    },

    receipt: async (caller, access, placeId, orderId, outcome, reason, now) => {
      const stage: Document = {
        received: true,
        'floodCloud.receivedAt': { $ifNull: ['$floodCloud.receivedAt', now] },
        ...(outcome === undefined ? {} : { 'floodCloud.outcome': { $literal: outcome } }),
        ...(reason === undefined ? {} : { 'floodCloud.reason': { $literal: reason } }),
      };
      assertOwned(stage);
      const options = { maxTimeMS: LIST_MAX_TIME_MS };
      const own = await bounded(() => orders(caller, access).updateOne(keyFilter(placeId, orderId), [{ $set: stage }], options));
      if (own.matchedCount > 0) {
        return true;
      }
      const id = providerIdOf(orderId);
      return id !== null && (await bounded(() => orders(caller, access).updateOne(providerFilter(placeId, id), [{ $set: stage }], options))).matchedCount > 0;
    },

    remove: async (caller, access, placeId, orderId) => {
      const options = { maxTimeMS: LIST_MAX_TIME_MS };
      const own = await bounded(() => orders(caller, access).deleteOne(keyFilter(placeId, orderId), options));
      const id = providerIdOf(orderId);
      if (own.deletedCount === 0 && id !== null) {
        await bounded(() => orders(caller, access).deleteOne(providerFilter(placeId, id), options));
      }
    },
  };
}
