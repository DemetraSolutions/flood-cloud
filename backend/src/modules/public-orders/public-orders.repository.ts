import type { ClientSession, Document, Filter, ObjectId } from 'mongodb';
import { INTEGRATION_ORDERS_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { PUBLIC_ORIGIN } from './public-orders.origin.ts';
import { STATUS_HISTORY_MAX } from './public-orders.states.ts';
import type { PublicOrderActor, PublicOrderStatus } from './public-orders.states.ts';

/**
 * What a read of an order of the public API asks the database for: the fields of the legacy document and of `floodCloud` the contract shows, never the key (`apiKeyId`, `publicKey`), the history of the states or anything of the lines the legacy keeps (the lines of the contract
 * are in `floodCloud.lines`).
 */
export const PUBLIC_ORDER_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  placeId: 1,
  reference: 1,
  tableId: 1,
  priceListId: 1,
  deliveryDate: 1,
  deliveryType: 1,
  'customer.name': 1,
  'customer.telephone': 1,
  'customer.email': 1,
  note: 1,
  payments: 1,
  insertDate: 1,
  updateDate: 1,
  'floodCloud.origin': 1,
  'floodCloud.type': 1,
  'floodCloud.status': 1,
  'floodCloud.version': 1,
  'floodCloud.eventSeq': 1,
  'floodCloud.seats': 1,
  'floodCloud.address': 1,
  'floodCloud.lines': 1,
  'floodCloud.shippingCents': 1,
  'floodCloud.discountCents': 1,
  'floodCloud.totalCents': 1,
  'floodCloud.currency': 1,
  'floodCloud.priceMismatch': 1,
  'floodCloud.eta': 1,
  'floodCloud.reason': 1,
  'floodCloud.canceledBy': 1,
  'floodCloud.receivedAt': 1,
});

/**
 * Where an order of the public API is looked for: always the orders of the public API, narrowed by the point of sale, the places of a perimeter and the key that created them. At least one of the three is mandatory (an order is never reached by its `_id` alone), and
 * the caller decides them from the authentication, never from the request.
 */
export interface PublicOrderScope {
  /** The point of sale (the store key's place). */
  readonly placeId?: ObjectId;
  /** The places of the perimeter of a key restricted to some of them. */
  readonly placeIds?: readonly ObjectId[];
  /** The key that created the order (an integrator sees only its own). */
  readonly apiKeyId?: ObjectId;
}

/**
 * The filter of the orders of the public API of a scope (and of the table reservations: the origin and the key are in `floodCloud` on both): the origin, and the point of sale, the places and the key it names.
 *
 * @param scope The scope of the read.
 * @throws {Error} When the scope names neither a point of sale, places nor a key.
 */
export function publicOrdersFilter(scope: PublicOrderScope): Filter<Document> {
  if (scope.placeId === undefined && scope.placeIds === undefined && scope.apiKeyId === undefined) {
    throw new Error('A read of the documents of the public API needs a point of sale, some places or a key');
  }
  const conditions: Filter<Document>[] = [PUBLIC_ORIGIN];
  if (scope.placeId !== undefined) {
    conditions.push({ placeId: scope.placeId });
  }
  if (scope.placeIds !== undefined) {
    conditions.push({ placeId: { $in: [...scope.placeIds] } });
  }
  if (scope.apiKeyId !== undefined) {
    // The type is stated too: the index of the key is partial on it, and the planner does not deduce it from the equality (without it the list scans the whole collection).
    conditions.push({ 'floodCloud.apiKeyId': scope.apiKeyId }, { 'floodCloud.apiKeyId': { $type: 'objectId' } });
  }
  return { $and: conditions };
}

/** The filters of a page of orders: all optional, all equalities, and the instant the changes are counted from. */
export interface PublicOrderListFilter {
  readonly placeId?: ObjectId;
  readonly type?: string;
  readonly status?: PublicOrderStatus;
  readonly reference?: string;
  /** The `floodCloud.publicKey` of the one order a place and a reference name: it makes the read use the unique index instead of every order of the key. */
  readonly publicKey?: string;
  /** Only the orders changed at this instant or later. */
  readonly updatedSince?: Date;
}

/** Where a page continues from: after the order with this update date and this id. */
export interface PublicOrderListPosition {
  readonly updateDate: Date;
  readonly id: ObjectId;
}

