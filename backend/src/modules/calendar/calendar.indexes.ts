import type { Collection, CreateIndexesOptions, Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import { indexFailureFields, isIndexAlreadyThere } from '../../shared/security/scope/key-index-guard.ts';

/** How long a lock of a day stays after its last use: the bookings of a day are settled long before (90 days). */
export const CALENDAR_LOCK_TTL_SECONDS = 90 * 24 * 60 * 60;

/** The index the events of a place are read with (the range of a calendar page, the bookings of a day): the place, then the start. The legacy creates none; it is an index the new backend creates on its collection (created at run time, never declared in the registry). */
export const CALENDAR_PLACE_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, start: 1 as const }), options: Object.freeze({ name: 'placeId_1_start_1' }) });

/** The index the busy hours of an operator are read with in every place: his appointments by start. */
export const CALENDAR_STAFF_INDEX = Object.freeze({ key: Object.freeze({ 'services.staffSelected': 1 as const, start: 1 as const }), options: Object.freeze({ name: 'services.staffSelected_1_start_1' }) });

/** The expiry of the locks of the bookings (they are rewritten every time a booking of the day is made). */
export const CALENDAR_LOCKS_INDEX = Object.freeze({ key: Object.freeze({ updateDate: 1 as const }), options: Object.freeze({ name: 'updateDate_1_ttl', expireAfterSeconds: CALENDAR_LOCK_TTL_SECONDS }) });

/** Creates one index: `true` when it is there (made now, before or being built), `false` after logging the failure (the name and code of the error, never the text of the server's message). */
async function createOne(collection: Collection<Document>, spec: { readonly key: Readonly<Record<string, 1>>; readonly options: CreateIndexesOptions & { readonly name: string } }, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await collection.createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const fields = { ...indexFailureFields(error, groupId), index: spec.options.name };
    if (isIndexAlreadyThere(error)) {
      logger.info('an index of the calendar exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the calendar could not be created', fields);
    return false;
  }
}

/**
 * Creates the indexes of the calendar in a group database (the events by place and start, the busy hours of an operator, the expiry of the locks) and reports how it went in the log, never failing. All three are always tried.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when all are there; `false` when one could not be created (the guard tries again later).
 */
export async function createCalendarIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const place = await createOne(db.collection('calendar'), CALENDAR_PLACE_INDEX, groupId, logger);
  const staff = await createOne(db.collection('calendar'), CALENDAR_STAFF_INDEX, groupId, logger);
  const locks = await createOne(db.collection('calendar_locks'), CALENDAR_LOCKS_INDEX, groupId, logger);
  return place && staff && locks;
}

/**
 * Builds the guard of the indexes of the calendar: once per group and process, in the background (a failure is logged and tried again after ten minutes).
 *
 * @param databases Database accessor (never one bound to a transaction).
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createCalendarIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): GroupIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createCalendarIndexes(db, groupId, logger), GROUP_INDEX_RETRY_MS, now);
}
