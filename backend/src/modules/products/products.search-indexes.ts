import type { Db, Document, IndexDescription, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { ProductScanRepository } from './products.scan.repository.ts';
import type { ProductsSearchRepository } from './products.search.ts';
import type { ProductsService } from './products.service.ts';

/** One plain index of the shared `products` collection: its key and its name. */
export interface ProductSearchIndex {
  readonly key: Readonly<Record<string, 1>>;
  readonly name: string;
}

/**
 * The indexes of the `products` collection of **every** group that serve the lookups by exact code and barcode (step LT6, approved by the user on 2026-12-17): the scan of a code, the exact branch of the global search, the exact branch of the list with `q`, the check that a code or a barcode
 * is not used by another product and the check that a plain barcode is not the one of a lot. **Plain** (non-unique, non-partial) and with exactly the keys and the names the legacy backoffice creates (`barcode.value_1`, `code_1`; today in 29 groups of 150), so that creating them over one the legacy built
 * is a no-op and never a conflict. Created on every group (never tied to `stockTracking`), at run time by {@link createProductSearchIndexGuard}, never at startup and never by a request that waits for them. The name searches (`$regexMatch`, `$expr`) are not served by them and stay as they are.
 */
export const PRODUCT_SEARCH_INDEXES: readonly ProductSearchIndex[] = Object.freeze([
  Object.freeze({ key: Object.freeze({ 'barcode.value': 1 as const }), name: 'barcode.value_1' }),
  Object.freeze({ key: Object.freeze({ code: 1 as const }), name: 'code_1' }),
]);

/** The `codeName` of the answers that say an index is, or is being, there already (or exists under another specification): not a failure of the creation. */
const IN_PROGRESS = 'IndexBuildAlreadyInProgress';
const CONFLICTS: readonly string[] = ['IndexOptionsConflict', 'IndexKeySpecsConflict'];

const specOf = (index: ProductSearchIndex): IndexDescription => ({ key: { ...index.key }, name: index.name });
const codeNameOf = (error: unknown): unknown => (error as { readonly codeName?: unknown }).codeName;
const failureFields = (error: unknown, groupId: ObjectId): Record<string, unknown> => {
  const failure = error as { readonly name?: unknown; readonly code?: unknown };
  return { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
};

/**
 * Creates the search indexes of the products of a group (idempotent) and reports how it went in the log, never failing: the request that asked for them goes on without them. One `createIndexes` for both; on a conflict (an index of the same key or name with another specification, for
 * instance a unique or partial one) they are created one by one, so one conflict does not leave the other out. An index with the same key under another name is `info`; one that cannot be there is `warn` with its name (never the text of the server's message).
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when both are there (made now, before or under another name; a build in progress is `false`: it is checked again later), `false` when any is missing after logging why (the guard tries again later).
 */
export async function createProductSearchIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const products = db.collection('products');
  const createAlone = async (index: ProductSearchIndex): Promise<boolean> => {
    try {
      await products.createIndexes([specOf(index)]);
      return true;
    } catch (error) {
      const codeName = codeNameOf(error);
      if (codeName === IN_PROGRESS) {
        logger.info('a search index of the products is being built', { ...failureFields(error, groupId), index: index.name });
        return false;
      }
      if (typeof codeName === 'string' && CONFLICTS.includes(codeName)) {
        let present: Document[];
        try {
          present = await products.indexes();
        } catch (readError) {
          logger.error('the indexes of the products could not be read after a conflict', { ...failureFields(readError, groupId), index: index.name });
          return false;
        }
        if (present.some((stored) => JSON.stringify(stored['key']) === JSON.stringify(index.key) && stored['unique'] !== true && stored['partialFilterExpression'] === undefined)) {
          logger.info('a search index of the products exists already under another name', { ...failureFields(error, groupId), index: index.name });
          return true;
        }
        logger.warn('a search index of the products conflicts with one that exists with another specification', { ...failureFields(error, groupId), index: index.name });
        return false;
      }
      logger.error('a search index of the products could not be created', { ...failureFields(error, groupId), index: index.name });
      return false;
    }
  };
  try {
    await products.createIndexes(PRODUCT_SEARCH_INDEXES.map(specOf));
    return true;
  } catch (error) {
    const codeName = codeNameOf(error);
    if (codeName === IN_PROGRESS) {
      logger.info('the search indexes of the products are being built', failureFields(error, groupId));
      return false;
    }
    if (typeof codeName !== 'string' || !CONFLICTS.includes(codeName)) {
      logger.error('the search indexes of the products could not be created', failureFields(error, groupId));
      return false;
    }
  }
  let all = true;
  for (const index of PRODUCT_SEARCH_INDEXES) {
    all = (await createAlone(index)) && all;
  }
  return all;
}

/** Makes sure a group has the search indexes of its products, the first time this process needs them. */
export type ProductSearchIndexGuard = GroupIndexGuard;

/**
 * Builds the guard of the search indexes of the products: once per group and process, never awaited by a request (`void guard.ensure(...)`), tried again after {@link GROUP_INDEX_RETRY_MS} when it failed.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createProductSearchIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): ProductSearchIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createProductSearchIndexes(db, groupId, logger), GROUP_INDEX_RETRY_MS, now, logger);
}

/**
 * The service of the products with the guard started (not awaited) by the operations that look a code or a barcode up: the list with a search text, the creation and the modification. Every other operation is the one of the service.
 *
 * @param service The service of the products.
 * @param guard The guard of the search indexes.
 */
export function withProductSearchIndexes<S extends Pick<ProductsService, 'list' | 'create' | 'update'>>(service: S, guard: ProductSearchIndexGuard): S {
  return {
    ...service,
    list: (principal, access, query) => {
      if (query.q !== undefined) {
        void guard.ensure(principal, access);
      }
      return service.list(principal, access, query);
    },
    create: (principal, access, body, client) => {
      void guard.ensure(principal, access);
      return service.create(principal, access, body, client);
    },
    update: (principal, access, id, expected, body, client) => {
      void guard.ensure(principal, access);
      return service.update(principal, access, id, expected, body, client);
    },
  };
}

/**
 * The scan repository with the guard started (not awaited) before every read: it serves the scan of the backoffice and the one of the store.
 *
 * @param repository The repository of the scan.
 * @param guard The guard of the search indexes.
 */
export function withScanSearchIndexes(repository: ProductScanRepository, guard: ProductSearchIndexGuard): ProductScanRepository {
  return {
    findByBarcodes: (principal, access, values, serial) => {
      void guard.ensure(principal, access);
      return repository.findByBarcodes(principal, access, values, serial);
    },
  };
}

/**
 * The repository of the global search of the products with the guard started (not awaited) before every read.
 *
 * @param repository The repository of the global search.
 * @param guard The guard of the search indexes.
 */
export function withGlobalSearchIndexes(repository: ProductsSearchRepository, guard: ProductSearchIndexGuard): ProductsSearchRepository {
  return {
    search: (principal, access, text, language, families) => {
      void guard.ensure(principal, access);
      return repository.search(principal, access, text, language, families);
    },
  };
}
