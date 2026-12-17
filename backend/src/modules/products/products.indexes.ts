import type { Db, Document, IndexDescription, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';

/** One index of the shared `products` collection: its key, its name and the condition a document must meet to be indexed. */
export interface ProductTrackingIndex {
  readonly key: Readonly<Record<string, 1>>;
  readonly name: string;
  readonly partial: Readonly<Record<string, unknown>>;
}

const exists = (field: string): Readonly<Record<string, unknown>> => Object.freeze({ [field]: Object.freeze({ $exists: true }) });

/**
 * The indexes of the `products` collection of a group that tracks lots and serial numbers (step LT4, decision 10 of D-42): **non-unique, partial**, created only for the groups with `stockTracking` (never on the others), so a group of the legacy keeps the indexes it has.
 * Each one exists for a read and is verified with `explain` in the tests:
 * - `lots.expiry` (multikey, only the products that have lots with an expiry): the report of the lots that expire (`GET .../warehouse/lots/expiring`) and the filters on the expiry of the stock by lot;
 * - `serials.number` (multikey, only the products that have serial numbers in stock): the search of a serial number (`GET .../warehouse/serials?number=`);
 * - `tracking` then `_id` (only the products that have a `tracking`): the scan of the products tracked by lot or by serial number in the order of their ids (the stock by lot, the serial numbers in stock) and the check that no product tracks anything when the feature is switched off.
 */
export const PRODUCT_TRACKING_INDEXES: readonly ProductTrackingIndex[] = Object.freeze([
  Object.freeze({ key: Object.freeze({ 'lots.expiry': 1 as const }), name: 'lots.expiry_1_partial', partial: exists('lots.expiry') }),
  Object.freeze({ key: Object.freeze({ 'serials.number': 1 as const }), name: 'serials.number_1_partial', partial: exists('serials.number') }),
  Object.freeze({ key: Object.freeze({ tracking: 1 as const, _id: 1 as const }), name: 'tracking_1__id_1_partial', partial: exists('tracking') }),
]);

/** The `codeName` of the answers that say an index is, or is being, there already (or exists under another specification): not a failure of the creation. */
const IN_PROGRESS = 'IndexBuildAlreadyInProgress';
const CONFLICTS: readonly string[] = ['IndexOptionsConflict', 'IndexKeySpecsConflict'];

const specOf = (index: ProductTrackingIndex): IndexDescription => ({ key: { ...index.key }, name: index.name, partialFilterExpression: { ...index.partial } as Document });

const codeNameOf = (error: unknown): unknown => (error as { readonly codeName?: unknown }).codeName;

const failureFields = (error: unknown, groupId: ObjectId): Record<string, unknown> => {
  const failure = error as { readonly name?: unknown; readonly code?: unknown };
  return { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
};

/** Whether a stored index is this one under another name: the same key and the same condition. */
const sameIndex = (stored: Document, index: ProductTrackingIndex): boolean => JSON.stringify(stored['key']) === JSON.stringify(index.key) && JSON.stringify(stored['partialFilterExpression']) === JSON.stringify(index.partial);

/**
 * Creates the indexes of the products of a group that tracks lots and serial numbers (idempotent) and reports how it went in the log, never failing: the request that asked for them goes on with its own time limit. The first attempt is one `createIndexes` for all of them; when it meets a conflict
 * (an index of the same key or name with another specification) the indexes are created one by one, so that one conflict does not leave the others out: one that exists under another name with the same key and condition is `info`, one that cannot be there is `warn` with its name (never the text of the server's message).
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when all of them are there (made now, before or under another name; a build in progress is `false`: it is checked again later), `false` when any is missing after logging why (the guard tries again later).
 */
export async function createProductTrackingIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const products = db.collection('products');
  /** Creates one index alone; says whether it is there (or being built) and logs a conflict that remains. */
  const createAlone = async (index: ProductTrackingIndex): Promise<boolean> => {
    try {
      await products.createIndexes([specOf(index)]);
      return true;
    } catch (error) {
      const codeName = codeNameOf(error);
      if (codeName === IN_PROGRESS) {
        logger.info('an index of the tracked products is being built', { ...failureFields(error, groupId), index: index.name });
        return false;
      }
      if (typeof codeName === 'string' && CONFLICTS.includes(codeName)) {
        let stored: Document[];
        try {
          stored = await products.indexes();
        } catch (readError) {
          logger.error('the indexes of the tracked products could not be read after a conflict', { ...failureFields(readError, groupId), index: index.name });
          return false;
        }
        if (stored.some((candidate) => sameIndex(candidate, index))) {
          logger.info('an index of the tracked products exists already under another name', { ...failureFields(error, groupId), index: index.name });
          return true;
        }
        logger.warn('an index of the tracked products conflicts with one that exists with another specification', { ...failureFields(error, groupId), index: index.name });
        return false;
      }
      logger.error('an index of the tracked products could not be created', { ...failureFields(error, groupId), index: index.name });
      return false;
    }
  };
  try {
    await products.createIndexes(PRODUCT_TRACKING_INDEXES.map(specOf));
    return true;
  } catch (error) {
    const codeName = codeNameOf(error);
    if (codeName === IN_PROGRESS) {
      logger.info('the indexes of the tracked products are being built', failureFields(error, groupId));
      return false;
    }
    if (typeof codeName !== 'string' || !CONFLICTS.includes(codeName)) {
      logger.error('the indexes of the tracked products could not be created', failureFields(error, groupId));
      return false;
    }
  }
  let all = true;
  for (const index of PRODUCT_TRACKING_INDEXES) {
    all = (await createAlone(index)) && all;
  }
  return all;
}

/** Makes sure a group that tracks lots and serial numbers has the indexes of its products, the first time this process needs them. */
export type ProductTrackingIndexGuard = GroupIndexGuard;

/**
 * Builds the guard of the indexes of the tracked products: once per group and process, never awaited by a request (`void guard.ensure(...)`), tried again after {@link GROUP_INDEX_RETRY_MS} when it failed. It is called when the feature `stockTracking` of a group is switched on and before the reports of lots and serial numbers.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createProductTrackingIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): ProductTrackingIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createProductTrackingIndexes(db, groupId, logger), GROUP_INDEX_RETRY_MS, now, logger);
}
