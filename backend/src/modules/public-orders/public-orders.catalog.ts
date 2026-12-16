import type { Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readCompanyCurrency, readOrderingPlace } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { placesScopeFilter } from '../../shared/security/scope/scope-filters.ts';

/** What the checks of an order read of a product: the state and the validity, where it is sold, what makes it a modifier, what it may carry, its prices, and whether it is composable. */
export const ORDER_PRODUCT_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  status: 1,
  trash: 1,
  startDate: 1,
  endDate: 1,
  placesAvailability: 1,
  categories: 1,
  'integrations.floodOrders': 1,
  'variant.status': 1,
  'variant.type': 1,
  'variant.pricePercentagePlus': 1,
  variantsRequired: 1,
  variants: 1,
  variantsCategories: 1,
  variantsExcluded: 1,
  'selectableBundleProducts.categoryId': 1,
  'selectableVariantsBundleProducts.categoryId': 1,
  prices: 1,
});

/** What the checks of an order read of a category: the modifiers and the categories of modifiers it gives to its products. */
export const ORDER_CATEGORY_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ variants: 1, variantsCategories: 1 });

/** The reads the creation of an order and the description of the ordering of a place need, every one bounded and with a closed projection. */
export interface OrderingCatalogRepository {
  /** The place with the id inside the perimeter of the caller and not in the trash, with the projection of `readOrderingPlace`; `null` for one that does not exist or is outside the perimeter (the same answer). */
  place(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<Document | null>;
  /** The currency code of a company, `null` when it has none that is a text. */
  currency(caller: ScopeHolder, access: GroupAccess, companyId: ObjectId): Promise<string | null>;
  /** The products with some ids in ONE query, with {@link ORDER_PRODUCT_PROJECTION}: the ones that exist, in any order, at most one per id. */
  products(caller: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /** The categories with some ids in ONE query, with {@link ORDER_CATEGORY_PROJECTION}. */
  categories(caller: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
}

/**
 * Builds the reads of the ordering over the group database of the verified access.
 *
 * @param databases Database accessor.
 */
export function createOrderingCatalogRepository(databases: Databases): OrderingCatalogRepository {
  const db = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases);
  const options = { maxTimeMS: LIST_MAX_TIME_MS };
  return {
    place: (caller, access, placeId) => readOrderingPlace(caller, access, databases, placeId, placesScopeFilter(caller.scope)),

    currency: (caller, access, companyId) => readCompanyCurrency(caller, access, databases, companyId),

    products: (caller, access, ids) =>
      bounded(() => db(caller, access).collection('products').find({ _id: { $in: [...ids] } }, { projection: { ...ORDER_PRODUCT_PROJECTION }, limit: ids.length, ...options }).toArray()),

    categories: (caller, access, ids) =>
      bounded(() => db(caller, access).collection('products_categories').find({ _id: { $in: [...ids] } }, { projection: { ...ORDER_CATEGORY_PROJECTION }, limit: ids.length, ...options }).toArray()),
  };
}
