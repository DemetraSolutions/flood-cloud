import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { dropReplacedIndexes } from './warehouse.index-migration.ts';
import type { ReplacedIndex } from './warehouse.index-migration.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';

/** The collection of the inventory sessions. */
export const INVENTORIES_COLLECTION = 'warehouse_inventories';

/** The collection of the counts: one document per product counted in a session (a session may have thousands, so they are never inside the session). */
export const INVENTORY_COUNTS_COLLECTION = 'warehouse_inventory_counts';

/**
 * The indexes of the inventory (step MG5), created at run time: the **unique partial** one on `(placeId, storageId)` (a storage is the pair: a duplicated point of sale has storages with the same ids) while the session is `active` (open or being confirmed: a storage has one at a time, so the second `POST` is a `409` whatever the instance), and the unique one on `(inventoryId, productId)` of the counts (a product is counted once in a session: the upsert is atomic on it). Both are on small collections of their own, so the writes that depend on them wait for them. The index of the movements of a confirmation (`floodCloud.inventory.id`) is on the large `warehouse` collection and belongs to the one guard of `warehouse.indexes.ts`.
 */
export const WAREHOUSE_INVENTORY_INDEXES = Object.freeze({
  sessions: Object.freeze([
    Object.freeze({ key: Object.freeze({ placeId: 1 as const, storageId: 1 as const }), name: 'placeId_1_storageId_1_active', unique: true, partialFilterExpression: Object.freeze({ active: true }) }),
  ]),
  counts: Object.freeze([Object.freeze({ key: Object.freeze({ inventoryId: 1 as const, productId: 1 as const }), name: 'inventoryId_1_productId_1', unique: true })]),
});

/** The index on `storageId` alone that this step replaced: dropped (idempotently) once the new one exists, also when the creation answered that the new indexes are being built or exist already. */
export const WAREHOUSE_INVENTORY_REPLACED_INDEXES: readonly ReplacedIndex[] = Object.freeze([Object.freeze({ name: 'storageId_1_active', replacedBy: 'placeId_1_storageId_1_active' })]);

const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

type IndexSpec = { readonly key: Readonly<Record<string, 1 | -1>>; readonly name: string; readonly unique: true; readonly partialFilterExpression?: Readonly<Record<string, unknown>> };

const specsOf = (indexes: readonly IndexSpec[]) =>
  indexes.map((index) => ({ key: { ...index.key }, name: index.name, unique: true, ...(index.partialFilterExpression === undefined ? {} : { partialFilterExpression: { ...index.partialFilterExpression } }) }));

/**
 * Creates the indexes of the inventory in a group database and reports how it went in the log, never failing (a failure other than "there already" is tried again later by the guard).
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `false` when the creation failed for a reason other than the indexes being there already or being built, or when the index this one replaced could not be dropped. When the indexes are there already or being built, the replaced one is dropped anyway if its replacement exists.
 */
export async function createWarehouseInventoryIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('warehouse_inventories').createIndexes(specsOf(WAREHOUSE_INVENTORY_INDEXES.sessions));
    await db.collection('warehouse_inventory_counts').createIndexes(specsOf(WAREHOUSE_INVENTORY_INDEXES.counts));
    await dropReplacedIndexes(db.collection('warehouse_inventories'), WAREHOUSE_INVENTORY_REPLACED_INDEXES);
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('the indexes of the inventory exist already or are being built', fields);
      try {
        await dropReplacedIndexes(db.collection('warehouse_inventories'), WAREHOUSE_INVENTORY_REPLACED_INDEXES);
      } catch (dropError) {
        logger.error('the replaced index of the inventory could not be dropped', { ...fields, errorName: String((dropError as { readonly name?: unknown } | null)?.name) });
        return false;
      }
      return true;
    }
    logger.error('the indexes of the inventory could not be created', fields);
    return false;
  }
}

/** Makes sure a group has the indexes of the inventory, the first time this process needs them. */
export type WarehouseInventoryIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again. */
export const WAREHOUSE_INVENTORY_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes of the inventory: once per group and process; a real failure is logged and tried again only after {@link WAREHOUSE_INVENTORY_INDEX_RETRY_MS}. The promise never rejects.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createWarehouseInventoryIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): WarehouseInventoryIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createWarehouseInventoryIndexes(db, groupId, logger), WAREHOUSE_INVENTORY_INDEX_RETRY_MS, now);
}
