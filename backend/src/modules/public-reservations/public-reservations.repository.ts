import type { ClientSession, Document, Filter, ObjectId } from 'mongodb';
import { TABLE_RESERVATION_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readReservationPlace } from '../../shared/security/scope/group-mirror.ts';
import { placesScopeFilter } from '../../shared/security/scope/scope-filters.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { publicOrdersFilter } from '../public-orders/public-orders.repository.ts';
import type { PublicOrderListPosition, PublicOrderScope } from '../public-orders/public-orders.repository.ts';
import { storedStatusesOf } from './public-reservations.states.ts';
import type { PublicReservationStatus } from './public-reservations.states.ts';

/**
 * What a read of a reservation of the public API asks the database for: the fields of the legacy document and of `floodCloud` the contract shows, and the revision the `ETag` is made of; never the key (`apiKeyId`, `publicKey`), the tables, the version or the customer.
 */
export const PUBLIC_RESERVATION_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  placeId: 1,
  reference: 1,
  status: 1,
  dateFrom: 1,
  duration: 1,
  seats: 1,
  'contact.name': 1,
  'contact.surname': 1,
  'contact.telephone': 1,
  'contact.email': 1,
  notes: 1,
  preferences: 1,
  insertDate: 1,
  updateDate: 1,
  'floodCloud.revision': 1,
  'floodCloud.eventSeq': 1,
  'floodCloud.canceledBy': 1,
});

/** The scope of a read of a reservation: the same as the one of an order (the origin, the places of the key and the key that created it; at least one of the last three is mandatory). */
export type PublicReservationScope = PublicOrderScope;

/** The filters of a page of reservations: all optional, and the instant the changes are counted from. */
export interface PublicReservationListFilter {
  readonly placeId?: ObjectId;
  readonly status?: PublicReservationStatus;
  /** Only the reservations whose date is at this instant or later. */
  readonly from?: Date;
  /** Only the reservations whose date is at this instant or earlier. */
  readonly to?: Date;
  readonly reference?: string;
  /** The `floodCloud.publicKey` of the one reservation a place and a reference name: it makes the read use the unique index instead of every reservation of the key. */
  readonly publicKey?: string;
  /** Only the reservations changed at this instant or later. */
  readonly updatedSince?: Date;
}

/** The operators of a change of a reservation: what is set, removed, increased and moved to the later of two dates. Every path is a field this backend owns. */
export interface PublicReservationChanges {
  readonly set: Document;
  readonly unset: readonly string[];
  readonly inc: Readonly<Record<string, number>>;
  /** `updateDate`: never back in time (the clocks of two processes may differ, and who polls by the last change must not miss one). */
  readonly max: Document;
}

/** The reads and writes of the reservations of the public API in the group database of a verified access. Every write names only fields this backend owns, and a write that runs in a transaction is given the session of it. */
export interface PublicReservationsRepository {
  /**
   * Inserts a new reservation (the document of `buildPublicReservationDocument`), inside the transaction of the group that also records its event. A duplicate `floodCloud.publicKey` rejects with the server's duplicate key error.
   *
   * @throws {Error} When the document has a field this backend does not own.
   */
  insert(caller: ScopeHolder, access: GroupAccess, document: Document, session: ClientSession): Promise<void>;
  /** Whether a reservation with that `floodCloud.publicKey` exists already. The unique index remains the guarantee between concurrent creations: this only answers before the budget of the place is spent. */
  taken(caller: ScopeHolder, access: GroupAccess, publicKey: string): Promise<boolean>;
  /** The reservation with the `_id` in the scope, read with {@link PUBLIC_RESERVATION_PROJECTION}; `null` when there is none. The same answer for a reservation that does not exist and one outside the scope. */
  findOne(caller: ScopeHolder, access: GroupAccess, scope: PublicReservationScope, reservationId: ObjectId, session?: ClientSession): Promise<Document | null>;
  /**
   * A page of the reservations of the scope in the order of the last change (the update date, then the id, oldest first: an integration that polls with `updatedSince` reads each change once), read with {@link PUBLIC_RESERVATION_PROJECTION}.
   *
   * @param limit How many reservations to read, at least one.
   */
  list(caller: ScopeHolder, access: GroupAccess, scope: PublicReservationScope, filter: PublicReservationListFilter, after: PublicOrderListPosition | null, limit: number): Promise<Document[]>;
  /**
   * Changes a reservation in **one atomic write conditioned on its revision**: the reservation of the scope that is at the revision gets the changes. `received` is never written.
   *
   * @param revision The revision the caller read: a write that finds another one changes nothing.
   * @returns The reservation after the write, read with {@link PUBLIC_RESERVATION_PROJECTION}; `null` when no reservation of the scope is at that revision.
   * @throws {Error} When a change names a field this backend does not own.
   */
  change(caller: ScopeHolder, access: GroupAccess, scope: PublicReservationScope, reservationId: ObjectId, revision: number, changes: PublicReservationChanges, session: ClientSession): Promise<Document | null>;
}

