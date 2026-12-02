import type { Collection, Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';

/**
 * The index every statistics query reads the sales with: the point of sale, then the date. The `$match` of the statistics service is always an `$or` of `{ placeId, date: [start, end) }`. The legacy has no such index on any group, so this is one more the
 * new backend creates on a collection the legacy owns (decision 16 of `doc/Tasks.md` 9-duodecies, the same exception as the index of the purchases of a customer). It is not unique and holds no data of its own.
 */
export const STATS_SALES_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, date: 1 as const }), options: Object.freeze({ name: 'placeId_1_date_1' }) });

/**
 * The index the CRM reads the whole history of the sales **with a customer** with (step ST13b): the id of the customer copied in the sale, then the date. It is partial: only the sales whose copy has an id (about 2 to 3 percent of them) are in it, so it stays small
 * and the full-history read of the biggest groups (millions of sales) does not scan the collection. The partial filter is the constant predicate `{ 'customer._id': { $exists: true } }`, and a query uses the index only when its own `$match` contains that same predicate (the
 * statistics service writes it, then filters the type of the id). Not unique, same exception as {@link STATS_SALES_INDEX}.
 */
export const STATS_CUSTOMER_SALES_INDEX = Object.freeze({
  key: Object.freeze({ 'customer._id': 1 as const, date: 1 as const }),
  options: Object.freeze({ name: 'customer._id_1_date_1', partialFilterExpression: Object.freeze({ 'customer._id': Object.freeze({ $exists: true }) }) }),
});

/** The index of the electronic documents (credit notes, deferred invoices) the statistics read: the type, the point of sale and the date. Not unique, same exception as {@link STATS_SALES_INDEX}. */
export const STATS_DOCUMENTS_INDEX = Object.freeze({ key: Object.freeze({ type: 1 as const, placeId: 1 as const, date: 1 as const }), options: Object.freeze({ name: 'type_1_placeId_1_date_1' }) });

/** The index of the winnings of the games (`pos_gameswin`, tobacco games and monopoly) the statistics read: the point of sale, then the date. Not unique, same exception as {@link STATS_SALES_INDEX}. */
export const STATS_GAMESWIN_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, date: 1 as const }), options: Object.freeze({ name: 'placeId_1_date_1' }) });

/** The index of the logs of the rooms (`logs_rooms`: deleted products and tables, price and quantity changes) the advanced report reads: the point of sale, then the date. The legacy has only `{ date: -1 }`. Not unique, same exception as {@link STATS_SALES_INDEX}. */
export const STATS_LOGS_ROOMS_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, date: 1 as const }), options: Object.freeze({ name: 'placeId_1_date_1' }) });

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** Creates one index: `true` when it is there (made now, before, with another name, or being built), `false` after logging the failure (the name and code of the error, never the text of the server's message). */
async function createOne(collection: Collection<Document>, spec: typeof STATS_SALES_INDEX | typeof STATS_CUSTOMER_SALES_INDEX | typeof STATS_DOCUMENTS_INDEX | typeof STATS_GAMESWIN_INDEX | typeof STATS_LOGS_ROOMS_INDEX, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await collection.createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), index: spec.options.name, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('an index of the statistics exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the statistics could not be created', fields);
    return false;
  }
}

/**
 * Creates the indexes of the statistics (`sales { placeId, date }`, the partial `sales { customer._id, date }` of the CRM, `documents { type, placeId, date }`, `pos_gameswin { placeId, date }` and `logs_rooms { placeId, date }`) in a group database, and reports how it went in the log, never failing: the request that asked for them goes on with its own time limit.
 * All are always tried, whatever happens to the previous ones.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when all are there, `false` when a creation failed for a reason other than the index being there already or being built (the guard tries again later).
 */
export async function createStatsIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const sales = await createOne(db.collection('sales'), STATS_SALES_INDEX, groupId, logger);
  const customerSales = await createOne(db.collection('sales'), STATS_CUSTOMER_SALES_INDEX, groupId, logger);
  const documents = await createOne(db.collection('documents'), STATS_DOCUMENTS_INDEX, groupId, logger);
  const gamesWin = await createOne(db.collection('pos_gameswin'), STATS_GAMESWIN_INDEX, groupId, logger);
  const logsRooms = await createOne(db.collection('logs_rooms'), STATS_LOGS_ROOMS_INDEX, groupId, logger);
  return sales && customerSales && documents && gamesWin && logsRooms;
}

/** Makes sure a group has the indexes of the statistics, the first time this process serves a statistics request for it. */
export type StatsIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again. */
export const STATS_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes of the statistics: once per group and process, never waited for by the request, a failure tried again after {@link STATS_INDEX_RETRY_MS}.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createStatsIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): StatsIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createStatsIndexes(db, groupId, logger), STATS_INDEX_RETRY_MS, now);
}
