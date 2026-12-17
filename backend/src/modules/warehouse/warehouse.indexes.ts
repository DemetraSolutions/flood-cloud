import { ObjectId } from 'mongodb';
import type { Db, Document, IndexDescription } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import { dropReplacedIndexes } from './warehouse.index-migration.ts';
import type { ReplacedIndex } from './warehouse.index-migration.ts';

/** One index of the `warehouse` collection: its key, its name and, for a partial one, the condition a document must meet to be indexed. */
export interface WarehouseIndex {
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly name: string;
  readonly partial: Readonly<Record<string, unknown>> | undefined;
}

const exists = (field: string): Readonly<Record<string, unknown>> => Object.freeze({ [field]: Object.freeze({ $exists: true }) });

/** The smallest ObjectId: `{ $gt: it }` is true of every other ObjectId and of nothing else (a comparison matches only values of the type of its operand), so it says "the field is an id" in a form a partial index accepts. */
const SMALLEST_OBJECT_ID = ObjectId.createFromHexString('000000000000000000000000');

/** One index of the list: the filter in front, then the order of the list (the newest first, then by id), so the first page of a filtered list is read in index order and stops at the limit. */
const listIndex = (fields: readonly string[], name: string, partial?: Readonly<Record<string, unknown>>): WarehouseIndex =>
  Object.freeze({ key: Object.freeze({ ...Object.fromEntries(fields.map((field) => [field, 1 as const])), date: -1 as const, _id: -1 as const }), name, partial });

/** The name of the index that starts with the storage (the pair `(placeId, storageId)`): the one the blocks of the reset of a storage read through. */
export const WAREHOUSE_STORAGE_INDEX = 'placeId_1_storageId_1_date_-1__id_-1';

/**
 * **The** indexes of the `warehouse` collection in a group database (the only ones this backend creates on it besides the unique one of the origins of `stock.indexes.ts`, which is a different guard on purpose), made by one `createIndexes` behind one guard
 * and never awaited by a request. They are an exception to the rule "no index on the legacy collections" (like the ones of the sales and of the documents): not unique, they hold no data of their own, and a read that cannot use them is still limited in time. Each one exists for a read:
 * - the **list** of the movements, in the order of the list (the newest first, then by id): `(date, _id)` for the unfiltered list and the filters that match most movements (`type`, `ruleId`, the period); `companyId` (the perimeter of a company administrator); `placeId` (of a place administrator, and the filter);
 *   `(placeId, storageId)` (a storage is the pair, and the filter on the storage requires the point of sale, so there is no index on the storage alone); `supplierId` and `origin.kind`, **partial** (a sale or a document has no supplier and a legacy movement no origin, so the index holds a fraction of the collection);
 *   the product (`records.product._id`), which also serves the stock at a date;
 * - the **costs** (`loadCostGroups`): `(records.product._id, date)` **partial on the loads** (`type: 'L'`), so the recalculation of the costs of some products reads only their loads and never the sales that make most of the movements of a product;
 * - the movements of an **inventory** session (`floodCloud.inventory.id`, partial: only the movements a confirmation wrote have it), the only index of the inventory on this collection: the filter `inventoryId` and the listing of the ids of a session read it in index order;
 * - the **reset of a storage**: no index of its own. The blocks of the reset (`countMovements`, `deleteMovementBlock`) read `(placeId, storageId)` with `_id < cutoff` as a condition on the keys of `(placeId, storageId, date, _id)`, in index order and with no sort (the order of the deletion does not matter),
 *   and the recomputation of the stock reads the same index (it runs after the movements before the cutoff are gone, so the storage holds only the few movements written meanwhile);
 * - the movements **the legacy wrote for a sale or for a document** (`legacyState` and `hasDocumentMovements` of `stock.repository.ts`: the first change, refund or cancellation of a sale of the legacy, the change and the deletion of a document): `saleId` and `documentId`, both **partial**.
 *   The legacy writes `saleId: null` on every movement that is not of a sale, so the index of the sale holds only the movements whose `saleId` is an id (`$gt` the smallest ObjectId: the type bracketing of the comparison keeps `null` and any other type out), and an equality on an id implies that condition;
 *   the one of the document holds only the movements that have the field. Both verified with `explain` (an `IXSCAN` on the partial index, no `COLLSCAN`);
 * - the **traceability** of a lot or of a serial number (step LT4, `GET .../warehouse/traceability`): `records.lot.id` and `records.serials`, then the order of the list, both **partial** (only the movements that moved a lot or a serial number have the field, a small part of the collection), so the movements of a lot or of a number are read newest first in index order and stop at the limit. Verified with `explain`.
 */