/** A conditional change of the state of an order. */
export interface PublicOrderChange {
  /** The states the order must be in for the write to happen: the starting states of the move. A write that finds another state changes nothing. */
  readonly from: readonly PublicOrderStatus[];
  /** The state the order goes to; when it is the one the order is in, only the other fields change (no entry in the history). */
  readonly to: PublicOrderStatus;
  /** Who moves the order. */
  readonly by: PublicOrderActor;
  /** The instant of the write: `updateDate` and the entry of the history. */
  readonly now: Date;
  /** A reason (of a rejection or a cancellation), on one line; absent leaves the one there is. */
  readonly reason?: string;
  /** The estimate of the store, a future instant; absent leaves the one there is. */
  readonly eta?: Date;
  /** Marks the first moment the store took the order in charge (`floodCloud.receivedAt`, kept when it is set already). */
  readonly markReceived?: boolean;
}

/** The reads and writes of the orders of the public API in the group database of a verified access. Every write names only fields this backend owns, and a write that runs in a transaction is given the session of it. */
export interface PublicOrdersRepository {
  /**
   * Inserts a new order (the document of {@link buildPublicOrderDocument}), inside the transaction of the group that also records its event. A duplicate `floodCloud.publicKey` rejects with the server's duplicate key error.
   *
   * @throws {Error} When the document has a field this backend does not own.
   */
  insert(caller: ScopeHolder, access: GroupAccess, document: Document, session: ClientSession): Promise<void>;
  /** Whether an order with that `floodCloud.publicKey` exists already. The unique index remains the guarantee between concurrent creations: this only answers before the budget of the place is spent. */
  taken(caller: ScopeHolder, access: GroupAccess, publicKey: string): Promise<boolean>;
  /** The order with the `_id` in the scope, read with {@link PUBLIC_ORDER_PROJECTION}; `null` when there is none. The same answer for an order that does not exist and one outside the scope. */
  findOne(caller: ScopeHolder, access: GroupAccess, scope: PublicOrderScope, orderId: ObjectId, session?: ClientSession): Promise<Document | null>;
  /**
   * A page of the orders of the scope in the order of the last change (the update date, then the id, oldest first: an integration that polls with `updatedSince` reads each change once), read with {@link PUBLIC_ORDER_PROJECTION}.
   *
   * @param limit How many orders to read, at least one.
   */
  list(caller: ScopeHolder, access: GroupAccess, scope: PublicOrderScope, filter: PublicOrderListFilter, after: PublicOrderListPosition | null, limit: number): Promise<Document[]>;
  /**
   * Moves an order in **one atomic write conditioned on its state**: the order of the scope that is in one of the `from` states gets the new state, `updateDate`, the next `version`, an entry in the history (the last {@link STATUS_HISTORY_MAX}, when the state changes), `canceled: true` and `canceledBy` when
   * it goes to `canceled`, and the reason, the estimate and the first `receivedAt` when given. `received` is never written.
   *
   * @returns The order after the write; `null` when no order of the scope is in a `from` state (it does not exist, is outside the scope, or another write moved it first).
   */
  change(caller: ScopeHolder, access: GroupAccess, scope: PublicOrderScope, orderId: ObjectId, change: PublicOrderChange, session?: ClientSession): Promise<Document | null>;
  /** Records the number of the last event of an order (`floodCloud.eventSeq`), in the transaction that recorded the event. The version does not move: it is part of the same change. */
  setEventSeq(caller: ScopeHolder, access: GroupAccess, scope: PublicOrderScope, orderId: ObjectId, eventSeq: number, session: ClientSession): Promise<void>;
}

/** Refuses a document with a field this backend does not own (the first segment of the path is judged; `_id` is the document's own). */
function assertOwned(document: Document): void {
  for (const name of Object.keys(document)) {
    if (name !== '_id' && !INTEGRATION_ORDERS_OWNED_FIELDS.includes(name)) {
      throw new Error(`The orders of the integrations do not own the field ${name}`);
    }
  }
}

