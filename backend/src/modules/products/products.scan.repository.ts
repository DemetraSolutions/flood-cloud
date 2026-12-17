import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { withScope } from '../../shared/security/scope/scope-filters.ts';
import type { CatalogCaller } from '../product-catalog/caller.ts';
import { categoriesVisibleTo } from '../product-categories/categories.availability.ts';

/** Most products a scan reads: two are enough to tell that a code is ambiguous. */
export const MAX_SCAN_MATCHES = 2;

/** The products of the group a scanned barcode may belong to, as a caller reaches them. */
export interface ProductScanRepository {
  /**
   * The products, not in the trash and reached by the caller, that have a barcode row with one of the values, at most {@link MAX_SCAN_MATCHES} in the order of their ids. Only what the scan needs is read: the code, the name, the tracking, the barcode rows, the lots and, when a
   * serial number is asked for, the serial row of that number alone.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param values The barcode values to look for (at least one).
   * @param serial The serial number whose row is read too, `null` for none.
   */
  findByBarcodes(principal: CatalogCaller, access: GroupAccess, values: readonly string[], serial: string | null): Promise<Document[]>;
}

/**
 * Builds the repository of the scan over the `products` of the group database, opened from the verified access (a product of another group is never reachable).
 *
 * @param databases Database accessor.
 */
export function createProductScanRepository(databases: Databases): ProductScanRepository {
  return {
    findByBarcodes: (principal, access, values, serial) =>
      bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find(withScope(categoriesVisibleTo(principal), { trash: { $ne: true }, 'barcode.value': { $in: [...values] } }), {
            projection: { code: 1, name: 1, tracking: 1, barcode: 1, lots: 1, ...(serial === null ? {} : { serials: { $elemMatch: { number: serial } } }) },
            sort: { _id: 1 },
            limit: MAX_SCAN_MATCHES,
            maxTimeMS: LIST_MAX_TIME_MS,
          })
          .toArray(),
      ),
  };
}
