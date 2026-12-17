import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { productConditions, titleExpression } from './warehouse-reports.expressions.ts';
import { REPORT_MAX_TIME_MS } from './warehouse-reports.repository.ts';

/** The products a report of lots or of serial numbers reads, in order of id, a block at a time. */
export interface TrackedProductsRequest {
  /** The tracking the products have: `lot` and `lotExpiry`, or `serial`. */
  readonly trackings: readonly ('lot' | 'lotExpiry' | 'serial')[];
  /** What the report reads of each product: `lots` (the lots and the stock, never the serial numbers) or `serials` (the serial numbers, never the lots or the stock). */
  readonly fields: 'lots' | 'serials';
  /** Only the products with stock in this point of sale; with `fields: 'lots'` only the stock of the point of sale (and of the storage, with `storageId`) is read. */
  readonly placeId?: ObjectId | undefined;
  readonly storageId?: ObjectId | undefined;
  readonly categoryId?: ObjectId | undefined;
  readonly productId?: ObjectId | undefined;
  /** Only the products with a lot that expires on or before this date (served by the index on `lots.expiry`); the lots read are only those. */
  readonly expiryUpTo?: Date | undefined;
  /** Only the products that have this serial number (served by the index on `serials.number`). */
  readonly serial?: string | undefined;
  /** The products from this id on (included); `null` for the first. */
  readonly from: ObjectId | null;
  readonly limit: number;
  /** The language the names are shown in. */
  readonly language: string;
}

/** The reads of the reports by lot and by serial number. Every read is scoped to the group of the verified access, limited in time and in size. */
export interface LotReportsRepository {
  /**
   * A block of tracked products (not in the trash, kept in the warehouse), in order of id, each with what the report needs and no more: its code, its name in the language and its tracking, then the lots with the stock (of the point of sale asked for) or the serial numbers.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  products(principal: AuthPrincipal, access: GroupAccess, request: TrackedProductsRequest): Promise<Document[]>;
  /**
   * The movements that carry a lot or a serial number, newest first, with the records the traceability shows.
   *
   * @param filter The whole condition (the perimeter, the lot or the serial number, the cursor).
   * @param limit How many movements (one more than the page, to know whether another follows).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  movements(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * The lots of a product tracked by lot (the lots alone, to find one by its code), `undefined` when the product is not there or is not tracked by lot.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  lotsOf(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId): Promise<Document | undefined>;
}

/**
 * What a product of these reports is read with: the code, the tracking and the name, and then only what the report needs. The lots are read as the request narrows them (only those that expire on the day asked for or before: `$filter` on `lots.expiry`, a lot with no expiry is left out), the stock
 * as the point of sale and the storage asked for narrow it (`quantity.__<place>.__<storage>`), and the serial numbers only for the products tracked by serial number (only the number asked for, when there is one).
 *
 * @param request The request.
 */
export function productProjection(request: TrackedProductsRequest): Document {
  const base: Document = { code: 1, tracking: 1, title: titleExpression(request.language) };
  if (request.fields === 'serials') {
    return { ...base, serials: request.serial === undefined ? 1 : { $filter: { input: '$serials', as: 'serial', cond: { $eq: ['$$serial.number', request.serial] } } } };
  }
  const stock = request.placeId === undefined ? 'quantity' : request.storageId === undefined ? `quantity.__${request.placeId.toHexString()}` : `quantity.__${request.placeId.toHexString()}.__${request.storageId.toHexString()}`;
  const lots = request.expiryUpTo === undefined ? 1 : { $filter: { input: '$lots', as: 'lot', cond: { $and: [{ $ne: ['$$lot.expiry', null] }, { $lte: ['$$lot.expiry', request.expiryUpTo] }] } } };
  return { ...base, lots, [stock]: 1 };
}

/** What a movement of the traceability is read with: the header and the records, reduced to the product, the lot, the serial numbers and the quantity. */
const TRACE_PROJECTION: Document = Object.freeze({
  type: 1,
  date: 1,
  placeId: 1,
  storageId: 1,
  saleId: 1,
  documentId: 1,
  documentType: 1,
  documentNumber: 1,
  'origin.kind': 1,
  'floodCloud.inventory.id': 1,
  'records.product._id': 1,
  'records.product.code': 1,
  'records.product.name': 1,
  'records.lot': 1,
  'records.serials': 1,
  'records.value': 1,
});

/**
 * The condition on the products of a request: tracked, not in the trash, in the warehouse, and the narrowing the request asks for.
 *
 * @param request The request.
 */
export function trackedProductsFilter(request: TrackedProductsRequest): Filter<Document> {
  return {
    $and: [
      ...productConditions({ categoryId: request.categoryId }, request.language),
      { tracking: { $in: [...request.trackings] } },
      ...(request.productId === undefined ? [] : [{ _id: request.productId }]),
      // A report of the stock of one point of sale reads only the products that have a stock entry there.
      ...(request.fields === 'lots' && request.placeId !== undefined ? [{ [`quantity.__${request.placeId.toHexString()}`]: { $exists: true } }] : []),
      ...(request.expiryUpTo === undefined ? [] : [{ 'lots.expiry': { $lte: request.expiryUpTo } }]),
      ...(request.serial === undefined ? [] : [{ 'serials.number': request.serial }]),
      ...(request.from === null ? [] : [{ _id: { $gte: request.from } }]),
    ],
  };
}

/**
 * The condition on a movement that carries a lot: its id is on a record. The product is not part of it: a lot id is an `ObjectId` made for one product, and the service keeps only the records of the product, so the query is served by the index on `records.lot.id`
 * (date, then id) and not by the one on the product, which would read every movement of the product.
 *
 * @param lotId The lot.
 */
export const lotMovementsCondition = (lotId: ObjectId): Filter<Document>[] => [{ 'records.lot.id': lotId }];

/**
 * The condition on a movement that carries a serial number, served by the index on `records.serials`. The service keeps only the records of the product, when one is named.
 *
 * @param serial The serial number, in its canonical form.
 */
export const serialMovementsCondition = (serial: string): Filter<Document>[] => [{ 'records.serials': serial }];

/**
 * Builds the repository of the reports by lot and by serial number over the group database opened from the verified access (so a product or a movement of another group is never reachable). It only reads.
 *
 * @param databases Database accessor.
 */
export function createLotReportsRepository(databases: Databases): LotReportsRepository {
  const products = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('products');
  const movements = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('warehouse');
  return {
    products: (principal, access, request) =>
      bounded(() => products(principal, access).find(trackedProductsFilter(request), { projection: productProjection(request), sort: { _id: 1 }, limit: request.limit, maxTimeMS: REPORT_MAX_TIME_MS }).toArray()),

    lotsOf: async (principal, access, productId) =>
      (await bounded(() => products(principal, access).find({ _id: productId, tracking: { $in: ['lot', 'lotExpiry'] } }, { projection: { lots: 1 }, limit: 1, maxTimeMS: REPORT_MAX_TIME_MS }).toArray()))[0],

    movements: (principal, access, filter, limit) => bounded(() => movements(principal, access).find(filter, { projection: { ...TRACE_PROJECTION }, sort: { date: -1, _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),
  };
}
