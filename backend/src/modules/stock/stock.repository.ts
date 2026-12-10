import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readPlaceCashStorages } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { WAREHOUSE_STORAGE_INDEX } from '../warehouse/warehouse.indexes.ts';
import { isRecord } from '../groups/catalogs/kit.ts';
import { roundStock } from './stock.resolve.ts';
import type { StockBarcode, StockComponent, StockProduct } from './stock.resolve.ts';

/** What a movement of the warehouse is made for: a sale, a fiscal or stock document, or a manual movement. */
export type StockOriginKind = 'sale' | 'document' | 'manual';

/** The origin of the movements of the warehouse: what asked for them. Everything that moves the warehouse is reconciled against one origin. */
export interface StockOrigin {
  readonly kind: StockOriginKind;
  readonly id: ObjectId;
}

/** The fields of a product the stock reads: what the resolution needs, and the allowlist of the snapshot a movement keeps. */
export const PRODUCT_PROJECTION = Object.freeze({
  _id: 1,
  type: 1,
  availability: 1,
  measureConversionRatio: 1,
  'bundleProducts._id': 1,
  'bundleProducts.quantity': 1,
  'bundleProducts.waste': 1,
  'barcode.value': 1,
  'barcode.qtLoad': 1,
  code: 1,
  name: 1,
  measureLoad: 1,
  'lastAveragePrice.total.weightedAveragePrice': 1,
});

/** The most places times storages times products a single origin may have moved (a sale or a document is far below it): the state of an origin is read with one aggregation limited to this many rows. */
export const MAX_STATE_ROWS = 20_000;

/** The most products one block of the reset of a storage rewrites in a transaction (the caller's batch size is cut to it). */
export const MAX_RESET_BLOCK = 1000;

/** The longest one read of a block of the recomputation of the stock of a reset may take, in milliseconds: its own limit, longer than the one of a list (a job has no client waiting, and a block that times out is only a block lost, but one that need not time out must not). */
export const RECOMPUTE_MAX_TIME_MS = 30_000;

/** `BadValue`: the answer of the server to a `hint` that names an index that is not there. */
const BAD_VALUE = 2;

/** How much an origin has moved a product in a storage of a place, summed over all its movements. */
export interface StockRow {
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly productId: ObjectId;
  /** The company of the movements that moved it. */
  readonly companyId: ObjectId;
  /** The sum of the signed values of the records, in load units. */
  readonly value: number;
}

/** The warehouse part of the setup of a group: whether the feature is on, and its rules in the legacy shape. */
export interface StockSetup {
  /** `settings.warehouse === true`. */
  readonly enabled: boolean;
  /** The values of the `warehouseRules` map of the group (`{ id, type: 'L' | 'D', quantity: '+' | '-', cashL, cashD, ... }`), in stored order. */
  readonly rules: readonly Readonly<Record<string, unknown>>[];
}

