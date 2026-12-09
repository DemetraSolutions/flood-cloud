import { isDeepStrictEqual } from 'node:util';
import type { CreateIndexesOptions, Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/**
 * The index the table reservations are read with: the place, then the date, newest first. The legacy creates none on `table_reservation`, which holds the reservations of every place of a group, so the list of a day of a place would scan them all. The legacy owns the
 * collection: this is an index the new backend creates on it (step PT, the same exception as the ones of the documents and of the state of the tables: created at run time and at the onboarding of a group, never declared in the registry). Not unique, it holds no data of its own.
 */
export const TABLE_RESERVATIONS_INDEX = Object.freeze({
  key: Object.freeze({ placeId: 1 as const, dateFrom: -1 as const }),
  options: Object.freeze({ name: 'placeId_1_dateFrom_-1' }),
});

/**
 * The unique index that makes the write of a reservation a replacement (step PT2): one reservation per `floodCloud.key` (`<placeId>|<timestampId>`, written only by this backend). It is partial because the reservations of the legacy have no `floodCloud` and, being written
 * without a unique index, may hold duplicates that must never block the legacy: a full unique index would make it fail half way.
 */
export const TABLE_RESERVATIONS_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.key': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.key_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.key': Object.freeze({ $type: 'string' }) }) }),
});

/** The supporting index of the reads and deletions of the reservations of a point of sale by their `timestampId` (step PT2). Not unique: the legacy may hold several reservations with the same one. */
export const TABLE_RESERVATIONS_TIMESTAMP_INDEX = Object.freeze({
  key: Object.freeze({ placeId: 1 as const, timestampId: 1 as const }),
  options: Object.freeze({ name: 'placeId_1_timestampId_1' }),
});

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** The shortest time before a failed creation of the indexes is tried again (a failure is not repeated on every request). */
export const TABLE_RESERVATIONS_INDEX_RETRY_MS = 10 * 60 * 1000;

/** Whether the partial filter is the one of the key index: `{ 'floodCloud.key': { $type: 'string' } }`, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.key': { $type: 'string' } }, { 'floodCloud.key': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/** Creates one index: `true` when it is there (made now, before, with another name, or being built), `false` after logging the failure (the name and code of the error, never the text of the server's message). */
async function createOne(db: Db, spec: { readonly key: Readonly<Record<string, 1 | -1>>; readonly options: CreateIndexesOptions & { readonly name: string } }, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('table_reservation').createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), index: spec.options.name, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('an index of the table reservations exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the table reservations could not be created', fields);
    return false;
  }
}

/** The fields of the log of a failure: the group, the name and the code of the error, never the text of the server's message. */
function failureFields(error: unknown, groupId: ObjectId): { readonly groupId: string; readonly errorName: string; readonly errorCode: number | null } {
  const failure = error as { readonly name?: unknown; readonly code?: unknown };
  return { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
}

/** Whether the unique index of the key is really there as it must be: the right name, on the key `floodCloud.key`, unique and partial on the text keys (an index with the right name that is something else would not make a write a replacement). A failure to list the indexes is logged and means `false`, never a rejection. */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    const found = (await db.collection('table_reservation').listIndexes().toArray()).find((index) => index['name'] === TABLE_RESERVATIONS_KEY_INDEX.options.name);
    if (found?.['unique'] === true && isDeepStrictEqual(found['key'], TABLE_RESERVATIONS_KEY_INDEX.key) && isKeyFilter(found['partialFilterExpression'])) {
      return true;
    }
    logger.error('the unique index of the table reservations is not there as it must be', { groupId: groupId.toHexString() });
    return false;
  } catch (error) {
    logger.error('the indexes of the table reservations could not be listed', failureFields(error, groupId));
    return false;
  }
}

/**
 * Creates the indexes of the table reservations in a group database (the unique partial one of the key, the one of the place and the date and the one of the place and the `timestampId`) and reports how it went in the log, never failing. All three are always tried,
 * whatever happens to the first. An index that exists already or is being built is `info`; any other failure is `error` with the group and the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when the three are there and `listIndexes` shows the unique partial index of the key with its key and its filter as they must be; `false` otherwise (the guard tries again later, and no reservation is saved meanwhile).
 */
export async function createTableReservationsIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const unique = await createOne(db, TABLE_RESERVATIONS_KEY_INDEX, groupId, logger);
  const dated = await createOne(db, TABLE_RESERVATIONS_INDEX, groupId, logger);
  const stamped = await createOne(db, TABLE_RESERVATIONS_TIMESTAMP_INDEX, groupId, logger);
  return unique && dated && stamped && (await uniquenessIsThere(db, groupId, logger));
}

/** Makes sure a group has the indexes of the table reservations before this process reads or writes them for the first time. */
export interface TableReservationsIndexGuard {
  /**
   * Creates the indexes if this process has not checked the group yet (once per group and process; a failure of any kind is logged with the group and the kind of failure, resolves `false` and is tried again only after {@link TABLE_RESERVATIONS_INDEX_RETRY_MS}). It never rejects and tells whether all the indexes are there: a read
   * ignores the answer and does not wait for it, a write goes on only when it is `true`. It must run **outside** a transaction: an index is not created inside one.
   */
  ensure(principal: ScopeHolder, access: GroupAccess): Promise<boolean>;
}

/**
 * Builds the guard of the indexes.
 *
 * @param databases Database accessor (never one bound to a transaction).
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createTableReservationsIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): TableReservationsIndexGuard {
  const checked = new Map<string, { done: Promise<boolean>; retryAt: number | null }>();
  /** The creation of the indexes of a group, which never rejects: whatever fails (the database of the group included) is logged and is `false`, so the guard tries again after the pause and no rejected promise is kept or left unhandled. */
  const createdSafely = async (principal: ScopeHolder, access: GroupAccess): Promise<boolean> => {
    try {
      return await createTableReservationsIndexes(groupDatabaseFor(principal, access, databases), access.groupId, logger);
    } catch (error) {
      logger.error('the indexes of the table reservations could not be checked', failureFields(error, access.groupId));
      return false;
    }
  };
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<boolean>; retryAt: number | null } = { done: Promise.resolve(false), retryAt: null };
      entry.done = createdSafely(principal, access).then((created) => {
        entry.retryAt = created ? null : now() + TABLE_RESERVATIONS_INDEX_RETRY_MS;
        return created;
      });
      checked.set(key, entry);
      return entry.done;
    },
  };
}
