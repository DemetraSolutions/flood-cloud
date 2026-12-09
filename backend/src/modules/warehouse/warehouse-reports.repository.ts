import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror, readPlaceCashStorages } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';
import { movedPipeline, productConditions, productsListConfig, quantityCondition, stockProjection, summaryStage } from './warehouse-reports.expressions.ts';
import type { VALUATION_FIELDS } from './warehouse-reports.expressions.ts';
import type { StockFilters } from './warehouse-reports.schemas.ts';

/** Longest time, in milliseconds, a report may read: the aggregations over a storage are heavier than a list. */
export const REPORT_MAX_TIME_MS = 15_000;

/** The fields of a movement the printed movements read: the header, the author and the lines with the product reduced to what a printout shows (never the whole copy the legacy keeps). */
const PRINT_PROJECTION: Document = Object.freeze({
  type: 1,
  date: 1,
  rule: 1,
  companyId: 1,
  placeId: 1,
  storageId: 1,
  supplierId: 1,
  documentType: 1,
  documentNumber: 1,
  documentDate: 1,
  note: 1,
  saleId: 1,
  documentId: 1,
  'origin.kind': 1,
  userId: 1,
  storeKeyId: 1,
  insertDate: 1,
  updateDate: 1,
  'floodCloud.customerId': 1,
  'floodCloud.canceled': 1,
  'floodCloud.cancels': 1,
  'floodCloud.operation': 1,
  'records.product._id': 1,
  'records.product.code': 1,
  'records.product.name': 1,
  'records.product.type': 1,
  'records.product.measureLoad': 1,
  'records.barcode': 1,
  'records.listId': 1,
  'records.code': 1,
  'records.name': 1,
  'records.quantity': 1,
  'records.price': 1,
  'records.tax': 1,
  'records.discount1': 1,
  'records.discount2': 1,
  'records.discount3': 1,
  'records.discountedPrice': 1,
  'records.value': 1,
  'records.qtLoad': 1,
});

/** What the products of a report are chosen and read by. */
export interface ProductsRequest {
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  /** The filters of the request: the category, the text and, for the current stock, the stock the products must have. */
  readonly filters: { readonly categoryId?: ObjectId | undefined; readonly q?: string | undefined; readonly quantity?: StockFilters['quantity'] | undefined };
  /** The language the names are shown, searched and ordered in. */
  readonly language: string;
}

/** What the stock of a storage is computed from for a date. */
export interface MovedRequest {
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  /** The movements up to this instant (included) count. */
  readonly date: Date;
  /** The products wanted, hexadecimal ids. */
  readonly productIds: readonly string[];
}

/** What the movements of a storage have done to a product up to a date: the stock, and the quantity and the cost of the loads with a supplier. */
export interface MovedProduct {
  /** The sum of the signed values of the records, in the unit of load. */
  readonly quantity: number;
  /** The quantity of the loads with a supplier, in the unit of load. */
  readonly costQuantity: number;
  /** What those loads cost. */
  readonly cost: number;
}

/** The totals of the stock of the products a filter selects, as the database added them up. */
export interface StockTotals {
  readonly products: number;
  readonly anomalies: number;
  readonly quantityLoad: number;
  readonly quantitySale: number;
  readonly value: number;
  readonly belowMin: number;
  readonly negative: number;
}

/** The reads of the reports of the warehouse: the stock of the products, the stock at a date and the movements with their lines. Every read is scoped to the group of the verified access, limited in time and in size. */
export interface WarehouseReportsRepository {
  /**
   * One page of the products kept in the warehouse (not in the trash) that match the filters, ordered by name in the language and then by id, each with its stock in the storage, its costs and its units.
   *
   * @param request The storage, the filters and the language.
   * @param params The page: limit, cursor and the sort `name`; one more than the limit is read to know whether another page follows.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  productsPage(principal: AuthPrincipal, access: GroupAccess, request: ProductsRequest, params: ListParams): Promise<Document[]>;
  /**
   * Adds up the stock of the products that match the filters, in one aggregation with a time limit.
   *
   * @param valuation The cost the stock is valued at.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  totals(principal: AuthPrincipal, access: GroupAccess, request: ProductsRequest, valuation: keyof typeof VALUATION_FIELDS): Promise<StockTotals>;
  /**
   * How many products match the filters, counted up to `cap + 1` (an export is refused above its limit without counting the rest).
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  countProducts(principal: AuthPrincipal, access: GroupAccess, request: ProductsRequest, cap: number): Promise<number>;
  /**
   * What the movements of a storage did to some products up to a date, in one aggregation (at most a page of products, so the work is the one of their movements, never of the whole storage). A product with no movement is not in the answer.
   *
   * @param perimeter The perimeter of the caller on the movements (the storage was verified against it already).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  moved(principal: AuthPrincipal, access: GroupAccess, request: MovedRequest, perimeter: Filter<Document>): Promise<Map<string, MovedProduct>>;
  /**
   * One page of movements with their lines, newest first (`date`, then `_id`, descending).
   *
   * @param filter The whole condition (the perimeter, the period, the filters and the cursor).
   * @param limit How many movements (one more than the page, to know whether another follows).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  movements(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * How many movements match, counted up to `cap + 1`.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  countMovements(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, cap: number): Promise<number>;
  /** The names of some points of sale of the group, by hexadecimal id (a point of sale that is not there has none). */
  placeNames(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The names of the storages of a point of sale, read from its copy in the group.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param placeId The point of sale.
   * @returns The names by hexadecimal id of the storage; a storage with no name, or a point of sale that is not found, is not in the map.
   */
  storageNames(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId): Promise<Map<string, string>>;
}

/** The whole condition on the products of a request. */
function matchOf(request: ProductsRequest): Filter<Document> {
  const kind = request.filters.quantity ?? 'all';
  const stock = quantityCondition(kind, request.placeId, request.storageId);
  return { $and: [...productConditions(request.filters, request.language), ...(stock === null ? [] : [stock])] };
}

/** The products as `ObjectId` and as text: the legacy wrote either form in the records of a movement. */
const idsOf = (productIds: readonly string[]): Array<ObjectId | string> => productIds.flatMap((id) => [ObjectId.createFromHexString(id), id]);

/**
 * The condition that selects the movements the stock at a date is made of: the perimeter of the caller, the point of sale and the storage, the movements up to the date (included) and only those that have a record of the products wanted. It is served by the indexes of the list of the
 * movements (`storageId`, then the date, or the product, then the date), so it never reads the whole collection.
 *
 * @param request The storage, the date and the products.
 * @param perimeter The perimeter of the caller on the movements.
 */
export function movedMatch(request: MovedRequest, perimeter: Filter<Document>): Filter<Document> {
  return { $and: [perimeter, { placeId: either(request.placeId), storageId: either(request.storageId) }, { date: { $type: 'date', $lte: request.date } }, { 'records.product._id': { $in: idsOf(request.productIds) } }] };
}

/** A number the aggregation added, `0` when it did not (an empty group, an unexpected type). */
const numberOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);

