import { ObjectId } from 'mongodb';
import type { Document, Filter, Sort } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { isRecord } from '../groups/catalogs/kit.ts';
import { trackingOf } from '../products/products.tracking.ts';
import type { Tracking } from '../products/products.tracking.ts';
import { PRODUCT_PROJECTION, stockProductOf } from '../stock/stock.repository.ts';
import type { StockProduct } from '../stock/stock.resolve.ts';
import type { CostGroup } from './warehouse.costs.ts';

/** The fields of a movement the list reads: the movement without its records (only counted) and without the copy of the rule beyond what it shows. */
export const ROW_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  type: 1,
  date: 1,
  'rule.id': 1,
  'rule.name': 1,
  'rule.type': 1,
  'rule.quantity': 1,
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
  'floodCloud.customerId': 1,
  'floodCloud.canceled': 1,
  'floodCloud.cancels': 1,
  'floodCloud.operation': 1,
  lineCount: { $size: { $cond: [{ $isArray: '$records' }, '$records', []] } },
});

/** The fields of a movement the detail reads: the row, the author and, of each record, only what the detail shows (never the whole product copy a legacy movement carries). */
const DETAIL_PROJECTION: Document = Object.freeze({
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
  'origin.id': 1,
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
  'records.lot': 1,
  'records.serials': 1,
});

/** What a manual movement needs to know of a product: whether it exists and is kept in stock, whether it has a bill of materials, and its barcodes. */
export interface WarehouseProduct {
  readonly id: ObjectId;
  /** `type` of the product (`service` is never moved). */
  readonly type: unknown;
  /** `availability.warehouse === true`. */
  readonly inStock: boolean;
  /** Whether it has components (a product that is not kept in stock moves them instead). */
  readonly hasBundle: boolean;
  /** The values of its barcodes. */
  readonly barcodes: readonly string[];
  /** How the stock of the product is tracked (`none` for one that is not), as the product says: whether the group has the feature is a different question. */
  readonly tracking?: Tracking;
}

