import { isDeepStrictEqual } from 'node:util';
import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { POS_RECORD_KINDS, POS_RECORD_SPECS } from './pos-records.kinds.ts';

/**
 * The indexes of the closures, shifts and work shifts of a group, created at run time (the legacy creates none on these collections, so the new backend is the only one that does; the exception to "no index on a legacy collection" is the same one the sales and the state of the tables have): a unique
 * partial index on `floodCloud.key` (`<placeId>|<key of the request>`, written only by this backend) that makes the write of the store key idempotent, and a descending index on the date the lists read by. The unique index is partial because the records of the legacy have no
 * `floodCloud` and may hold anything else, so it can never refuse one of theirs.
 */
export const POS_RECORD_KEY_INDEX_NAME = 'floodCloud.key_1';

/** The `codeName` of the answers that say an index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** The shortest time before a failed creation of the indexes is tried again (a failure is not repeated on every request). */
export const POS_RECORD_INDEX_RETRY_MS = 10 * 60 * 1000;

/** Whether the partial filter is the one of the index, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.key': { $type: 'string' } }, { 'floodCloud.key': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/** Whether the unique index of the key is there as it must be on a collection: the right name, on the right key, unique and partial on the text keys. */
async function uniquenessIsThere(db: Db, collection: string, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const found = (await db.collection(collection).listIndexes().toArray()).find((index) => index['name'] === POS_RECORD_KEY_INDEX_NAME);
  if (found?.['unique'] === true && isDeepStrictEqual(found['key'], { 'floodCloud.key': 1 }) && isKeyFilter(found['partialFilterExpression'])) {
    return true;
  }
  logger.error('the unique index of a closure, shift or work shift collection is not there as it must be', { groupId: groupId.toHexString(), collection });
  return false;
}

/**
 * Creates the indexes of the three collections in a group database and reports how it went in the log, never failing: the write that asked for it goes on only if the unique indexes are there. An index that exists already or is being built is `info`; any other failure is `error`
 * with the group and the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key on every collection as it must be.
 */
export async function createPosRecordIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  let all = true;
  for (const kind of POS_RECORD_KINDS) {
    const { collection, dateField } = POS_RECORD_SPECS[kind];
    try {
      await db.collection(collection).createIndex({ 'floodCloud.key': 1 }, { name: POS_RECORD_KEY_INDEX_NAME, unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } });
      await db.collection(collection).createIndex({ [dateField]: -1 }, { name: `${dateField}_-1` });
      all = (await uniquenessIsThere(db, collection, groupId, logger)) && all;
    } catch (error) {
      const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
      const fields = { groupId: groupId.toHexString(), collection, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
      if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
        logger.info('an index of a closure, shift or work shift collection exists already or is being built', fields);
        all = (await uniquenessIsThere(db, collection, groupId, logger)) && all;
      } else {
        logger.error('an index of a closure, shift or work shift collection could not be created', fields);
        all = false;
      }
    }
  }
  return all;
}

/** Makes sure a group has the indexes of the closures, shifts and work shifts before this process first needs them. */
export interface PosRecordIndexGuard {
  /**
   * Creates the indexes if this process has not checked the group yet (once per group and process; a real failure is logged and tried again only after {@link POS_RECORD_INDEX_RETRY_MS}). It never rejects and tells whether the unique indexes are there. It must run **outside** a transaction.
   *
   * @param principal The caller, whose perimeter the access is checked against.
   * @param access A verified group access.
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
export function createPosRecordIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): PosRecordIndexGuard {
  const checked = new Map<string, { done: Promise<boolean>; retryAt: number | null }>();
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<boolean>; retryAt: number | null } = { done: Promise.resolve(false), retryAt: null };
      entry.done = createPosRecordIndexes(groupDatabaseFor(principal, access, databases), access.groupId, logger).then(
        (created) => {
          entry.retryAt = created ? null : now() + POS_RECORD_INDEX_RETRY_MS;
          return created;
        },
        // A failure the creation could not absorb (the listing of the indexes after a conflict) is a failure like the others: logged without the server's message, tried again after the pause. Never a rejection: a read does not wait for it, and a
        // rejected promise kept here would refuse every write of the group until a restart.
        (error: unknown) => {
          logger.error('checking the indexes of the closures, shifts and work shifts failed', { groupId: key, errorName: String((error as { readonly name?: unknown } | null)?.name) });
          entry.retryAt = now() + POS_RECORD_INDEX_RETRY_MS;
          return false;
        },
      );
      checked.set(key, entry);
      return entry.done;
    },
  };
}