export const WAREHOUSE_INDEXES: readonly WarehouseIndex[] = Object.freeze([
  listIndex([], 'date_-1__id_-1'),
  listIndex(['companyId'], 'companyId_1_date_-1__id_-1'),
  listIndex(['placeId'], 'placeId_1_date_-1__id_-1'),
  listIndex(['placeId', 'storageId'], WAREHOUSE_STORAGE_INDEX),
  listIndex(['supplierId'], 'supplierId_1_date_-1__id_-1_partial', exists('supplierId')),
  listIndex(['origin.kind'], 'origin.kind_1_date_-1__id_-1_partial', exists('origin.kind')),
  listIndex(['records.product._id'], 'records.product._id_1_date_-1__id_-1'),
  Object.freeze({ key: Object.freeze({ 'records.product._id': 1 as const, date: -1 as const }), name: 'records.product._id_1_date_-1_loads', partial: Object.freeze({ type: 'L' }) }),
  listIndex(['floodCloud.inventory.id'], 'floodCloud.inventory.id_1_date_-1__id_-1', exists('floodCloud.inventory.id')),
  listIndex(['records.lot.id'], 'records.lot.id_1_date_-1__id_-1_partial', exists('records.lot.id')),
  listIndex(['records.serials'], 'records.serials_1_date_-1__id_-1_partial', exists('records.serials')),
  Object.freeze({ key: Object.freeze({ saleId: 1 as const }), name: 'saleId_1_partial', partial: Object.freeze({ saleId: Object.freeze({ $gt: SMALLEST_OBJECT_ID }) }) }),
  Object.freeze({ key: Object.freeze({ documentId: 1 as const }), name: 'documentId_1_partial', partial: exists('documentId') }),
]);

/**
 * The names of the indexes the unique one of the origins excepted: the ones the warehouse had before this set, each dropped (idempotently, and only when the index that replaces it exists) after the new ones are created. The ones on the storage alone are ambiguous (a duplicated point of sale has storages with the same ids);
 * the non-partial ones of the supplier and of the origin were replaced by partial ones (another specification, so another name); the inventory had an index of its own on `_id` and the reset one on `(placeId, storageId, _id)`, both covered now by the indexes of the list.
 */
export const WAREHOUSE_REPLACED_INDEXES: readonly ReplacedIndex[] = Object.freeze([
  Object.freeze({ name: 'storageId_1_date_-1__id_-1', replacedBy: 'placeId_1_storageId_1_date_-1__id_-1' }),
  Object.freeze({ name: 'supplierId_1_date_-1__id_-1', replacedBy: 'supplierId_1_date_-1__id_-1_partial' }),
  Object.freeze({ name: 'origin.kind_1_date_-1__id_-1', replacedBy: 'origin.kind_1_date_-1__id_-1_partial' }),
  Object.freeze({ name: 'floodCloud.inventory.id_1__id_1', replacedBy: 'floodCloud.inventory.id_1_date_-1__id_-1' }),
  Object.freeze({ name: 'placeId_1_storageId_1__id_1', replacedBy: 'placeId_1_storageId_1_date_-1__id_-1' }),
  Object.freeze({ name: 'storageId_1__id_1', replacedBy: 'placeId_1_storageId_1_date_-1__id_-1' }),
]);

/** The `codeName` of the answer that says an index is being built by another call: not a failure and nothing to report beyond information. */
const IN_PROGRESS = 'IndexBuildAlreadyInProgress';

/** The `codeName` of the answers that say an index of the same key or of the same name exists with another specification (or under another name). */
const CONFLICTS: readonly string[] = ['IndexOptionsConflict', 'IndexKeySpecsConflict'];

const specOf = (index: WarehouseIndex): IndexDescription => ({ key: { ...index.key }, name: index.name, ...(index.partial === undefined ? {} : { partialFilterExpression: { ...index.partial } }) });

