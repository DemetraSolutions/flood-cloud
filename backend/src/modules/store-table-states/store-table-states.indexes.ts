import { isDeepStrictEqual } from 'node:util';
import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/**
 * The unique index that makes the write of a table a replacement: one bill per `floodCloud.key` (`<placeId>|<tableId>`, written only by this backend). It is partial because the bills of the legacy have no `floodCloud` and, being written without a unique index
 * (its `sync-status` inserts them), may hold duplicates that must never block it: a full unique index would make the legacy fail half way. The legacy creates no index on this collection, so the new backend is the only one that creates it (decision 7 of step TV: an
 * exception to the rule "no index on the legacy collections", created at run time and at the onboarding of a group, never declared in the registry).
 */
export const TABLE_STATES_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.key': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.key_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.key': Object.freeze({ $type: 'string' }) }) }),
});

/** The supporting index of the reads and deletions of the bills of a point of sale and a table (not unique: the legacy may hold several bills of a table). */
export const TABLE_STATES_PLACE_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, 'table.originalTable.id': 1 as const }), options: Object.freeze({ name: 'placeId_1_table.originalTable.id_1' }) });

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** The shortest time before a failed creation of the indexes is tried again (a failure is not repeated on every write). */
export const TABLE_STATES_INDEX_RETRY_MS = 10 * 60 * 1000;

/** Whether the partial filter is the one of the index: `{ 'floodCloud.key': { $type: 'string' } }`, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.key': { $type: 'string' } }, { 'floodCloud.key': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/** Whether the unique index of the key is really there as it must be: the right name, on the key `floodCloud.key`, unique and partial on the text keys (an index with the right name that is something else, left by someone else, would not make a write a replacement). */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const found = (await db.collection('rooms').listIndexes().toArray()).find((index) => index['name'] === TABLE_STATES_KEY_INDEX.options.name);
  if (found?.['unique'] === true && isDeepStrictEqual(found['key'], TABLE_STATES_KEY_INDEX.key) && isKeyFilter(found['partialFilterExpression'])) {
    return true;
  }
  logger.error('the unique index of the state of the tables is not there as it must be', { groupId: groupId.toHexString() });
  return false;
}

/**
 * Creates the indexes of the state of the tables in a group database and reports how it went in the log, never failing: the write that asked for it goes on only if the unique index is there. An index that exists already or is being built is `info`; any other
 * failure is `error` with the group and the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key, with its key and its filter as they must be; `false` otherwise (the guard tries again later, and no bill is saved meanwhile).
 */
export async function createTableStatesIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('rooms').createIndex({ ...TABLE_STATES_KEY_INDEX.key }, { name: TABLE_STATES_KEY_INDEX.options.name, unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } });
    await db.collection('rooms').createIndex({ ...TABLE_STATES_PLACE_INDEX.key }, { name: TABLE_STATES_PLACE_INDEX.options.name });
    return await uniquenessIsThere(db, groupId, logger);
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('the unique index of the state of the tables exists already or is being built', fields);
      return uniquenessIsThere(db, groupId, logger);
    }
    logger.error('the unique index of the state of the tables could not be created', fields);
    return false;
  }
}

/** Makes sure a group has the indexes of the state of the tables before its first bill is written by this process. */
export interface TableStatesIndexGuard {
  /**
   * Creates the indexes if this process has not checked the group yet (once per group and process; a real failure is logged and tried again only after {@link TABLE_STATES_INDEX_RETRY_MS}). It never rejects and tells whether the unique index is there
   * (`false` when it could not be created). It must run **outside** a transaction: an index is not created inside one.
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
export function createTableStatesIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): TableStatesIndexGuard {
  const checked = new Map<string, { done: Promise<boolean>; retryAt: number | null }>();
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<boolean>; retryAt: number | null } = { done: Promise.resolve(false), retryAt: null };
      entry.done = createTableStatesIndexes(groupDatabaseFor(principal, access, databases), access.groupId, logger).then(
        (created) => {
          entry.retryAt = created ? null : now() + TABLE_STATES_INDEX_RETRY_MS;
          return created;
        },
        // A failure the creation could not absorb (the listing of the indexes after a conflict) is a failure like the others: logged without the server's message, tried again after the pause. Never a rejection: a rejected promise kept here would refuse every write of the group until a restart.
        (error: unknown) => {
          logger.error('checking the indexes of the state of the tables failed', { groupId: key, errorName: String((error as { readonly name?: unknown } | null)?.name) });
          entry.retryAt = now() + TABLE_STATES_INDEX_RETRY_MS;
          return false;
        },
      );
      checked.set(key, entry);
      return entry.done;
    },
  };
}