/** The `warehouse` movements and the `products` the manual movements need, as the module sees them. Every read and write is scoped to the group of the verified access. */
export interface WarehouseRepository {
  /**
   * One page of movements, newest first (`date`, then `_id`, descending), without their records (only counted).
   *
   * @param filter The whole condition (the perimeter included).
   * @param limit How many movements, one more than the page to know whether there is a next one.
   * @param sort The order, in the keys of the indexes of the list; the newest first when omitted.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  list(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number, sort?: Sort): Promise<Document[]>;
  /**
   * Runs the aggregation of a page of the list in the order of a field the indexes do not serve (`documentDate`, `documentNumber`, `lineCount`), with the time limit of the lists and never spilling to disk.
   *
   * @param pipeline The pipeline of `listPipeline`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  aggregate(principal: ScopeHolder, access: GroupAccess, pipeline: Document[]): Promise<Document[]>;
  /**
   * One movement with its records reduced to what the detail shows.
   *
   * @param filter The perimeter of the caller and the id.
   * @returns The movement, or `null` when it is not in the perimeter.
   */
  findOne(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /** The products with some ids, not in the trash; the others are simply missing. The caller keeps the list to the lines of one movement. */
  findProducts(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<WarehouseProduct[]>;
  /**
   * Marks a manual movement as cancelled (`floodCloud.canceled`, with the instant and the user), only if it is not yet: the one write two concurrent cancellations compete for (the one that loses gets a write conflict inside its transaction and runs again).
   * The caller has read the movement in the same transaction, so a movement that is cancelled already never gets here.
   */
  markCanceled(principal: ScopeHolder, access: GroupAccess, movementId: ObjectId, at: Date, userId: ObjectId): Promise<void>;
  /** Records on a cancelled movement the reversal that cancelled it (`floodCloud.canceled.reversalId`) and on the reversal the movement it reverses (`floodCloud.cancels`). */
  linkReversal(principal: ScopeHolder, access: GroupAccess, reversalId: ObjectId, movementId: ObjectId): Promise<void>;
  /**
   * The movements of a manual origin (an operation has one origin and a movement for each direction and storage, its reversals included), in the order they were written, at most {@link MAX_OPERATION_MOVEMENTS}: the whole rule of each, where it moved and the products.
   *
   * @param originId The id of the origin.
   * @param perimeter The perimeter of the caller, or `null` to read them all (to know whether the caller sees them all).
   */
  findOperation(principal: ScopeHolder, access: GroupAccess, originId: ObjectId, perimeter: Filter<Document> | null): Promise<OperationMovement[]>;
  /** The products with some ids in the view the stock resolves a bill of materials with (the unit of load, the barcodes, the components and the weighted average cost); the trash is not judged here. The caller keeps the list to a few hundred ids. */
  findCatalog(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<StockProduct[]>;
  /**
   * The stock of products in a storage of a point of sale, as it is now (in the transaction of the caller, when the repository is bound to one): `0` for a product that has none, `NaN` for one whose stock is not a finite number (a historical `NaN`).
   * A product that does not exist is not in the answer.
   */
  readStocks(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[], placeId: ObjectId, storageId: ObjectId): Promise<Map<string, number>>;
  /**
   * What the loads with a supplier of some products add up to, by product, calendar year and supplier: one aggregation (blocks of {@link COST_PRODUCT_BLOCK} products) over the loads of this backend (not of a sale or a document) and of the legacy that are not cancelled
   * and are not reversals. The lines count as the legacy wrote them (the quantity of the line, the barcode object with its `qtLoad`) or as this backend does (the quantity already in load units, with the `qtLoad` it was multiplied by).
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   * @throws {Error} When a block has more than {@link MAX_COST_GROUPS} groups (a bug or a corrupted collection, never a business case).
   */
  loadCostGroups(principal: ScopeHolder, access: GroupAccess, productIds: readonly string[]): Promise<CostGroup[]>;
  /**
   * Replaces the cost record (`lastAveragePrice`, which the warehouse owns) of some products with **one** `bulkWrite` instead of one update per product, in the transaction of the caller. A product that is not there is left alone.
   *
   * @param costs The cost record of each product; none is the same as nothing to write.
   */
  writeCosts(principal: ScopeHolder, access: GroupAccess, costs: ReadonlyArray<{ readonly productId: ObjectId; readonly costs: Document }>): Promise<void>;
  /**
   * Keeps the supplier of a load in the suppliers of the product (`products.suppliers[]`), with a targeted update and nothing else of the product: a supplier the product has not is added (the favourite one when it is the first); one it has gets the code and the name the line says
   * (only the ones it says) and, if the line names a price list the supplier has, the price and the discounts of that list. A product that is not there is left alone.
   */
  registerSupplier(principal: ScopeHolder, access: GroupAccess, productId: ObjectId, supplierId: ObjectId, line: SupplierLine): Promise<void>;
}

/** Most movements one operation has (a correction, a transfer or a production writes two, and so does its reversal). */
export const MAX_OPERATION_MOVEMENTS = 50;

/** How many products one aggregation of the loads reads. */
export const COST_PRODUCT_BLOCK = 100;

/** Most (product, year, supplier) groups one block of the aggregation of the loads may return. */
export const MAX_COST_GROUPS = 20_000;

/** A movement of an operation as the cancellation needs it. */
export interface OperationMovement {
  readonly id: ObjectId;
  /** The `type` as stored (`L`, `D`, `LC`...). */
  readonly type: string | null;
  /** The whole rule, as stored (a reversal copies it). */
  readonly rule: Document | null;
  readonly placeId: ObjectId | null;
  readonly storageId: ObjectId | null;
  readonly supplierId: ObjectId | null;
  /** Whether it is the reversal of another movement. */
  readonly reversal: boolean;
  /** Whether it was cancelled. */
  readonly canceled: boolean;
  /** The ids of the products of its records, hexadecimal. */
  readonly productIds: string[];
}

/** What a line of a load says of the supplier of its product. */
export interface SupplierLine {
  /** The code of the product for the supplier; `null`: the line does not say. */
  readonly code: string | null;
  /** The name of the product for the supplier; `null`: the line does not say. */
  readonly name: string | null;
  /** The price list of the supplier the line is for; `null` for none. */
  readonly listId: string | null;
  readonly price: number;
  readonly discount1: number;
  readonly discount2: number;
  readonly discount3: number;
}

/**
 * Builds the repository over a database accessor: the real one in a request, or the one bound to the session of a transaction (`sessionDatabases`) so every read and write is part of it.
 *
 * @param databases Database accessor.
 * @param options `maxCostGroups`: how many groups one block of the aggregation of the loads may return (tests lower it).
 */
export function createWarehouseRepository(databases: Databases, options: { readonly maxCostGroups?: number } = {}): WarehouseRepository {
  const maxCostGroups = options.maxCostGroups ?? MAX_COST_GROUPS;
  const movements = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('warehouse');
  return {
    list: (principal, access, filter, limit, sort = { date: -1, _id: -1 }) =>
      bounded(() =>
        movements(principal, access)
          .aggregate([{ $match: filter }, { $sort: sort }, { $limit: limit }, { $project: { ...ROW_PROJECTION } }], { maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      ),

    aggregate: (principal, access, pipeline) => bounded(() => movements(principal, access).aggregate(pipeline, { maxTimeMS: LIST_MAX_TIME_MS, allowDiskUse: false }).toArray()),

    findOne: (principal, access, filter) => bounded(() => movements(principal, access).findOne(filter, { projection: { ...DETAIL_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    findProducts: async (principal, access, ids) => {
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { type: 1, tracking: 1, 'availability.warehouse': 1, 'bundleProducts._id': 1, 'barcode.value': 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((product) => ({
        id: product['_id'] as ObjectId,
        type: product['type'],
        inStock: isRecord(product['availability']) && product['availability']['warehouse'] === true,
        hasBundle: Array.isArray(product['bundleProducts']) && product['bundleProducts'].length > 0,
        tracking: trackingOf(product),
        barcodes: (Array.isArray(product['barcode']) ? (product['barcode'] as unknown[]) : []).flatMap((entry) => (isRecord(entry) && typeof entry['value'] === 'string' ? [entry['value']] : [])),
      }));
    },

    markCanceled: async (principal, access, movementId, at, userId) => {
      await movements(principal, access).updateOne({ _id: movementId, 'floodCloud.canceled': { $exists: false } }, { $set: { 'floodCloud.canceled': { at, userId, reversalId: null }, updateDate: at } });
    },

    linkReversal: async (principal, access, reversalId, movementId) => {
      await movements(principal, access).updateOne({ _id: movementId }, { $set: { 'floodCloud.canceled.reversalId': reversalId } });
      await movements(principal, access).updateOne({ _id: reversalId }, { $set: { 'floodCloud.cancels': movementId } });
    },

    findOperation: async (principal, access, originId, perimeter) => {
      const found = await bounded(() =>
        movements(principal, access)
          .find({ $and: [...(perimeter === null ? [] : [perimeter]), { 'origin.kind': 'manual', 'origin.id': originId }] }, { projection: { type: 1, rule: 1, placeId: 1, storageId: 1, supplierId: 1, 'floodCloud.canceled': 1, 'floodCloud.cancels': 1, 'records.product._id': 1 }, sort: { 'origin.seq': 1 }, limit: MAX_OPERATION_MOVEMENTS, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((movement) => {
        const container = isRecord(movement['floodCloud']) ? movement['floodCloud'] : {};
        const records = Array.isArray(movement['records']) ? (movement['records'] as unknown[]) : [];
        return {
          id: movement['_id'] as ObjectId,
          type: typeof movement['type'] === 'string' ? movement['type'] : null,
          rule: isRecord(movement['rule']) ? movement['rule'] : null,
          placeId: movement['placeId'] instanceof ObjectId ? movement['placeId'] : null,
          storageId: movement['storageId'] instanceof ObjectId ? movement['storageId'] : null,
          supplierId: movement['supplierId'] instanceof ObjectId ? movement['supplierId'] : null,
          reversal: container['cancels'] !== undefined,
          canceled: container['canceled'] !== undefined,
          productIds: records.flatMap((record) => {
            const product = isRecord(record) && isRecord(record['product']) ? record['product']['_id'] : undefined;
            return product instanceof ObjectId ? [product.toHexString()] : typeof product === 'string' && /^[0-9a-f]{24}$/.test(product) ? [product] : [];
          }),
        };
      });
    },

    findCatalog: async (principal, access, ids) => {
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] } }, { projection: { ...PRODUCT_PROJECTION }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map(stockProductOf);
    },

    readStocks: async (principal, access, ids, placeId, storageId) => {
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] } }, { projection: { [['quantity', `__${placeId.toHexString()}`, `__${storageId.toHexString()}`, 'value'].join('.')]: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      const stockOf = (product: Document): number => {
        const place = isRecord(product['quantity']) ? product['quantity'][`__${placeId.toHexString()}`] : undefined;
        const storage = isRecord(place) ? place[`__${storageId.toHexString()}`] : undefined;
        const value = isRecord(storage) ? storage['value'] : undefined;
        return value === undefined ? 0 : typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
      };
      return new Map(found.map((product) => [(product['_id'] as ObjectId).toHexString(), stockOf(product)]));
    },

    loadCostGroups: async (principal, access, productIds) => {
      const groups: CostGroup[] = [];
      for (let start = 0; start < productIds.length; start += COST_PRODUCT_BLOCK) {
        const block = productIds.slice(start, start + COST_PRODUCT_BLOCK);
        const ids = block.flatMap((id) => [ObjectId.createFromHexString(id), id]);
        const rows = await bounded(() => movements(principal, access).aggregate(costPipeline(ids, maxCostGroups), { maxTimeMS: LIST_MAX_TIME_MS }).toArray());
        if (rows.length > maxCostGroups) {
          throw new Error('The loads of some products have more groups than the costs read');
        }
        for (const row of rows) {
          const [lastDate, lastId, lastPrice] = row['last'] as [Date, ObjectId, number];
          const key = row['_id'] as { product: string; year: number; supplier: string };
          groups.push({ product: key.product, year: key.year, supplier: key.supplier, rows: row['rows'] as number, unitPrices: row['unitPrices'] as number, quantity: row['quantity'] as number, cost: row['cost'] as number, lastDate, lastId, lastPrice });
        }
      }
      return groups;
    },

    writeCosts: async (principal, access, costs) => {
      if (costs.length === 0) {
        return;
      }
      await groupDatabaseFor(principal, access, databases)
        .collection('products')
        .bulkWrite(
          costs.map((entry) => ({ updateOne: { filter: { _id: entry.productId }, update: { $set: { lastAveragePrice: entry.costs } } } })),
          { ordered: true },
        );
    },

    registerSupplier: async (principal, access, productId, supplierId, line) => {
      const products = groupDatabaseFor(principal, access, databases).collection('products');
      const product = await bounded(() => products.findOne({ _id: productId }, { projection: { suppliers: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      if (product === null) {
        return;
      }
      const list = { id: line.listId, price: line.price, discount1: line.discount1, discount2: line.discount2, discount3: line.discount3 };
      const stored = product['suppliers'];
      const suppliers = Array.isArray(stored) ? (stored as unknown[]) : [];
      const at = suppliers.findIndex((entry) => isRecord(entry) && (entry['id'] instanceof ObjectId ? entry['id'].equals(supplierId) : entry['id'] === supplierId.toHexString()));
      if (at === -1) {
        // The shape the catalog writes (`id` as an ObjectId, the unit of the delivery time `days`); the legacy wrote the id as text and no unit.
        const added: Document = { id: supplierId, code: line.code ?? '', name: line.name ?? '', minQt: 0, deliveryTime: 0, deliveryTimeUnit: 'days', companyLists: line.listId === null ? [] : [list], favorite: suppliers.length === 0 };
        if (Array.isArray(stored)) {
          await products.updateOne({ _id: productId }, { $push: { suppliers: added } } as Document);
        } else {
          await products.updateOne({ _id: productId }, { $set: { suppliers: [added] } });
        }
        return;
      }
      const entry = suppliers[at] as Document;
      const lists = Array.isArray(entry['companyLists']) ? (entry['companyLists'] as unknown[]) : [];
      const listAt = line.listId === null ? -1 : lists.findIndex((candidate) => isRecord(candidate) && candidate['id'] === line.listId);
      const set: Document = {
        ...(line.code === null ? {} : { [`suppliers.${String(at)}.code`]: line.code }),
        ...(line.name === null ? {} : { [`suppliers.${String(at)}.name`]: line.name }),
        ...(listAt === -1 ? {} : Object.fromEntries((['price', 'discount1', 'discount2', 'discount3'] as const).map((field) => [`suppliers.${String(at)}.companyLists.${String(listAt)}.${field}`, list[field]]))),
      };
      if (Object.keys(set).length > 0) {
        await products.updateOne({ _id: productId }, { $set: set });
      }
    },
  };
}

/**
 * The `$match` and the stages that turn the loads with a supplier of some products into one group for each product, year and supplier. `ids` are the products as ObjectId and as text (the legacy wrote either). The `$match` reads the partial index of the loads
 * `(records.product._id, date)` (it implies `type: 'L'`), so the sales of the products are never read; it is exported for the test that checks the plan.
 *
 * @param ids The products, as `ObjectId` and as text.
 * @param maxGroups Most groups the aggregation may return.
 */
export function costPipeline(ids: readonly (ObjectId | string)[], maxGroups: number): Document[] {
  const finite = (expression: string): Document => ({ $and: [{ $isNumber: expression }, { $gt: [expression, -1e308] }, { $lt: [expression, 1e308] }] });
  const positive = (expression: string): Document => ({ $and: [finite(expression), { $gt: [expression, 0] }] });
  const numberOrZero = (expression: string): Document => ({ $cond: [finite(expression), expression, 0] });
  return [
    { $match: { type: 'L', date: { $type: 'date' }, supplierId: { $type: ['objectId', 'string'] }, 'floodCloud.canceled': { $exists: false }, 'floodCloud.cancels': { $exists: false }, 'origin.kind': { $nin: ['sale', 'document'] }, 'records.product._id': { $in: [...ids] } } },
    { $unwind: '$records' },
    { $match: { 'records.product._id': { $in: [...ids] } } },
    {
      $addFields: {
        quantityOfLine: numberOrZero('$records.quantity'),
        priceOfLine: numberOrZero('$records.discountedPrice'),
        // The `qtLoad` this backend writes in the record (the quantity of the record has it in already) and the one of the barcode object the legacy wrote (the quantity of the record does not).
        ownLoad: { $cond: [positive('$records.qtLoad'), '$records.qtLoad', 0] },
        legacyLoad: { $cond: [positive('$records.barcode.qtLoad'), '$records.barcode.qtLoad', 0] },
      },
    },
    { $addFields: { load: { $cond: [{ $gt: ['$ownLoad', 0] }, '$ownLoad', { $cond: [{ $gt: ['$legacyLoad', 0] }, '$legacyLoad', 1] }] } } },
    { $addFields: { effective: { $cond: [{ $gt: ['$ownLoad', 0] }, '$quantityOfLine', { $multiply: ['$quantityOfLine', '$load'] }] } } },
    { $match: { effective: { $gt: 0, $lt: 1e308 } } },
    { $addFields: { unitPrice: { $divide: ['$priceOfLine', '$load'] }, lineCost: { $multiply: [{ $divide: ['$effective', '$load'] }, '$priceOfLine'] } } },
    {
      $group: {
        _id: { product: { $toString: '$records.product._id' }, year: { $year: '$date' }, supplier: { $toString: '$supplierId' } },
        rows: { $sum: 1 },
        unitPrices: { $sum: '$unitPrice' },
        quantity: { $sum: '$effective' },
        cost: { $sum: '$lineCost' },
        last: { $top: { sortBy: { date: -1, _id: -1 }, output: ['$date', '$_id', '$unitPrice'] } },
      },
    },
    { $limit: maxGroups + 1 },
  ];
}
