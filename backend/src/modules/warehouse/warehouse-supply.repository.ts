import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { productConditions, quantityCondition } from './warehouse-reports.expressions.ts';
import { preferredSupplierCondition, reorderListConfig, reorderProjection } from './warehouse-supply.reorder.ts';

/** Longest time, in milliseconds, a read of the proposals may take: the condition on the stock is evaluated for each product of the group. */
export const REORDER_MAX_TIME_MS = 15_000;

/** What a page of the proposals is read by. */
export interface ReorderRequest {
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  /** Only the products whose preferred supplier is this one. */
  readonly supplierId?: ObjectId | undefined;
  /** Only the products of this category. */
  readonly categoryId?: ObjectId | undefined;
  /** The language the names are shown and ordered in. */
  readonly language: string;
}

/** The reads of the supply side of the warehouse. They only read: the group database is the one of the verified access. */
export interface WarehouseSupplyRepository {
  /**
   * One page of the products kept in the warehouse (not in the trash) whose stock in the storage is below their minimum, ordered by the supplier they are ordered from (the products with none last), then by name in the language and by id; one more than the limit is read to
   * know whether another page follows.
   *
   * @param principal The authenticated caller (the perimeter of the point of sale and of the storage was judged by the service).
   * @param access The verified group access.
   * @param request The storage and the filters.
   * @param params The page (limit, cursor and the sort `supplier`).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  reorderPage(principal: ScopeHolder, access: GroupAccess, request: ReorderRequest, params: ListParams): Promise<Document[]>;
  /**
   * The names of some supplier contacts, by hexadecimal id (a contact that is not there or has no name in clear is not in the map).
   *
   * @param ids The ids, as many as a page of proposals.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  supplierNames(principal: ScopeHolder, access: GroupAccess, ids: readonly string[]): Promise<Map<string, string>>;
  /**
   * The suppliers of some products, as stored (`_id` and `suppliers`), not in the trash: what the order of a reorder takes the prices from.
   *
   * @param ids The products of the lines of the order (at most the lines of a document).
   */
  productSuppliers(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
}

/**
 * Builds the repository of the supply side of the warehouse.
 *
 * @param databases Database accessor.
 */
export function createWarehouseSupplyRepository(databases: Databases): WarehouseSupplyRepository {
  return {
    reorderPage: (principal, access, request, params) => {
      const conditions: Filter<Document>[] = [
        ...productConditions({ categoryId: request.categoryId }, request.language),
        quantityCondition('belowMin', request.placeId, request.storageId)!,
        ...(request.supplierId === undefined ? [] : [preferredSupplierCondition(request.supplierId)]),
      ];
      return bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .aggregate(listPipeline({ $and: conditions }, params, reorderListConfig(request.language), reorderProjection(request.placeId, request.storageId, request.language)), { maxTimeMS: REORDER_MAX_TIME_MS })
          .toArray(),
      );
    },

    supplierNames: async (principal, access, ids) => {
      const wanted = ids.map((id) => ObjectId.createFromHexString(id));
      if (wanted.length === 0) {
        return new Map();
      }
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('contacts')
          .find({ _id: { $in: wanted } }, { projection: { companyName: 1, name: 1, surname: 1 }, limit: wanted.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return new Map(found.flatMap((contact) => {
        const name = displayNameOf(clearText(contact['companyName']), clearText(contact['name']), clearText(contact['surname']));
        return name === null ? [] : [[(contact['_id'] as ObjectId).toHexString(), name] as [string, string]];
      }));
    },

    productSuppliers: (principal, access, ids) =>
      bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { suppliers: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      ),
  };
}
