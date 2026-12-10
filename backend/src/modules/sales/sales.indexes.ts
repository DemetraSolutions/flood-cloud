import type { Collection, Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import { STATS_CUSTOMER_SALES_INDEX } from '../stats/stats.indexes.ts';
import { dropReplacedIndex } from '../warehouse/warehouse.index-migration.ts';

/**
 * The index the purchases of a customer are read with: the customer, then the date. It is **the same index** the CRM reads the history of the customers with (`STATS_CUSTOMER_SALES_INDEX` of `stats.indexes.ts`: the same key, name and partial
 * condition, so creating it here or there is the same idempotent `createIndex`): partial on the sales whose copy of the customer has an id, which are a few percent of the sales, so it stays small. Every read of this backend by customer is an equality
 * or an `$in` of ids on `customer._id`, which implies the partial condition, so the planner uses it (verified with `explain`: the list, the summary and the search of the point of sale).
 *
 * Until December 2026 this module created another index for the same reads, `customer._id_1_date_-1` (`{ 'customer._id': 1, date: -1 }`, not partial: it held one key for every sale, with or without a customer). It is no longer created,
 * and where it exists {@link createSalesIndexes} drops it once this one is built ({@link SALES_REPLACED_CUSTOMER_INDEX}).
 *
 * The legacy has no index on `customer._id`, and creates its own indexes on the sales only at every sale, so this is an index the new backend creates on a collection the legacy owns (an exception to the rule "no index on the legacy
 * collections of the sales", decided by the user at step V1). The index is not unique and holds no data of its own.
 */
export const SALES_CUSTOMER_INDEX = STATS_CUSTOMER_SALES_INDEX;

/**
 * The index of the list of the sales: the date, then the id, both descending, which is the order of the list and of the export (`find` and `exportBatch` of `sales.repository.ts` sort by `{ date: -1, _id: -1 }`). With it a page of the list that is not
 * filtered by customer is read in index order and stops at the limit, with no sort in memory (verified with `explain`); a summary or a count over a period reads the bounds of the dates on it. The legacy has no index that starts with the date
 * on every group, so this is one more index the new backend creates on a collection the legacy owns (the same exception as {@link SALES_CUSTOMER_INDEX}, decided by the user in December 2026). Not unique, it holds no data of its own.
 */
export const SALES_LIST_INDEX = Object.freeze({ key: Object.freeze({ date: -1 as const, _id: -1 as const }), options: Object.freeze({ name: 'date_-1__id_-1' }) });

/**
 * The index of the purchases of a customer this module created until December 2026, replaced by {@link SALES_CUSTOMER_INDEX}. Only this backend ever created it (the legacy has no index on `customer._id`), so it is dropped by name, and only
 * when the index that replaces it is listed, that is completely built: a group never stays without an index for the reads by customer.
 */
export const SALES_REPLACED_CUSTOMER_INDEX = 'customer._id_1_date_-1';

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** Creates one index of the sales: `true` when it is there (made now, before, with another name, or being built), `false` after logging the failure (the name and code of the error, never the text of the server's message). */
async function createOne(collection: Collection<Document>, spec: typeof SALES_CUSTOMER_INDEX | typeof SALES_LIST_INDEX, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await collection.createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), index: spec.options.name, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('an index of the sales exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the sales could not be created', fields);
    return false;
  }
}

/**
 * Creates the indexes of the reads of the sales in a group database (the one of the purchases of a customer, {@link SALES_CUSTOMER_INDEX}, and the one of the list, {@link SALES_LIST_INDEX}), and reports how it went in the log, never failing: the read
 * that asked for them goes on with its own time limit and with the plan it had until the index is built (the server does not block reads or writes while it builds one). Each index is created on its own and both are always tried, so the failure of one
 * never prevents the other. Then the index this module used to create for the purchases of a customer is dropped where it still exists, only if the one that replaces it is built ({@link SALES_REPLACED_CUSTOMER_INDEX}). An index that exists already with another name (an administrator made it) or is being built is `info`; any other failure is `error` with the group, the name of the index and the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when both are there and the replaced one is gone or waits for its replacement, `false` when a creation failed for a reason other than the index being there already or being built, or the drop failed (the guard tries again later).
 */
export async function createSalesIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const sales = db.collection('sales');
  const customer = await createOne(sales, SALES_CUSTOMER_INDEX, groupId, logger);
  const list = await createOne(sales, SALES_LIST_INDEX, groupId, logger);
  try {
    // Dropping an index is a change of the catalog only: nothing is read or rebuilt. An index that is not there is not an error.
    await dropReplacedIndex(sales, SALES_REPLACED_CUSTOMER_INDEX, SALES_CUSTOMER_INDEX.options.name);
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown };
    logger.error('the replaced index of the sales could not be dropped', { groupId: groupId.toHexString(), index: SALES_REPLACED_CUSTOMER_INDEX, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null });
    return false;
  }
  return customer && list;
}

/** Makes sure a group has the indexes of the reads of the sales, the first time this process reads them. */
export type SalesIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again (a failure is not repeated on every read). */
export const SALES_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes of the reads of the sales (the list, the export, the summary, by customer or not): once per group and process, a real failure is logged and tried again only after {@link SALES_INDEX_RETRY_MS}. The caller does not wait for it: the promise never rejects, so it can be ignored, and tests wait for it.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createSalesIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): SalesIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createSalesIndexes(db, groupId, logger), SALES_INDEX_RETRY_MS, now);
}
