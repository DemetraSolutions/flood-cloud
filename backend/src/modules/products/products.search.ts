import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { localizedName } from '../../db/localized-name.ts';
import { containsExpression, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { withScope } from '../../shared/security/scope/scope-filters.ts';
import { categoriesVisibleTo } from '../product-categories/categories.availability.ts';
import { familyFilter } from './products.family.ts';
import type { ProductFamily } from './products.mapper.ts';

/** The read of the global search over the products of a group. */
export interface ProductsSearchRepository {
  /**
   * The compact read of the global search over the products of a verified group: the ones not in the trash, of the given families, in the categories the caller reaches (the same visibility as the list), whose code or barcode is exactly the
   * text, and the ones whose name in the language of the caller contains it (at most six of each; the code, the type, the variant flag and the computed name only), within the time limit of the search.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param text The searched text, trimmed.
   * @param language The language the names are shown in.
   * @param families The families to search (a non-empty list).
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(principal: AuthPrincipal, access: GroupAccess, text: string, language: string, families: readonly ProductFamily[]): Promise<SearchRead>;
}

/**
 * Builds the search repository of the products, over the group database opened from the verified access (so a product of another group is never reachable).
 *
 * @param databases Database accessor.
 */
export function createProductsSearchRepository(databases: Databases): ProductsSearchRepository {
  return {
    search: (principal, access, text, language, families) => {
      const collection = groupDatabaseFor(principal, access, databases).collection('products');
      const title: Document = { $ifNull: [localizedName(language), ''] };
      const plan = searchPlan(text, {
        visible: withScope(categoriesVisibleTo(principal), { $and: [{ trash: { $ne: true } }, { $or: families.map((family) => familyFilter(family)) }] }),
        exact: { $or: [{ code: text }, { 'barcode.value': text }] },
        name: containsExpression(title, text),
        title,
        prefixes: [title],
        projection: { code: 1, type: 1, 'variant.status': 1, __title: title },
      });
      return runSearchPlan(plan, (pipeline) => collection.aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
