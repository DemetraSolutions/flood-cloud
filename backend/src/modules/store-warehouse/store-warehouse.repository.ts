import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/** What a page of the stock of a point of sale is read by. */
export interface StockRequest {
  readonly placeId: ObjectId;
  /** Only the products that have an entry in this storage (already judged a storage of the point of sale). */
  readonly storageId?: ObjectId | undefined;
  /** Only this product. */
  readonly productId?: ObjectId | undefined;
  /** The products after this one (by id). */
  readonly after?: ObjectId | undefined;
  /** How many products at most. */
  readonly limit: number;
}

/** The reads of the stock for the server of a point of sale. */
export interface StoreWarehouseRepository {
  /**
   * The products kept in the warehouse (not in the trash) that have a stock entry in the point of sale, in the order of their id, each with the stock of **that point of sale only** (`quantity.__<placeId>`: the entries of the other points of sale are never read). One read, limited in
   * size and in time.
   *
   * @param principal The store caller (the perimeter was verified by the route).
   * @param access The verified group access.
   * @param request The point of sale, the filters and the size of the page.
   * @returns At most `request.limit` products, `_id` and the `quantity` of the point of sale.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  stockPage(principal: ScopeHolder, access: GroupAccess, request: StockRequest): Promise<Document[]>;
}

/** The key of a place or of a storage in the stock of a product: `__<id>`. */
export const stockKey = (id: ObjectId): string => `__${id.toHexString()}`;

/**
 * Builds the repository of the stock for the server of a point of sale over the group database opened from the verified access. It only reads, and only the stock of the point of sale it is asked for.
 *
 * @param databases Database accessor.
 */
export function createStoreWarehouseRepository(databases: Databases): StoreWarehouseRepository {
  return {
    stockPage: (principal, access, request) => {
      const place = `quantity.${stockKey(request.placeId)}`;
      const conditions: Filter<Document>[] = [
        { trash: { $ne: true }, 'availability.warehouse': true, [place]: { $exists: true } },
        ...(request.storageId === undefined ? [] : [{ [`${place}.${stockKey(request.storageId)}`]: { $exists: true } }]),
        ...(request.productId === undefined ? [] : [{ _id: request.productId }]),
        ...(request.after === undefined ? [] : [{ _id: { $gt: request.after } }]),
      ];
      return bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ $and: conditions }, { projection: { [place]: 1 }, sort: { _id: 1 }, limit: request.limit, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
    },
  };
}