/** Most groups one aggregation of the stock at a date may return: one for each product of a page (at most the largest page), with room to spare. */
export const MOVED_MAX_GROUPS = 1000;

/**
 * Builds the repository of the reports of the warehouse over the group database opened from the verified access (so a product or a movement of another group is never reachable). It only reads.
 *
 * @param databases Database accessor.
 */
export function createWarehouseReportsRepository(databases: Databases): WarehouseReportsRepository {
  const products = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('products');
  const movements = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('warehouse');
  return {
    productsPage: (principal, access, request, params) =>
      bounded(() =>
        products(principal, access)
          .aggregate(listPipeline(matchOf(request), params, productsListConfig(request.language), stockProjection(request.placeId, request.storageId, request.language)), { maxTimeMS: REPORT_MAX_TIME_MS })
          .toArray(),
      ),

    totals: async (principal, access, request, valuation) => {
      const [found] = await bounded(() => products(principal, access).aggregate([{ $match: matchOf(request) }, summaryStage(request.placeId, request.storageId, valuation)], { maxTimeMS: REPORT_MAX_TIME_MS }).toArray());
      return {
        products: numberOf(found?.['products']),
        anomalies: numberOf(found?.['anomalies']),
        quantityLoad: numberOf(found?.['quantityLoad']),
        quantitySale: numberOf(found?.['quantitySale']),
        value: numberOf(found?.['value']),
        belowMin: numberOf(found?.['belowMin']),
        negative: numberOf(found?.['negative']),
      };
    },

    countProducts: async (principal, access, request, cap) => {
      const [found] = await bounded(() => products(principal, access).aggregate([{ $match: matchOf(request) }, { $limit: cap + 1 }, { $count: 'count' }], { maxTimeMS: REPORT_MAX_TIME_MS }).toArray());
      return numberOf(found?.['count']);
    },

    moved: async (principal, access, request, perimeter) => {
      const ids = idsOf(request.productIds);
      const rows = await bounded(() => movements(principal, access).aggregate([{ $match: movedMatch(request, perimeter) }, ...movedPipeline(ids, MOVED_MAX_GROUPS)], { maxTimeMS: REPORT_MAX_TIME_MS, allowDiskUse: true }).toArray());
      const found = new Map<string, MovedProduct>();
      // The group is the id as text, so a product written as an `ObjectId` in one record and as text in another is still one group.
      for (const row of rows) {
        found.set(row['_id'] as string, { quantity: numberOf(row['quantity']), costQuantity: numberOf(row['costQuantity']), cost: numberOf(row['cost']) });
      }
      return found;
    },

    movements: (principal, access, filter, limit) =>
      bounded(() => movements(principal, access).find(filter, { projection: { ...PRINT_PROJECTION }, sort: { date: -1, _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    countMovements: (principal, access, filter, cap) => bounded(() => movements(principal, access).countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS })),

    placeNames: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await bounded(() => groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }));
      return new Map(found.flatMap((place) => (typeof place['name'] === 'string' && place['name'] !== '' ? [[(place['_id'] as ObjectId).toHexString(), place['name']] as [string, string]] : [])));
    },

    storageNames: async (principal, access, placeId) => {
      const place = await bounded(() => readPlaceCashStorages(principal, access, databases, placeId));
      const storages = Array.isArray(place?.['storages']) ? (place['storages'] as Document[]) : [];
      // The id of a storage is an `ObjectId` or its hexadecimal text, as everywhere else.
      return new Map(storages.flatMap((storage) => (typeof storage['name'] === 'string' && storage['name'] !== '' ? [[String(storage['id']), storage['name']] as [string, string]] : [])));
    },
  };
}