/** The field a path names, as the registry lists it: a leaf of `contact` or the whole `floodCloud`. */
const ownedName = (path: string): string => (TABLE_RESERVATION_OWNED_FIELDS.includes(path) ? path : path.split('.', 1)[0]!);

/** Refuses a path that is not a field this backend owns. */
function assertOwnedPaths(paths: readonly string[]): void {
  for (const path of paths) {
    if (path !== '_id' && !TABLE_RESERVATION_OWNED_FIELDS.includes(ownedName(path))) {
      throw new Error(`The table reservations do not own the field ${path}`);
    }
  }
}

/**
 * Builds the repository of the reservations of the public API. Every read has a time limit and a bound and returns an allowlist of fields; every write is bound to the scope it is given and names only the fields this backend owns.
 *
 * @param databases Database accessor.
 */
export function createPublicReservationsRepository(databases: Databases): PublicReservationsRepository {
  const reservations = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('table_reservation');
  const byId = (scope: PublicReservationScope, id: ObjectId): Filter<Document> => ({ $and: [{ _id: id }, publicOrdersFilter(scope)] });
  return {
    insert: async (caller, access, document, session) => {
      // The contact is written leaf by leaf, as the registry lists it.
      assertOwnedPaths(Object.entries(document).flatMap(([name, value]) => (name === 'contact' ? Object.keys(value as Document).map((leaf) => `contact.${leaf}`) : [name])));
      await reservations(caller, access).insertOne(document, { session });
    },

    taken: async (caller, access, publicKey) =>
      (await bounded(() =>
        reservations(caller, access).findOne({ $and: [{ 'floodCloud.publicKey': publicKey }, { 'floodCloud.publicKey': { $type: 'string' } }] }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      )) !== null,

    findOne: (caller, access, scope, reservationId, session) =>
      bounded(() => reservations(caller, access).findOne(byId(scope, reservationId), { projection: { ...PUBLIC_RESERVATION_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS, ...(session === undefined ? {} : { session }) })),

    list: (caller, access, scope, filter, after, limit) => {
      const dates = { ...(filter.from === undefined ? {} : { $gte: filter.from }), ...(filter.to === undefined ? {} : { $lte: filter.to }) };
      const conditions: Filter<Document>[] = [
        publicOrdersFilter(scope),
        ...(filter.placeId === undefined ? [] : [{ placeId: filter.placeId }]),
        ...(filter.status === undefined ? [] : [{ status: { $in: storedStatusesOf(filter.status) } }]),
        ...(Object.keys(dates).length === 0 ? [] : [{ dateFrom: dates }]),
        ...(filter.reference === undefined ? [] : [{ reference: filter.reference }]),
        ...(filter.publicKey === undefined ? [] : [{ 'floodCloud.publicKey': filter.publicKey }, { 'floodCloud.publicKey': { $type: 'string' } }]),
        ...(filter.updatedSince === undefined ? [] : [{ updateDate: { $gte: filter.updatedSince } }]),
        ...(after === null ? [] : [{ $or: [{ updateDate: { $gt: after.updateDate } }, { updateDate: after.updateDate, _id: { $gt: after.id } }] }]),
      ];
      return bounded(() => reservations(caller, access).find({ $and: conditions }, { projection: { ...PUBLIC_RESERVATION_PROJECTION }, sort: { updateDate: 1, _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    },

    change: async (caller, access, scope, reservationId, revision, changes, session) => {
      assertOwnedPaths([...Object.keys(changes.set), ...changes.unset, ...Object.keys(changes.inc), ...Object.keys(changes.max)]);
      return bounded(() =>
        reservations(caller, access).findOneAndUpdate(
          { $and: [byId(scope, reservationId), { 'floodCloud.revision': revision }] },
          { $set: changes.set, $inc: { ...changes.inc }, $max: changes.max, ...(changes.unset.length === 0 ? {} : { $unset: Object.fromEntries(changes.unset.map((path) => [path, ''])) }) },
          { returnDocument: 'after', projection: { ...PUBLIC_RESERVATION_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS, session },
        ),
      );
    },
  };
}

/** The read of the settings of a place the reservations need. */
export interface ReservationPlaceReader {
  /** The place with the id inside the perimeter of the caller and not in the trash, with the projection of `readReservationPlace`; `null` for one that does not exist or is outside the perimeter (the same answer). */
  place(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<Document | null>;
}

/**
 * Builds the read of the settings of a place over the copy of the group.
 *
 * @param databases Database accessor.
 */
export function createReservationPlaceReader(databases: Databases): ReservationPlaceReader {
  return { place: (caller, access, placeId) => readReservationPlace(caller, access, databases, placeId, placesScopeFilter(caller.scope)) };
}
