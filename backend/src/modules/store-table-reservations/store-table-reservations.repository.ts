import type { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { TABLE_RESERVATION_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { RESERVATION_PROJECTION } from './store-table-reservations.document.ts';
import type { ReservationChanges } from './store-table-reservations.document.ts';
import { duplicatesFilter, keyCondition, placeCondition, publicKeyedFilter, removeFilter } from './store-table-reservations.filters.ts';
import { NOT_PUBLIC_ORIGIN } from '../public-orders/public-orders.origin.ts';
import { CANCELED_STORED_STATUS, TERMINAL_STORED_STATUSES } from '../public-reservations/public-reservations.states.ts';

/** Most documents of the legacy with the same `timestampId` one point of sale is asked about (a few are expected; the rest, if any, are left alone). */
export const MAX_LEGACY_DUPLICATES = 100;

/** The period a read may be limited to: the dates of the reservation, both ends included. */
export interface ReservationPeriod {
  readonly from?: Date;
  readonly to?: Date;
}

/** The reads and writes of the table reservations of one point of sale, always in the group database of the verified access and always bound to the point of sale. Built over a database accessor: the real one, or the one bound to a transaction. */
export interface StoreTableReservationsRepository {
  /** The id of the reservation of a point of sale with a key (written by this backend), `null` when there is none (a reservation with the key but of another point of sale does not count). */
  findKeyedId(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, key: string): Promise<ObjectId | null>;
  /**
   * What the write of the store needs to know of one reservation of the point of sale by its `_id` (the one a `cloudId` names, or the one with the key): the `timestampId`, the key, the origin, the version the integrator moves and who canceled it. `null` when the point of sale has no such reservation.
   */
  findState(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, id: ObjectId): Promise<Document | null>;
  /** The ids of the reservations of the legacy (without a text key) of a point of sale with a `timestampId`, oldest first, at most {@link MAX_LEGACY_DUPLICATES}. Never one of the public API. */
  findLegacyIds(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, timestampId: string): Promise<ObjectId[]>;
  /** Deletes the listed reservations of a point of sale (the duplicates of the one that is kept); returns how many. @throws {Error} When the list is empty. */
  deleteDuplicates(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, ids: readonly ObjectId[]): Promise<number>;
  /**
   * Removes, from the reservation `target` of the point of sale, the `contact` and the `floodCloud` that are not objects (a legacy document may hold a text, a number, `null` or a list there), so that the leaves this backend sets inside them can be written. What is an object is left alone.
   * @throws {Error} When the point of sale is not an `ObjectId`.
   */
  dropMalformedObjects(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, target: ObjectId): Promise<void>;
  /**
   * Changes the reservation `target` of the point of sale (an adopted one or the one with the key), or creates it by key when there is none (`target` is `null`): the owned fields only, one at a time, so every other field survives.
   * @throws {Error} When a change names a field this backend does not own.
   */
  save(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, key: string, target: ObjectId | null, changes: ReservationChanges): Promise<void>;
  /** The reservation of a point of sale with a key, read with the projection of the reading; `null` when there is none. */
  findByKey(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, key: string): Promise<Document | null>;
  /** The reservations of a point of sale with the given `_id`s (none for an id of another point of sale or that does not exist), read with the projection of the reading in one query. @throws {Error} When the list is empty. */
  findByIds(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, ids: readonly ObjectId[]): Promise<Document[]>;
  /** A page of the reservations of a point of sale in the order of their `_id`, after `after`, in a period, read with the projection of the reading: at most `limit` documents. */
  list(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, after: ObjectId | null, period: ReservationPeriod, limit: number): Promise<Document[]>;
  /**
   * Ends the reservation of the public API of a point of sale that has the key of a `timestampId` and is not in a final state (the store's deletion never deletes it: the integrator must still read it): it becomes `deleted`, canceled by the store, with the next revision, the first
   * `receivedAt` and a date of update that does not go back. The version is the integrator's and does not move, and no event is recorded.
   *
   * @returns Whether a reservation was ended.
   */
  cancelPublic(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, timestampId: string, now: Date): Promise<boolean>;
  /** Deletes every reservation of a point of sale with a `timestampId`, written by this backend or by the legacy, never one of the public API; returns how many. */
  remove(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, timestampId: string): Promise<number>;
}

/** The fields of a reservation this backend writes leaves of: they must be objects for a leaf to be set inside them. */
const OBJECT_FIELDS = ['contact', 'floodCloud'] as const;

/** The field a change names, without the path under it (`contact.name` is `contact.name`, `floodCloud.key` is `floodCloud`): what the registry lists. */
const ownedName = (path: string): string => (TABLE_RESERVATION_OWNED_FIELDS.includes(path) ? path : path.split('.', 1)[0]!);

/**
 * Builds the repository of the table reservations of a point of sale. Every read has a time limit and a bound, a read returns the allowlist of the fields and nothing else, and a write names only the fields this backend owns (`TABLE_RESERVATION_OWNED_FIELDS`).
 *
 * @param databases Database accessor: the real one, or the one bound to the session of a transaction (`sessionDatabases`).
 */
export function createStoreTableReservationsRepository(databases: Databases): StoreTableReservationsRepository {
  const collection = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('table_reservation');
  return {
    findKeyedId: async (caller, access, placeId, key) => {
      const found = await bounded(() => collection(caller, access).findOne({ $and: [placeCondition(placeId), keyCondition(key)] }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      return (found?.['_id'] as ObjectId | undefined) ?? null;
    },

    findState: (caller, access, placeId, id) =>
      bounded(() =>
        collection(caller, access).findOne({ $and: [placeCondition(placeId), { _id: id }] }, { projection: { timestampId: 1, 'floodCloud.key': 1, 'floodCloud.origin': 1, 'floodCloud.version': 1, 'floodCloud.canceledBy': 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      ),

    findLegacyIds: async (caller, access, placeId, timestampId) => {
      const found = await bounded(() =>
        collection(caller, access)
          .find({ $and: [placeCondition(placeId), NOT_PUBLIC_ORIGIN, { timestampId }, { 'floodCloud.key': { $not: { $type: 'string' } } }] }, { projection: { _id: 1 }, sort: { _id: 1 }, limit: MAX_LEGACY_DUPLICATES, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((document) => document['_id'] as ObjectId);
    },

    deleteDuplicates: async (caller, access, placeId, ids) => (await bounded(() => collection(caller, access).deleteMany(duplicatesFilter(placeId, ids), { maxTimeMS: LIST_MAX_TIME_MS }))).deletedCount,

    dropMalformedObjects: async (caller, access, placeId, target) => {
      for (const field of OBJECT_FIELDS) {
        await bounded(() =>
          collection(caller, access).updateOne({ $and: [placeCondition(placeId), { _id: target }, { [field]: { $exists: true } }, { $expr: { $ne: [{ $type: `$${field}` }, 'object'] } }] }, { $unset: { [field]: '' } }, { maxTimeMS: LIST_MAX_TIME_MS }),
        );
      }
    },

    save: async (caller, access, placeId, key, target, changes) => {
      const stray = [...Object.keys(changes.set), ...Object.keys(changes.unset), ...Object.keys(changes.setOnInsert), ...Object.keys(changes.inc ?? {}), ...Object.keys(changes.min ?? {}), ...Object.keys(changes.max ?? {})].filter((path) => !TABLE_RESERVATION_OWNED_FIELDS.includes(ownedName(path)));
      if (stray.length > 0) {
        throw new Error(`The table reservations do not own the field ${stray[0]!}`);
      }
      const filter: Filter<Document> = target === null ? { $and: [placeCondition(placeId), keyCondition(key)] } : { $and: [placeCondition(placeId), { _id: target }] };
      await bounded(() =>
        collection(caller, access).updateOne(
          filter,
          { $set: changes.set, ...(Object.keys(changes.unset).length === 0 ? {} : { $unset: changes.unset }), ...(target === null ? { $setOnInsert: changes.setOnInsert } : {}), ...(changes.inc === undefined ? {} : { $inc: changes.inc }), ...(changes.min === undefined ? {} : { $min: changes.min }), ...(changes.max === undefined ? {} : { $max: changes.max }) },
          { upsert: target === null, maxTimeMS: LIST_MAX_TIME_MS },
        ),
      );
    },

    findByKey: (caller, access, placeId, key) =>
      bounded(() => collection(caller, access).findOne({ $and: [placeCondition(placeId), keyCondition(key)] }, { projection: { ...RESERVATION_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    findByIds: (caller, access, placeId, ids) => {
      if (ids.length === 0) {
        throw new Error('The read of table reservations by id needs their ids');
      }
      return bounded(() => collection(caller, access).find({ $and: [placeCondition(placeId), { _id: { $in: [...ids] } }] }, { projection: { ...RESERVATION_PROJECTION }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    },

    list: (caller, access, placeId, after, period, limit) =>
      bounded(() =>
        collection(caller, access)
          .find(
            {
              $and: [
                placeCondition(placeId),
                { _id: after === null ? { $type: 'objectId' } : { $gt: after } },
                ...(period.from === undefined && period.to === undefined ? [] : [{ dateFrom: { ...(period.from === undefined ? {} : { $gte: period.from }), ...(period.to === undefined ? {} : { $lte: period.to }) } }]),
              ],
            },
            { projection: { ...RESERVATION_PROJECTION }, sort: { _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      ),

    cancelPublic: async (caller, access, placeId, timestampId, now) =>
      (
        await bounded(() =>
          collection(caller, access).updateOne(
            { $and: [publicKeyedFilter(placeId, timestampId), { status: { $nin: [...TERMINAL_STORED_STATUSES] } }] },
            { $set: { status: CANCELED_STORED_STATUS, 'floodCloud.canceledBy': 'store' }, $inc: { 'floodCloud.revision': 1 }, $min: { 'floodCloud.receivedAt': now }, $max: { updateDate: now } },
            { maxTimeMS: LIST_MAX_TIME_MS },
          ),
        )
      ).modifiedCount > 0,

    remove: async (caller, access, placeId, timestampId) => (await bounded(() => collection(caller, access).deleteMany(removeFilter(placeId, timestampId), { maxTimeMS: LIST_MAX_TIME_MS }))).deletedCount,
  };
}
