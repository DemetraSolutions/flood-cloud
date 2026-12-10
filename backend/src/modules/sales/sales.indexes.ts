import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import { STATS_CUSTOMER_SALES_INDEX } from '../stats/stats.indexes.ts';

/**
 * The index the purchases of a customer are read with: the customer, then the date. It is **the same index** the CRM reads the history of the customers with (`STATS_CUSTOMER_SALES_INDEX` of `stats.indexes.ts`: the same key, name and partial
 * condition, so creating it here or there is the same idempotent `createIndex`): partial on the sales whose copy of the customer has an id, which are a few percent of the sales, so it stays small. Every read of this backend by customer is an equality
 * or an `$in` of ids on `customer._id`, which implies the partial condition, so the planner uses it (verified with `explain`: the list, the summary and the search of the point of sale).
 *
 * Until December 2026 this module created another index for the same reads, `customer._id_1_date_-1` (`{ 'customer._id': 1, date: -1 }`, not partial: it held one key for every sale, with or without a customer). It is no longer created;
 * where it exists it is left alone (nothing drops it automatically: it is to be dropped by hand, out of hours, see `doc/Technical-Guide.md`).
 *
 * The legacy has no index on `customer._id`, and creates its own indexes on the sales only at every sale, so this is an index the new backend creates on a collection the legacy owns (an exception to the rule "no index on the legacy
 * collections of the sales", decided by the user at step V1). The index is not unique and holds no data of its own.
 */
export const SALES_CUSTOMER_INDEX = STATS_CUSTOMER_SALES_INDEX;

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/**
 * Creates the index of the purchases of a customer in a group database, once, and reports how it went in the log, never failing: the read that asked for it goes on with its own time limit. An index that exists already with another name
 * (an administrator made it) or is being built is `info`; any other failure is `error` with the group and the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `false` when the creation failed for a reason other than the index being there already or being built (the guard tries again later).
 */
export async function createSalesCustomerIndex(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('sales').createIndex({ ...SALES_CUSTOMER_INDEX.key }, { ...SALES_CUSTOMER_INDEX.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('the index on the customer of the sales exists already or is being built', fields);
      return true;
    }
    logger.error('the index on the customer of the sales could not be created', fields);
    return false;
  }
}

/** Makes sure a group has the index of the purchases of a customer, the first time this process reads them. */
export type SalesIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the index is tried again (a failure is not repeated on every read). */
export const SALES_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the index: once per group and process, a real failure is logged and tried again only after {@link SALES_INDEX_RETRY_MS}. The caller does not wait for it: the promise never rejects, so it can be ignored, and tests wait for it.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createSalesIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): SalesIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createSalesCustomerIndex(db, groupId, logger), SALES_INDEX_RETRY_MS, now);
}