/** Whether an index the collection has is the same as a wanted one in everything but the name: the same key in the same order and the same partial condition (compared as JSON: an ObjectId of the condition, stored or wanted, is serialised to its hexadecimal text on both sides, so two equal conditions compare equal). */
const sameIndex = (stored: Document, wanted: WarehouseIndex): boolean =>
  JSON.stringify(Object.entries(stored['key'] as Document)) === JSON.stringify(Object.entries(wanted.key)) && JSON.stringify(stored['partialFilterExpression'] ?? null) === JSON.stringify(wanted.partial ?? null);

const failureFields = (error: unknown, groupId: ObjectId) => {
  const failure = error as { readonly name?: unknown; readonly code?: unknown };
  return { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
};

const codeNameOf = (error: unknown): unknown => (error as { readonly codeName?: unknown } | null)?.codeName;

/**
 * Creates the indexes of the warehouse in a group database and reports how it went in the log, never failing: the read or the job that asked for them goes on with its own time limit. All of them are created with **one** `createIndexes`; if the server answers that one conflicts with an index that exists
 * (the same name with another specification, or the same key under another name), nothing was created, so each index is then created on its own and the ones that conflict are looked at one by one: an index that exists with the same key and the same condition (whatever its name) is `info`;
 * one that cannot be there because another specification has its name or its key is `warn` with its name (never the text of the server's message), because it is not going to be served by itself. Any other failure is `error` with the group and the kind of failure. The indexes that were replaced are dropped after the creation,
 * each only when its replacement exists.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `false` when the creation failed for a reason other than the indexes being there already, being built or in conflict (the guard tries again later), or when a replaced index could not be dropped.
 */
export async function createWarehouseIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const movements = db.collection('warehouse');
  /** Creates one index alone; says whether it is there (or being built) and logs a conflict that remains. */
  const createAlone = async (index: WarehouseIndex): Promise<boolean> => {
    try {
      await movements.createIndexes([specOf(index)]);
      return true;
    } catch (error) {
      const codeName = codeNameOf(error);
      if (codeName === IN_PROGRESS) {
        logger.info('an index of the warehouse movements is being built', { ...failureFields(error, groupId), index: index.name });
        return true;
      }
      if (typeof codeName === 'string' && CONFLICTS.includes(codeName)) {
        if ((await movements.indexes()).some((stored) => sameIndex(stored, index))) {
          logger.info('an index of the warehouse movements exists already under another name', { ...failureFields(error, groupId), index: index.name });
        } else {
          logger.warn('an index of the warehouse movements conflicts with one that exists with another specification', { ...failureFields(error, groupId), index: index.name });
        }
        return true;
      }
      logger.error('an index of the warehouse movements could not be created', { ...failureFields(error, groupId), index: index.name });
      return false;
    }
  };
  try {
    try {
      await movements.createIndexes(WAREHOUSE_INDEXES.map(specOf));
    } catch (error) {
      const codeName = codeNameOf(error);
      if (codeName !== IN_PROGRESS && !(typeof codeName === 'string' && CONFLICTS.includes(codeName))) {
        logger.error('the indexes of the warehouse movements could not be created', failureFields(error, groupId));
        return false;
      }
      let created = true;
      for (const index of WAREHOUSE_INDEXES) {
        created = (await createAlone(index)) && created;
      }
      if (!created) {
        return false;
      }
    }
    await dropReplacedIndexes(movements, WAREHOUSE_REPLACED_INDEXES);
    return true;
  } catch (error) {
    logger.error('the indexes of the warehouse movements could not be checked or the replaced ones dropped', failureFields(error, groupId));
    return false;
  }
}

/** Makes sure a group has the indexes of the warehouse, the first time this process needs them. */
export type WarehouseIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again (a failure is not repeated on every read). */
export const WAREHOUSE_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes of the warehouse, the **only** one: the list, the reports, the inventory, the reset and their jobs all use it, and so do the writes of the sales and of the documents that read the movements the legacy wrote (they ask for it before their transaction opens, never inside it). Once per group and process, a real failure is logged and tried again only after {@link WAREHOUSE_INDEX_RETRY_MS}. A request does not wait for it
 * (`void guard.ensure(...)`: the promise never rejects); a background job, which has no client waiting, may wait for it so its first block finds the indexes it reads with.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createWarehouseIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): WarehouseIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createWarehouseIndexes(db, groupId, logger), WAREHOUSE_INDEX_RETRY_MS, now);
}
