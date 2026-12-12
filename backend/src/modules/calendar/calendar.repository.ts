import type { Document, Filter, ObjectId } from 'mongodb';
import { CALENDAR_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { AppError } from '../../shared/http/errors.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { readCalendarSetup } from '../../shared/security/scope/group-mirror.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { entityProjection, sameAs } from '../product-catalog/entity.repository.ts';
import { MAX_EVENT_DAYS } from './calendar.schemas.ts';

/** The most events a list of the calendar returns (more is flagged `truncated`). */
export const MAX_EVENTS = 500;

/** The most bookings of one day the algorithm reads; a day with more is refused (`503`) rather than computed on part of the data. */
export const MAX_DAY_BOOKINGS = 2000;

/** The most services a place can offer in the options. */
export const MAX_OPTION_SERVICES = 300;

/** The most operators the options of a place read. */
export const MAX_OPTION_STAFF = 300;

/** The most customers read for one page of events. */
export const MAX_PAGE_CUSTOMERS = 500;

/**
 * How far before the start of a range a document that overlaps it can start: the longest document this API writes (a generic event of {@link MAX_EVENT_DAYS} days; a booking is far shorter: at most ten services of under a hundred hours each).
 * Every read by overlap asks for `start >= from - this` besides `start < to` and `end > from`, so the index on the start is scanned between two bounds instead of from the first document of the place (or of the operator).
 *
 * What it leaves out: a document of the legacy longer than this is found only by the ranges that begin within this time from its start (later it is not listed and does not count as busy; it is still read, changed and deleted by its id). A document whose
 * dates are texts is matched by no range, with or without this bound (a range of dates only matches dates). Neither is an error.
 */
export const MAX_STORED_SPAN_MS = MAX_EVENT_DAYS * 86_400_000;

/** The most roles an operator of a service can have (the roles that work with the public). */
const STAFF_ROLES = ['SA', 'CA', 'PA'] as const;

const PROJECTION = entityProjection(CALENDAR_OWNED_FIELDS);
const BOOKING_PROJECTION = { placeId: 1, start: 1, end: 1, stackable: 1, 'services._id': 1, 'services.start': 1, 'services.end': 1, 'services.staffSelected': 1 } as const;
const STAFF_PROJECTION = { name: 1, surname: 1, userName: 1, role: 1, companyId: 1, placeId: 1, placesId: 1, servicesId: 1, shiftTime: 1, status: 1, trash: 1 } as const;
const MONGO_DUPLICATE = 11000;

/** A lock document: its `_id` is `<placeId>:<YYYY-MM-DD>` or `staff:<userId>:<YYYY-MM-DD>`. */
interface LockDocument {
  readonly _id: string;
  readonly claims?: number;
  readonly updateDate?: Date;
}

/** The `calendar` collection of a group database and the data the algorithm and the views read around it, as seen by a caller. */
export interface CalendarRepository {
  /** The point of sale (the copy of the group), `null` when it does not exist. */
  place(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<Document | null>;
  /** The events and bookings of a place that overlap `[from, to)` and start at most {@link MAX_STORED_SPAN_MS} before `from`, by start, at most `limit` (one more than `limit` means more exist). */
  events(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, from: Date, to: Date, limit: number): Promise<Document[]>;
  /** One event or booking with every owned field, `null` when it does not exist. */
  event(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  /**
   * The bookings of a place that overlap `[from, to)`, with what the algorithm needs.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when there are more than {@link MAX_DAY_BOOKINGS}.
   */
  bookings(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, from: Date, to: Date): Promise<Document[]>;
  /**
   * The bookings of OTHER places that overlap `[from, to)` and name one of the operators.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when there are more than {@link MAX_DAY_BOOKINGS}.
   */
  staffBookings(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, staffIds: readonly ObjectId[], from: Date, to: Date): Promise<Document[]>;
  /** The services (products of type `service`, not in the trash) with these ids, or the first {@link MAX_OPTION_SERVICES} of the group when `ids` is `null`. */
  services(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[] | null): Promise<Document[]>;
  /** The users of the group with these ids (whatever they are: the caller decides who may be an operator). */
  staff(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /** The users who may be operators of the place: the group administrators, the administrators of its company and of the place (up to {@link MAX_OPTION_STAFF}). */
  staffOfPlace(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, companyId: ObjectId): Promise<Document[]>;
  /** The contacts of the group with these ids, with the fields the views and the durations read. */
  customers(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /** Inserts a whole new document. */
  insert(principal: ScopeHolder, access: GroupAccess, document: Document): Promise<void>;
  /** Sets owned fields only if the document is still as it was read; returns whether it was. */
  update(principal: ScopeHolder, access: GroupAccess, id: ObjectId, set: Document, readDate: unknown): Promise<boolean>;
  /** Deletes a document only if it is still as it was read; returns whether one was deleted. */
  remove(principal: ScopeHolder, access: GroupAccess, id: ObjectId, readDate: unknown): Promise<boolean>;
  /** Makes sure the lock documents exist (outside the transaction: a concurrent first insert of the same lock is not an error). */
  ensureLocks(principal: ScopeHolder, access: GroupAccess, keys: readonly string[], now: Date): Promise<void>;
  /** Writes the lock documents in the transaction, so a concurrent transaction on any of them conflicts and runs again on the committed state. */
  touchLocks(principal: ScopeHolder, access: GroupAccess, keys: readonly string[], now: Date): Promise<void>;
}

/** The ids as they may be stored: an `ObjectId` or its hexadecimal text (the legacy wrote both). */
const either = (id: ObjectId): [ObjectId, string] => [id, id.toHexString()];
const eitherAll = (ids: readonly ObjectId[]): Array<ObjectId | string> => ids.flatMap(either);

/**
 * Builds the repository of the calendar. Every collection is opened from the verified group access, so a document of another group is never reachable; the keys an update sets are checked against the owned fields.
 *
 * @param databases Database accessor (the one bound to a transaction when the repository is built for one).
 */
export function createCalendarRepository(databases: Databases): CalendarRepository {
  const db = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases);
  const calendar = (principal: ScopeHolder, access: GroupAccess) => db(principal, access).collection('calendar');
  // Both bounds are on `start`, the second key of the two indexes (`placeId_1_start_1`, `services.staffSelected_1_start_1`): the scan is limited to that window, and `end` is checked on the documents it finds.
  const overlapping = (from: Date, to: Date): Filter<Document> => ({ start: { $gte: new Date(from.getTime() - MAX_STORED_SPAN_MS), $lt: to }, end: { $gt: from } });
  const guardedBookings = async (principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document[]> => {
    const found = await bounded(() => calendar(principal, access).find(filter, { projection: BOOKING_PROJECTION, sort: { start: 1 }, limit: MAX_DAY_BOOKINGS + 1, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    if (found.length > MAX_DAY_BOOKINGS) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    return found;
  };
  return {
    place: (principal, access, placeId) => readCalendarSetup(principal, access, databases, placeId),

    events: (principal, access, placeId, from, to, limit) =>
      bounded(() => calendar(principal, access).find({ placeId: { $in: either(placeId) }, ...overlapping(from, to) }, { projection: PROJECTION, sort: { start: 1, _id: 1 }, limit: limit + 1, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    event: (principal, access, id) => bounded(() => calendar(principal, access).findOne({ _id: id }, { projection: PROJECTION, maxTimeMS: LIST_MAX_TIME_MS })),

    bookings: (principal, access, placeId, from, to) => guardedBookings(principal, access, { placeId: { $in: either(placeId) }, 'services.0': { $exists: true }, ...overlapping(from, to) }),

    staffBookings: (principal, access, placeId, staffIds, from, to) =>
      guardedBookings(principal, access, { placeId: { $nin: either(placeId) }, 'services.staffSelected': { $in: eitherAll(staffIds) }, ...overlapping(from, to) }),

    services: (principal, access, ids) =>
      bounded(() =>
        db(principal, access)
          .collection('products')
          .find({ type: 'service', trash: { $ne: true }, ...(ids === null ? {} : { _id: { $in: [...ids] } }) }, { projection: { name: 1, time: 1, max: 1, 'colors.pos.text': 1, 'colors.pos.background': 1, placesAvailability: 1 }, sort: { _id: 1 }, limit: ids === null ? MAX_OPTION_SERVICES : ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      ),

    staff: (_principal, access, ids) =>
      bounded(() => databases.common().collection('users').find({ _id: { $in: [...ids] }, groupId: access.groupId }, { projection: STAFF_PROJECTION, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    staffOfPlace: (_principal, access, placeId, companyId) =>
      bounded(() =>
        databases
          .common()
          .collection('users')
          .find(
            {
              groupId: access.groupId,
              trash: { $ne: true },
              status: true,
              role: { $in: [...STAFF_ROLES] },
              'servicesId.0': { $exists: true },
              $or: [{ role: 'SA' }, { role: 'CA', companyId: { $in: either(companyId) } }, { role: 'PA', $or: [{ placeId: { $in: either(placeId) } }, { placesId: { $in: either(placeId) } }] }],
            },
            { projection: STAFF_PROJECTION, sort: { _id: 1 }, limit: MAX_OPTION_STAFF, maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      ),

    customers: (principal, access, ids) =>
      bounded(() =>
        db(principal, access)
          .collection('contacts')
          .find({ _id: { $in: [...ids] } }, { projection: { name: 1, surname: 1, companyName: 1, telephone: 1, email: 1, services: 1, trash: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      ),

    insert: async (principal, access, document) => {
      await calendar(principal, access).insertOne(document);
    },

    update: async (principal, access, id, set, readDate) => {
      const owned = new Set(CALENDAR_OWNED_FIELDS);
      for (const key of Object.keys(set)) {
        if (!owned.has(key)) {
          throw new Error(`Refusing to write ${key}: not an owned field`);
        }
      }
      return (await calendar(principal, access).updateOne({ _id: id, ...sameAs('updateDate', readDate) }, { $set: set })).matchedCount === 1;
    },

    remove: async (principal, access, id, readDate) => (await calendar(principal, access).deleteOne({ _id: id, ...sameAs('updateDate', readDate) })).deletedCount === 1,

    ensureLocks: async (principal, access, keys, now) => {
      for (const key of keys) {
        try {
          await db(principal, access).collection<LockDocument>('calendar_locks').updateOne({ _id: key }, { $setOnInsert: { claims: 0, updateDate: now } }, { upsert: true });
        } catch (error) {
          // Two requests creating the same lock at once: the one that lost finds it there.
          if ((error as { code?: unknown }).code !== MONGO_DUPLICATE) {
            throw error;
          }
        }
      }
    },

    touchLocks: async (principal, access, keys, now) => {
      for (const key of keys) {
        // An upsert: a lock that expired between `ensureLocks` and here (the TTL index) is made again in the transaction instead of being silently skipped, which would leave the booking unprotected.
        await db(principal, access).collection<LockDocument>('calendar_locks').updateOne({ _id: key }, { $inc: { claims: 1 }, $set: { updateDate: now } }, { upsert: true });
      }
    },
  };
}