/** The `warehouse` movements, the `products` stock and the data around them (group, point of sale), as the stock service sees them. Every read and write is scoped to the group of the verified access. */
export interface StockRepository {
  /** Whether the group has the warehouse and its rules, read from the group in the common database. */
  readSetup(principal: ScopeHolder, access: GroupAccess): Promise<StockSetup>;
  /** The ids of the storages of the cash desks (`cash === true`) of a point of sale, in stored order, read from the copy of the point of sale of the group (`group-mirror.ts`); none when the place is not there. */
  readCashStorages(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<ObjectId[]>;
  /** The products with some ids, in the minimal view the stock needs. The caller keeps the list to a few hundred ids. */
  findProducts(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<StockProduct[]>;
  /**
   * What an origin has moved so far, by storage and product.
   *
   * @throws {Error} When the origin has more rows than the repository allows (a bug, not a business case).
   */
  currentState(principal: ScopeHolder, access: GroupAccess, origin: StockOrigin): Promise<StockRow[]>;
  /**
   * What the legacy moved for a sale or a document (movements with its `saleId`, or its `documentId`, and no `origin`), by storage and product, signed by the sign of the rule of each movement: the state an adopted sale (step VS4a) or a delivery note of the
   * legacy (step DOC3b) already has.
   *
   * @param of The sale or the document.
   * @throws {Error} When the sale or the document has more rows than the repository allows (a bug, not a business case).
   */
  legacyState(principal: ScopeHolder, access: GroupAccess, of: { readonly saleId: ObjectId } | { readonly documentId: ObjectId }): Promise<StockRow[]>;
  /** Whether the warehouse holds at least one movement of a document (any with its `documentId`, whatever wrote it). */
  hasDocumentMovements(principal: ScopeHolder, access: GroupAccess, documentId: ObjectId): Promise<boolean>;
  /** How many movements an origin has. */
  countMovements(principal: ScopeHolder, access: GroupAccess, origin: StockOrigin): Promise<number>;
  /**
   * Adds signed quantities to the stock of some products, each in a storage of a place (`$inc` of `quantity.__<place>.__<storage>.value`, nothing else of the product), with **one** `bulkWrite` instead of one update per product. The caller runs it
   * in its transaction, so the writes are all there or none is.
   *
   * @param rows The product, the storage and the signed quantity of each addition; none is the same as nothing to write.
   * @returns The ids (hexadecimal) of the products that are not there, whose stock was therefore not written: empty when every product was found (the usual case, which costs no read).
   */
  addToStock(principal: ScopeHolder, access: GroupAccess, rows: ReadonlyArray<{ readonly productId: ObjectId; readonly placeId: ObjectId; readonly storageId: ObjectId; readonly delta: number }>): Promise<ReadonlySet<string>>;
  /**
   * Whether a job that resets one of the storages is active (`warehouse_storage_resets`, `active: true`): the manual writes on such a storage are refused while it runs.
   *
   * @param storages The storages a write would move, each one identified by the pair `(placeId, storageId)`: a duplicated point of sale has storages with the same ids, so the storage id alone never names a storage.
   */
  hasActiveStorageReset(principal: ScopeHolder, access: GroupAccess, storages: readonly StorageRef[]): Promise<boolean>;
  /**
   * The storages, among the given ones, that have a completed reset (`warehouse_storage_resets`, `state: 'completed'`, indexed by `(placeId, storageId, state)`): what the legacy moved there before the reset no longer exists, so a baseline saved before it no longer describes them.
   *
   * @param storages The storages of a baseline, as `(placeId, storageId)` pairs.
   * @returns The keys `<placeId hex>|<storageId hex>` of the storages that were reset.
   */
  resetStorages(principal: ScopeHolder, access: GroupAccess, storages: readonly StorageRef[]): Promise<Set<string>>;
  /**
   * The one write of the stock that is not an increment (the reset of a storage, step MG6): for the next block of the products that keep a stock in the storage (`_id` after `after`, at most `limit`, in the order of `_id`) it **sets** the stock to the sum of the movements
   * of the storage that remain for each product (a product with none gets `0`; `min`, `max` and `location` of the leaf are never touched, a product without the leaf is left alone). The sum counts a record by its signed `value` (the legacy records that have none, by the sign of the rule),
   * the movements of the legacy that saved the storage as text included. Run in the transaction of the caller: the read of the sum and the write of the block are one snapshot, so a sale that moves one of the products at the same time makes the write conflict and the block run again.
   *
   * @param after The last product of the previous block, `null` for the first.
   * @returns The last product of the block (`null` when there were no more) and how many products the block had.
   */
  recomputeStorageStock(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, storageId: ObjectId, after: ObjectId | null, limit: number): Promise<{ readonly last: ObjectId | null; readonly count: number }>;
  /** Inserts a movement document (the caller builds it and runs this in the transaction of the stock it moves). */
  insertMovement(principal: ScopeHolder, access: GroupAccess, movement: Document): Promise<void>;
}

/** A storage: the pair `(placeId, storageId)`. A storage id alone is ambiguous (a duplicated point of sale has storages with the same ids). */
export interface StorageRef {
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
}

/** The key of a storage, `<placeId hex>|<storageId hex>`. */
export const storageKeyOf = (storage: StorageRef): string => `${storage.placeId.toHexString()}|${storage.storageId.toHexString()}`;

/** An id stored as an `ObjectId` or as the hexadecimal text an older client wrote; `null` for anything else. */
function idOf(raw: unknown): ObjectId | null {
  if (raw instanceof ObjectId) {
    return raw;
  }
  return typeof raw === 'string' && /^[0-9a-f]{24}$/.test(raw) ? ObjectId.createFromHexString(raw) : null;
}

/**
 * The minimal view of a stored product. A component with an id that is not an id is left out (it names no product), and anything that is not a list is an empty list.
 *
 * @param document The stored product, read with the projection of the stock.
 * @returns The view.
 */
export function stockProductOf(document: Document): StockProduct {
  const records = (raw: unknown): Readonly<Record<string, unknown>>[] => (Array.isArray(raw) ? (raw as unknown[]).filter(isRecord) : []);
  const bundleProducts: StockComponent[] = records(document['bundleProducts']).flatMap((item) => {
    const id = idOf(item['_id']);
    return id === null ? [] : [{ _id: id, quantity: item['quantity'], waste: item['waste'] }];
  });
  const barcode: StockBarcode[] = records(document['barcode']).map((item) => ({ value: item['value'], qtLoad: item['qtLoad'] }));
  const price = isRecord(document['lastAveragePrice']) && isRecord(document['lastAveragePrice']['total']) ? document['lastAveragePrice']['total']['weightedAveragePrice'] : null;
  return {
    _id: document['_id'] as ObjectId,
    type: document['type'],
    availability: isRecord(document['availability']) ? document['availability'] : {},
    measureConversionRatio: document['measureConversionRatio'],
    bundleProducts,
    barcode,
    code: document['code'],
    name: document['name'],
    measureLoad: document['measureLoad'],
    weightedAveragePrice: price,
  };
}

/**
 * Builds the repository over a database accessor: the real one in a request, or the one bound to the session of a transaction (`sessionDatabases`) so every read and write is part of it.
 *
 * @param databases Database accessor.
 * @param options `maxStateRows`: how many rows the state of an origin may have (tests lower it).
 */
export function createStockRepository(databases: Databases, options: { readonly maxStateRows?: number } = {}): StockRepository {
  const maxStateRows = options.maxStateRows ?? MAX_STATE_ROWS;
  return {
    readSetup: async (_principal, access) => {
      const group = await bounded(() => databases.common().collection('groups').findOne({ _id: access.groupId }, { projection: { 'settings.warehouse': 1, warehouseRules: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      const settings = group?.['settings'];
      const rules = group?.['warehouseRules'];
      return { enabled: isRecord(settings) && settings['warehouse'] === true, rules: isRecord(rules) ? Object.values(rules).filter(isRecord) : [] };
    },

    readCashStorages: async (principal, access, placeId) => {
      const place = await bounded(() => readPlaceCashStorages(principal, access, databases, placeId));
      const storages = Array.isArray(place?.['storages']) ? (place['storages'] as unknown[]) : [];
      return storages.flatMap((storage) => {
        const id = isRecord(storage) && storage['cash'] === true ? idOf(storage['id']) : null;
        return id === null ? [] : [id];
      });
    },

    findProducts: async (principal, access, ids) => {
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: [...ids] } }, { projection: { ...PRODUCT_PROJECTION }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map(stockProductOf);
    },

    currentState: async (principal, access, origin) => {
      const rows = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('warehouse')
          .aggregate(
            [
              { $match: { 'origin.kind': origin.kind, 'origin.id': origin.id } },
              { $unwind: '$records' },
              { $group: { _id: { placeId: '$placeId', storageId: '$storageId', productId: '$records.product._id' }, companyId: { $first: '$companyId' }, value: { $sum: '$records.value' } } },
              { $limit: maxStateRows + 1 },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      if (rows.length > maxStateRows) {
        throw new Error('An origin of the warehouse has more rows than the stock reads');
      }
      return rows.map((row) => ({ placeId: row['_id'].placeId as ObjectId, storageId: row['_id'].storageId as ObjectId, productId: row['_id'].productId as ObjectId, companyId: row['companyId'] as ObjectId, value: row['value'] as number }));
    },

    legacyState: async (principal, access, of) => {
      const rows = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('warehouse')
          .aggregate(
            [
              { $match: { ...('saleId' in of ? { saleId: of.saleId } : { documentId: of.documentId }), origin: { $exists: false } } },
              { $unwind: '$records' },
              { $group: { _id: { placeId: '$placeId', storageId: '$storageId', productId: '$records.product._id' }, companyId: { $first: '$companyId' }, value: { $sum: { $switch: { branches: [{ case: { $eq: ['$rule.quantity', '+'] }, then: '$records.quantity' }, { case: { $eq: ['$rule.quantity', '-'] }, then: { $multiply: ['$records.quantity', -1] } }], default: 0 } } } } },
              { $limit: maxStateRows + 1 },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      if (rows.length > maxStateRows) {
        throw new Error('A sale or a document has more legacy movements than the stock reads');
      }
      return rows.flatMap((row) => {
        const value = row['value'] as number;
        const ids = row['_id'] as { placeId: unknown; storageId: unknown; productId: unknown };
        return value === 0 || !(ids.placeId instanceof ObjectId) || !(ids.storageId instanceof ObjectId) || !(ids.productId instanceof ObjectId) || !(row['companyId'] instanceof ObjectId)
          ? []
          : [{ placeId: ids.placeId, storageId: ids.storageId, productId: ids.productId, companyId: row['companyId'], value }];
      });
    },

    hasDocumentMovements: async (principal, access, documentId) =>
      (await bounded(() => groupDatabaseFor(principal, access, databases).collection('warehouse').findOne({ documentId }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) !== null,

    countMovements: (principal, access, origin) =>
      bounded(() => groupDatabaseFor(principal, access, databases).collection('warehouse').countDocuments({ 'origin.kind': origin.kind, 'origin.id': origin.id }, { maxTimeMS: LIST_MAX_TIME_MS })),

    addToStock: async (principal, access, rows) => {
      if (rows.length === 0) {
        return new Set();
      }
      const products = groupDatabaseFor(principal, access, databases).collection('products');
      const result = await products.bulkWrite(rows.map((row) => ({ updateOne: { filter: { _id: row.productId }, update: { $inc: { [`quantity.__${row.placeId.toHexString()}.__${row.storageId.toHexString()}.value`]: row.delta } } } })), { ordered: true });
      if (result.matchedCount === rows.length) {
        return new Set();
      }
      // Some product is not there: a bulk write counts the matches but does not say which, so the ones that exist are read (in the transaction of the caller, where nothing else can remove one meanwhile).
      const ids = rows.map((row) => row.productId);
      const found = await bounded(() => products.find({ _id: { $in: ids } }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      const existing = new Set(found.map((product) => (product['_id'] as ObjectId).toHexString()));
      return new Set(ids.map((id) => id.toHexString()).filter((id) => !existing.has(id)));
    },

    hasActiveStorageReset: async (principal, access, storages) =>
      (await bounded(() => groupDatabaseFor(principal, access, databases).collection('warehouse_storage_resets').findOne({ active: true, $or: storages.map((storage) => ({ placeId: storage.placeId, storageId: storage.storageId })) }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) !== null,

    resetStorages: async (principal, access, storages) =>
      new Set(
        (
          await bounded(() =>
            groupDatabaseFor(principal, access, databases)
              .collection('warehouse_storage_resets')
              .aggregate([{ $match: { state: 'completed', $or: storages.map((storage) => ({ placeId: storage.placeId, storageId: storage.storageId })) } }, { $group: { _id: { placeId: '$placeId', storageId: '$storageId' } } }, { $limit: storages.length }], { maxTimeMS: LIST_MAX_TIME_MS })
              .toArray(),
          )
        ).map((row) => storageKeyOf(row['_id'] as StorageRef)),
      ),

    recomputeStorageStock: async (principal, access, placeId, storageId, after, limit) => {
      const db = groupDatabaseFor(principal, access, databases);
      const leaf = `quantity.__${placeId.toHexString()}.__${storageId.toHexString()}`;
      const block = await bounded(() =>
        db
          .collection('products')
          .find({ ...(after === null ? {} : { _id: { $gt: after } }), [`${leaf}.value`]: { $exists: true } }, { projection: { _id: 1 }, sort: { _id: 1 }, limit: Math.min(limit, MAX_RESET_BLOCK), maxTimeMS: RECOMPUTE_MAX_TIME_MS })
          .toArray(),
      );
      if (block.length === 0) {
        return { last: null, count: 0 };
      }
      const ids = block.map((product) => product['_id'] as ObjectId);
      const texts = ids.map((id) => id.toHexString());
      const finite = (expression: string): Document => ({ $and: [{ $isNumber: expression }, { $gt: [expression, -1e308] }, { $lt: [expression, 1e308] }] });
      const pipeline: Document[] = [
        { $match: { placeId: { $in: [placeId, placeId.toHexString()] }, storageId: { $in: [storageId, storageId.toHexString()] }, 'records.product._id': { $in: [...ids, ...texts] } } },
        { $unwind: '$records' },
        { $match: { 'records.product._id': { $in: [...ids, ...texts] } } },
        {
          $group: {
            _id: { $toString: '$records.product._id' },
            value: {
              $sum: {
                $cond: [
                  finite('$records.value'),
                  '$records.value',
                  { $cond: [finite('$records.quantity'), { $switch: { branches: [{ case: { $eq: ['$rule.quantity', '+'] }, then: '$records.quantity' }, { case: { $eq: ['$rule.quantity', '-'] }, then: { $multiply: ['$records.quantity', -1] } }], default: 0 } }, 0] },
                ],
              },
            },
          },
        },
        { $limit: ids.length },
      ];
      // The movements of the storage are read through the index that starts with the storage, never through the one of the product: this runs after the movements before the cutoff are gone, so the storage holds only the few written meanwhile, while the index of a product
      // would read every sale of a product that sells a lot, in every storage. If the index is not there yet (it was never built, or is still being built) the planner chooses, as it would without the hint.
      const sums = await bounded(async () => {
        const collection = db.collection('warehouse');
        try {
          return await collection.aggregate(pipeline, { maxTimeMS: RECOMPUTE_MAX_TIME_MS, hint: WAREHOUSE_STORAGE_INDEX }).toArray();
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code !== BAD_VALUE) {
            throw error;
          }
          return collection.aggregate(pipeline, { maxTimeMS: RECOMPUTE_MAX_TIME_MS }).toArray();
        }
      });
      const remaining = new Map(sums.map((row) => [row['_id'] as string, row['value'] as number]));
      await db.collection('products').bulkWrite(ids.map((id) => ({ updateOne: { filter: { _id: id, [`${leaf}.value`]: { $exists: true } }, update: { $set: { [`${leaf}.value`]: roundStock(remaining.get(id.toHexString()) ?? 0) } } } })), { ordered: true });
      return { last: ids[ids.length - 1]!, count: ids.length };
    },

    insertMovement: async (principal, access, movement) => {
      await groupDatabaseFor(principal, access, databases).collection('warehouse').insertOne({ ...movement });
    },
  };
}
