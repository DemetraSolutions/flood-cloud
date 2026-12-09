import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { dropReplacedIndexes } from './warehouse.index-migration.ts';
import type { ReplacedIndex } from './warehouse.index-migration.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';

/**
 * The indexes of the jobs that reset a storage (step MG6), created at run time like the others of the warehouse: the **unique partial** one on `(placeId, storageId)` (a storage is the pair: a duplicated point of sale has storages with the same ids) while the job is `active` (a storage has one job at a time: the second `POST` is a `409`, whatever the instance),
 * the list of the jobs newest first needs none (it reads the index of `_id` backwards), and one finds the last completed reset of a storage. The jobs hold no data of the legacy and are of this backend alone.
 */
export const WAREHOUSE_RESET_INDEXES = Object.freeze([
  Object.freeze({ key: Object.freeze({ placeId: 1 as const, storageId: 1 as const }), name: 'placeId_1_storageId_1_active', unique: true, partialFilterExpression: Object.freeze({ active: true }) }),
  Object.freeze({ key: Object.freeze({ placeId: 1 as const, storageId: 1 as const, state: 1 as const, finishedAt: -1 as const }), name: 'placeId_1_storageId_1_state_1_finishedAt_-1' }),
]);

/** The indexes of the jobs keyed on the storage id alone that this step replaced: each is dropped (idempotently) once the index that replaces it exists, also when the creation answered that the new indexes are being built or exist already. */
export const WAREHOUSE_RESET_REPLACED_INDEXES: readonly ReplacedIndex[] = Object.freeze([
  Object.freeze({ name: 'storageId_1_active', replacedBy: 'placeId_1_storageId_1_active' }),
  Object.freeze({ name: 'storageId_1_state_1_finishedAt_-1', replacedBy: 'placeId_1_storageId_1_state_1_finishedAt_-1' }),
]);

const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/**
 * Creates the indexes of the resets in a group database and reports how it went in the log, never failing (a failure other than "there already" is tried again later by the guard).
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `false` when the creation failed for a reason other than the indexes being there already or being built, or when the indexes this one replaced could not be dropped. When the indexes are there already or being built, the replaced ones are dropped anyway if their replacement exists.
 */
export async function createWarehouseResetIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('warehouse_storage_resets').createIndexes(WAREHOUSE_RESET_INDEXES.map((index) => ({ key: { ...index.key }, name: index.name, ...('unique' in index ? { unique: true, partialFilterExpression: { ...index.partialFilterExpression } } : {}) })));
    await dropReplacedIndexes(db.collection('warehouse_storage_resets'), WAREHOUSE_RESET_REPLACED_INDEXES);
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('the indexes of the resets of a storage exist already or are being built', fields);
      try {
        await dropReplacedIndexes(db.collection('warehouse_storage_resets'), WAREHOUSE_RESET_REPLACED_INDEXES);
      } catch (dropError) {
        logger.error('the replaced indexes of the resets of a storage could not be dropped', { ...fields, errorName: String((dropError as { readonly name?: unknown } | null)?.name) });
        return false;
      }
      return true;
    }
    logger.error('the indexes of the resets of a storage could not be created', fields);
    return false;
  }
}

/** Makes sure a group has the indexes of the resets, the first time this process needs them. */
export type WarehouseResetIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again. */
export const WAREHOUSE_RESET_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes of the resets: once per group and process; a real failure is logged and tried again only after {@link WAREHOUSE_RESET_INDEX_RETRY_MS}. The promise never rejects.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createWarehouseResetIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): WarehouseResetIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createWarehouseResetIndexes(db, groupId, logger), WAREHOUSE_RESET_INDEX_RETRY_MS, now);
}