/** The stage of the update of {@link PublicOrdersRepository.change}: every value of the client is a `$literal`, so a text that starts with `$` is a text and never an expression. */
function changeStage(change: PublicOrderChange): Document {
  const { to, by, now } = change;
  const history = { $ifNull: ['$floodCloud.statusHistory', []] };
  return {
    // Never back in time: the clocks of two processes may differ, and who polls by the last change must not miss one.
    updateDate: { $max: ['$updateDate', { $literal: now }] },
    ...(to === 'canceled' ? { canceled: true } : {}),
    'floodCloud.version': { $add: [{ $ifNull: ['$floodCloud.version', 0] }, 1] },
    'floodCloud.statusHistory': {
      $cond: [
        { $eq: ['$floodCloud.status', { $literal: to }] },
        history,
        { $slice: [{ $concatArrays: [history, [{ status: { $literal: to }, at: { $literal: now }, by: { $literal: by }, ...(change.reason === undefined ? {} : { reason: { $literal: change.reason } }) }]] }, -STATUS_HISTORY_MAX] },
      ],
    },
    'floodCloud.status': { $literal: to },
    ...(to === 'canceled' ? { 'floodCloud.canceledBy': { $literal: by } } : {}),
    ...(change.reason === undefined ? {} : { 'floodCloud.reason': { $literal: change.reason } }),
    ...(change.eta === undefined ? {} : { 'floodCloud.eta': { $literal: change.eta } }),
    ...(change.markReceived === true ? { 'floodCloud.receivedAt': { $ifNull: ['$floodCloud.receivedAt', { $literal: now }] } } : {}),
  };
}

/**
 * Builds the repository of the orders of the public API. Every read has a time limit and a bound and returns an allowlist of fields; every write is bound to the scope it is given.
 *
 * @param databases Database accessor.
 */
export function createPublicOrdersRepository(databases: Databases): PublicOrdersRepository {
  const orders = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('integration_orders');
  const byId = (scope: PublicOrderScope, orderId: ObjectId): Filter<Document> => ({ $and: [{ _id: orderId }, publicOrdersFilter(scope)] });
  return {
    insert: async (caller, access, document, session) => {
      assertOwned(document);
      await orders(caller, access).insertOne(document, { session });
    },

    taken: async (caller, access, publicKey) =>
      (await bounded(() =>
        orders(caller, access).findOne({ $and: [{ 'floodCloud.publicKey': publicKey }, { 'floodCloud.publicKey': { $type: 'string' } }] }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      )) !== null,

    findOne: (caller, access, scope, orderId, session) =>
      bounded(() => orders(caller, access).findOne(byId(scope, orderId), { projection: { ...PUBLIC_ORDER_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS, ...(session === undefined ? {} : { session }) })),

    list: (caller, access, scope, filter, after, limit) => {
      const conditions: Filter<Document>[] = [
        publicOrdersFilter(scope),
        ...(filter.placeId === undefined ? [] : [{ placeId: filter.placeId }]),
        ...(filter.type === undefined ? [] : [{ 'floodCloud.type': filter.type }]),
        ...(filter.status === undefined ? [] : [{ 'floodCloud.status': filter.status }]),
        ...(filter.reference === undefined ? [] : [{ reference: filter.reference }]),
        ...(filter.publicKey === undefined ? [] : [{ 'floodCloud.publicKey': filter.publicKey }, { 'floodCloud.publicKey': { $type: 'string' } }]),
        ...(filter.updatedSince === undefined ? [] : [{ updateDate: { $gte: filter.updatedSince } }]),
        ...(after === null ? [] : [{ $or: [{ updateDate: { $gt: after.updateDate } }, { updateDate: after.updateDate, _id: { $gt: after.id } }] }]),
      ];
      return bounded(() => orders(caller, access).find({ $and: conditions }, { projection: { ...PUBLIC_ORDER_PROJECTION }, sort: { updateDate: 1, _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    },

    change: (caller, access, scope, orderId, change, session) =>
      bounded(() =>
        orders(caller, access).findOneAndUpdate({ $and: [byId(scope, orderId), { 'floodCloud.status': { $in: [...change.from] } }] }, [{ $set: changeStage(change) }], {
          returnDocument: 'after',
          projection: { ...PUBLIC_ORDER_PROJECTION },
          maxTimeMS: LIST_MAX_TIME_MS,
          ...(session === undefined ? {} : { session }),
        }),
      ),

    setEventSeq: async (caller, access, scope, orderId, eventSeq, session) => {
      await orders(caller, access).updateOne(byId(scope, orderId), { $set: { 'floodCloud.eventSeq': eventSeq } }, { session });
    },
  };
}
