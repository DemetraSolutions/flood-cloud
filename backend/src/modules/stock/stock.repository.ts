import { ObjectId } from 'mongodb';
import type { AnyBulkWriteOperation, Collection, Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readPlaceCashStorages } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { WAREHOUSE_STORAGE_INDEX } from '../warehouse/warehouse.indexes.ts';
import { isRecord } from '../groups/catalogs/kit.ts';
import { MAX_LOTS, lotsOf, trackingOf } from '../products/products.tracking.ts';
import { roundStock } from './stock.resolve.ts';
import type { StockBarcode, StockComponent, StockProduct } from './stock.resolve.ts';
import { MAX_SERIALS, serialsOf } from './stock.tracking.ts';
import type { StorageLevel, TrackedProduct } from './stock.tracking.ts';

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
  'barcode.lotId': 1,
  code: 1,
  name: 1,
  measureLoad: 1,
  'lastAveragePrice.total.weightedAveragePrice': 1,
  tracking: 1,
});

/** The most places times storages times products a single origin may have moved (a sale or a document is far below it): the state of an origin is read with one aggregation limited to this many rows. */
export const MAX_STATE_ROWS = 20_000;

/** The most products one block of the reset of a storage rewrites in a transaction (the caller's batch size is cut to it). */
export const MAX_RESET_BLOCK = 1000;

/** The longest one read of a block of the recomputation of the stock of a reset may take, in milliseconds: its own limit, longer than the one of a list (a job has no client waiting, and a block that times out is only a block lost, but one that need not time out must not). */
export const RECOMPUTE_MAX_TIME_MS = 30_000;

/** The most (product, lot) groups per product one block of the recomputation reads: a product has at most {@link MAX_LOTS} lots at a time, and the lots that were removed leave their movements behind. */
const RECOMPUTE_GROUPS_PER_PRODUCT = 500;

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
  /** The lot the records are of (D-42); absent for the records of no lot (the unassigned part, and every record of a product that is not tracked). */
  readonly lotId?: ObjectId;
  /** Where the latest movement of the origin on this lot comes in the order of its movements (later is bigger): the allocation gives back to the latest first. Only on the rows of a lot. */
  readonly order?: number;
  /** The net serial numbers of the origin in the storage: `1` for a number it loaded and `-1` for one it unloaded, no zeros. Only on a row of a product tracked by serial number. */
  readonly serials?: ReadonlyMap<string, number>;
}

/** One change of the stock of a product in a storage, as the repository writes it: the part of a lot, or the unassigned part when `lotId` is absent or `null`. */
export interface StockAddition {
  readonly productId: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly delta: number;
  readonly lotId?: ObjectId | null;
}

/** The serial numbers of a product that leave and enter one storage in a reconciliation. */
export interface SerialChange {
  readonly productId: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  /** The numbers that leave the storage. */
  readonly remove: readonly string[];
  /** The numbers that enter the storage. */
  readonly add: readonly string[];
}

/** A lot a reconciliation creates in a product (a load of a new lot). */
export interface NewLotWrite {
  readonly productId: ObjectId;
  readonly lot: { readonly _id: ObjectId; readonly code: string; readonly expiry: Date | null; readonly supplierId: null; readonly insertDate: Date; readonly updateDate: Date };
}

/** The warehouse part of the setup of a group: whether the feature is on, and its rules in the legacy shape. */
export interface StockSetup {
  /** `settings.warehouse === true`. */
  readonly enabled: boolean;
  /** The values of the `warehouseRules` map of the group (`{ id, type: 'L' | 'D', quantity: '+' | '-', cashL, cashD, ... }`), in stored order. */
  readonly rules: readonly Readonly<Record<string, unknown>>[];
  /** `settings.stockTracking === true`: the group tracks lots and serial numbers (D-42). */
  readonly stockTracking?: boolean;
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
   * Adds signed quantities to the stock of some products, each in a storage of a place, with **one** `bulkWrite` instead of one update per row: the rows of a product in a storage become **one** update (`$inc` of `quantity.__<place>.__<storage>.value` by their sum and of
   * `quantity.__<place>.__<storage>.lots.__<lot>` of each row of a lot, nothing else of the product). An update that moves a lot also requires the lot to be in `lots[]` still. The caller runs it in its transaction, so the writes are all there or none is.
   *
   * @param rows The product, the storage, the signed quantity and the lot (none: the unassigned part) of each addition; none is the same as nothing to write.
   * @returns The ids (hexadecimal) of the products that are not there, whose stock was therefore not written: empty when every product was found (the usual case, which costs no read).
   * @throws {Error} When a product that is there did not take the update (a lot it moves is not in it): the read and the write share one snapshot, so this is an inconsistent state, not a race (a race is a `WriteConflict` the transaction repeats by itself).
   */
  addToStock(principal: ScopeHolder, access: GroupAccess, rows: readonly StockAddition[]): Promise<ReadonlySet<string>>;
  /**
   * Reads what the allocation of tracked products needs, in the transaction of the caller: the tracking, the master data of the lots, the serial numbers in stock and, for each given storage, the stock (total and by lot). A product that is not there is not in the answer.
   *
   * @param ids The products (a few hundred at most).
   * @param storages The storages whose stock is wanted.
   */
  readTracked(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[], storages: readonly StorageRef[]): Promise<Map<string, TrackedProduct>>;
  /**
   * Adds lots to products (`$push` of the lot in `lots[]`, with the update date of the product), only while the product has less than {@link MAX_LOTS} lots and none with the same code.
   *
   * @throws {Error} When a product that is there did not take the update (the code is taken or the product has the most lots): inconsistent state, not a race.
   */
  createLots(principal: ScopeHolder, access: GroupAccess, lots: readonly NewLotWrite[], at: Date): Promise<void>;
  /**
   * Moves serial numbers in `serials[]`: first every removal (`$pull` of the numbers that are in the storage), then every addition (`$push`, only while the product has none of the numbers), so a number that changes storage in the same call leaves before it enters.
   *
   * @throws {Error} When an addition did not match a product that is there (a number it adds is already in it): inconsistent state, not a race.
   */
  writeSerials(principal: ScopeHolder, access: GroupAccess, changes: readonly SerialChange[], at: Date): Promise<void>;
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
   * Step LT2: for a tracked product the same write also sets the stock of each lot of the master data (the sum of the remaining records by `lot.id`; a leaf with no remaining record is removed) and replaces the serial numbers of the storage with the net ones the remaining
   * movements hold (the numbers that are in stock in another storage are not duplicated). A block with more than 500 groups (product, lot) per product is refused with an error instead of being cut.
   *
   * @param after The last product of the previous block, `null` for the first.
   * @returns The last product of the block (`null` when there were no more), how many products the block had and how many serial numbers were not put back because the product would have had more than the most it keeps (`serialsDropped`, `0` normally).
   */
  recomputeStorageStock(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, storageId: ObjectId, after: ObjectId | null, limit: number): Promise<{ readonly last: ObjectId | null; readonly count: number; readonly serialsDropped: number }>;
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

/** How many records a movement may have at most for the order of an allocation (the sequence of the movement times this, plus the position of the record): far above the 500 lines of a call. */
const ORDER_SPAN = 1_000_000;

/**
 * The net serial numbers of what an origin moved in a storage of a product: `1` for each number a record that loaded stock carries, `-1` for each one of a record that unloaded it, and no zeros.
 *
 * @param loaded The `serials` of the records that loaded (arrays of numbers).
 * @param unloaded The `serials` of the records that unloaded.
 */
export function netSerials(loaded: readonly unknown[], unloaded: readonly unknown[]): Map<string, number> {
  const net = new Map<string, number>();
  for (const [list, sign] of [[loaded, 1], [unloaded, -1]] as const) {
    for (const serial of list.flatMap((item) => (Array.isArray(item) ? (item as unknown[]) : []))) {
      if (typeof serial === 'string') {
        net.set(serial, (net.get(serial) ?? 0) + sign);
      }
    }
  }
  return new Map([...net].filter(([, count]) => count !== 0));
}

/**
 * The error of a write that did not find what the allocation read in the same transaction. The read and the write share one snapshot, so a competing write is already a `WriteConflict` of the server (which the transaction repeats by itself);
 * what is left is a state that cannot be (a lot or a serial number the allocation just checked is not there): a plain error (a `500`, logged), never a retry that would repeat it for minutes.
 */
function inconsistentStock(what: string): Error {
  return new Error(`The stock changed under the allocation: ${what}`);
}

/** The additions of one product in one storage, as one update: the total and the part of each lot (hexadecimal id). */
interface AdditionGroup {
  readonly productId: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  delta: number;
  readonly lots: Map<string, number>;
}

/** The additions of the rows, one group for each product and storage, in the order they first appear. */
function additionGroups(rows: readonly StockAddition[]): AdditionGroup[] {
  const groups = new Map<string, AdditionGroup>();
  for (const row of rows) {
    const key = `${row.productId.toHexString()}|${row.placeId.toHexString()}|${row.storageId.toHexString()}`;
    const group = groups.get(key) ?? { productId: row.productId, placeId: row.placeId, storageId: row.storageId, delta: 0, lots: new Map<string, number>() };
    group.delta += row.delta;
    if (row.lotId !== undefined && row.lotId !== null) {
      group.lots.set(row.lotId.toHexString(), (group.lots.get(row.lotId.toHexString()) ?? 0) + row.delta);
    }
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, delta: roundStock(group.delta) }));
}

/** The `$inc` of a group: the total of the storage and the leaf of each lot it moves. */
function incrementsOf(group: AdditionGroup): Document {
  const leaf = `quantity.__${group.placeId.toHexString()}.__${group.storageId.toHexString()}`;
  return { [`${leaf}.value`]: group.delta, ...Object.fromEntries([...group.lots].map(([hex, delta]) => [`${leaf}.lots.__${hex}`, roundStock(delta)])) };
}

/** The ids (hexadecimal) among some that are not products of the collection. */
async function missingProducts(products: Collection<Document>, ids: readonly ObjectId[]): Promise<Set<string>> {
  const found = await bounded(() => products.find({ _id: { $in: [...ids] } }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
  const existing = new Set(found.map((product) => (product['_id'] as ObjectId).toHexString()));
  return new Set(ids.map((id) => id.toHexString()).filter((id) => !existing.has(id)));
}

/**
 * A stored product as the allocation of tracked products reads it: its tracking, the master data of its lots, its serial numbers and the stock of the given storages (the total and each lot, a stock that is not a finite number is `0`).
 *
 * @param document The product, read with the projection of {@link StockRepository.readTracked}.
 * @param storages The storages whose stock is wanted.
 */
export function trackedProductOf(document: Document, storages: readonly StorageRef[]): TrackedProduct {
  const quantity = isRecord(document['quantity']) ? document['quantity'] : {};
  const finite = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);
  const levels = new Map<string, StorageLevel>(
    storages.map((storage) => {
      const place = quantity[`__${storage.placeId.toHexString()}`];
      const leaf = isRecord(place) ? place[`__${storage.storageId.toHexString()}`] : undefined;
      const lots = isRecord(leaf) && isRecord(leaf['lots']) ? leaf['lots'] : {};
      return [storageKeyOf(storage), { value: isRecord(leaf) ? finite(leaf['value']) : 0, lots: new Map(Object.entries(lots).flatMap(([key, amount]) => (key.startsWith('__') ? [[key.slice(2), finite(amount)] as const] : []))) }];
    }),
  );
  return { id: document['_id'] as ObjectId, tracking: trackingOf(document), lots: lotsOf(document['lots']), serials: serialsOf(document['serials']), levels };
}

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
  const barcode: StockBarcode[] = records(document['barcode']).map((item) => ({ value: item['value'], qtLoad: item['qtLoad'], ...(item['lotId'] instanceof ObjectId ? { lotId: item['lotId'] } : {}) }));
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
    ...(trackingOf(document) === 'none' ? {} : { tracking: trackingOf(document) }),
  };
}

/**
 * Builds the repository over a database accessor: the real one in a request, or the one bound to the session of a transaction (`sessionDatabases`) so every read and write is part of it.
 *
 * @param databases Database accessor.
 * @param options `maxStateRows`: how many rows the state of an origin may have (tests lower it); `now`: the clock (epoch milliseconds) of the dates the reset gives to the serial numbers it puts back and has no movement date for.
 */
export function createStockRepository(databases: Databases, options: { readonly maxStateRows?: number; readonly now?: () => number } = {}): StockRepository {
  const maxStateRows = options.maxStateRows ?? MAX_STATE_ROWS;
  const now = options.now ?? Date.now;
  return {
    readSetup: async (_principal, access) => {
      const group = await bounded(() => databases.common().collection('groups').findOne({ _id: access.groupId }, { projection: { 'settings.warehouse': 1, 'settings.stockTracking': 1, warehouseRules: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      const settings = group?.['settings'];
      const rules = group?.['warehouseRules'];
      return { enabled: isRecord(settings) && settings['warehouse'] === true, rules: isRecord(rules) ? Object.values(rules).filter(isRecord) : [], stockTracking: isRecord(settings) && settings['stockTracking'] === true };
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
              { $unwind: { path: '$records', includeArrayIndex: 'at' } },
              {
                $group: {
                  _id: { placeId: '$placeId', storageId: '$storageId', productId: '$records.product._id', lotId: '$records.lot.id' },
                  companyId: { $first: '$companyId' },
                  value: { $sum: '$records.value' },
                  latest: { $max: { $add: [{ $multiply: ['$origin.seq', ORDER_SPAN] }, '$at'] } },
                  loaded: { $push: { $cond: [{ $gt: ['$records.value', 0] }, '$records.serials', '$$REMOVE'] } },
                  unloaded: { $push: { $cond: [{ $lt: ['$records.value', 0] }, '$records.serials', '$$REMOVE'] } },
                },
              },
              { $limit: maxStateRows + 1 },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      if (rows.length > maxStateRows) {
        throw new Error('An origin of the warehouse has more rows than the stock reads');
      }
      return rows.map((row) => {
        const ids = row['_id'] as { placeId: ObjectId; storageId: ObjectId; productId: ObjectId; lotId?: unknown };
        const serials = netSerials(row['loaded'] as unknown[], row['unloaded'] as unknown[]);
        return {
          placeId: ids.placeId,
          storageId: ids.storageId,
          productId: ids.productId,
          companyId: row['companyId'] as ObjectId,
          value: row['value'] as number,
          ...(ids.lotId instanceof ObjectId ? { lotId: ids.lotId, order: row['latest'] as number } : {}),
          ...(serials.size === 0 ? {} : { serials }),
        };
      });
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
      const groups = additionGroups(rows);
      const result = await products.bulkWrite(
        groups.map((group) => ({ updateOne: { filter: group.lots.size === 0 ? { _id: group.productId } : { _id: group.productId, $and: [...group.lots.keys()].map((hex) => ({ 'lots._id': ObjectId.createFromHexString(hex) })) }, update: { $inc: incrementsOf(group) } } })),
        { ordered: true },
      );
      if (result.matchedCount === groups.length) {
        return new Set();
      }
      // Some product is not there, or a lot it moves was removed: a bulk write counts the matches but does not say which, so the products that exist are read (in the transaction of the caller, where nothing else can remove one meanwhile).
      const missing = await missingProducts(products, groups.map((group) => group.productId));
      if (result.matchedCount !== groups.filter((group) => !missing.has(group.productId.toHexString())).length) {
        throw inconsistentStock('a lot it moves is not in the product');
      }
      return missing;
    },

    readTracked: async (principal, access, ids, storages) => {
      const products = groupDatabaseFor(principal, access, databases).collection('products');
      const found = await bounded(() =>
        products
          .find({ _id: { $in: [...ids] } }, { projection: { tracking: 1, lots: 1, ...Object.fromEntries(storages.map((storage) => [`quantity.__${storage.placeId.toHexString()}.__${storage.storageId.toHexString()}`, 1])) }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      // The serial numbers (up to 300 per product) are read only for the products tracked by serial number: a lot product never needs them.
      const bySerial = found.filter((document) => trackingOf(document) === 'serial').map((document) => document['_id'] as ObjectId);
      const serials = new Map<string, unknown>(
        bySerial.length === 0
          ? []
          : (await bounded(() => products.find({ _id: { $in: bySerial } }, { projection: { serials: 1 }, limit: bySerial.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray())).map((document) => [(document['_id'] as ObjectId).toHexString(), document['serials']]),
      );
      return new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), trackedProductOf({ ...document, serials: serials.get((document['_id'] as ObjectId).toHexString()) }, storages)]));
    },

    // The service has already refused a code that differs only by case or by Unicode form (it judges the lots it read in this snapshot); the filter here is the exact match that guards the write itself.
    createLots: async (principal, access, lots, at) => {
      if (lots.length === 0) {
        return;
      }
      const result = await groupDatabaseFor(principal, access, databases)
        .collection('products')
        .bulkWrite(
          lots.map((entry) => ({ updateOne: { filter: { _id: entry.productId, 'lots.code': { $ne: entry.lot.code }, [`lots.${String(MAX_LOTS - 1)}`]: { $exists: false } }, update: { $push: { lots: entry.lot }, $set: { updateDate: at } } as Document } })),
          { ordered: true },
        );
      if (result.matchedCount !== lots.length) {
        throw inconsistentStock('a lot it creates has a code that is taken, or the product has the most lots');
      }
    },

    writeSerials: async (principal, access, changes, at) => {
      const removals = changes.filter((change) => change.remove.length > 0);
      const additions = changes.filter((change) => change.add.length > 0);
      if (removals.length + additions.length === 0) {
        return;
      }
      const result = await groupDatabaseFor(principal, access, databases)
        .collection('products')
        .bulkWrite(
          [
            ...removals.map((change) => ({ updateOne: { filter: { _id: change.productId }, update: { $pull: { serials: { number: { $in: [...change.remove] }, placeId: change.placeId, storageId: change.storageId } } } as Document } })),
            ...additions.map((change) => ({ updateOne: { filter: { _id: change.productId, 'serials.number': { $nin: [...change.add] } }, update: { $push: { serials: { $each: change.add.map((number) => ({ number, placeId: change.placeId, storageId: change.storageId, insertDate: at })) } } } as Document } })),
          ],
          { ordered: true },
        );
      if (result.matchedCount !== removals.length + additions.length) {
        throw inconsistentStock('a serial number it adds is already in the product');
      }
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
          .find({ ...(after === null ? {} : { _id: { $gt: after } }), [`${leaf}.value`]: { $exists: true } }, { projection: { _id: 1, [`${leaf}.lots`]: 1, 'lots._id': 1, serials: 1 }, sort: { _id: 1 }, limit: Math.min(limit, MAX_RESET_BLOCK), maxTimeMS: RECOMPUTE_MAX_TIME_MS })
          .toArray(),
      );
      if (block.length === 0) {
        return { last: null, count: 0, serialsDropped: 0 };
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
            _id: { product: { $toString: '$records.product._id' }, lot: '$records.lot.id' },
            value: {
              $sum: {
                $cond: [
                  finite('$records.value'),
                  '$records.value',
                  { $cond: [finite('$records.quantity'), { $switch: { branches: [{ case: { $eq: ['$rule.quantity', '+'] }, then: '$records.quantity' }, { case: { $eq: ['$rule.quantity', '-'] }, then: { $multiply: ['$records.quantity', -1] } }], default: 0 } }, 0] },
                ],
              },
            },
            // Only real lists of numbers are collected (the records of the legacy have none, and a malformed one is not counted).
            loaded: { $push: { $cond: [{ $and: [{ $gt: ['$records.value', 0] }, { $isArray: '$records.serials' }] }, '$records.serials', '$$REMOVE'] } },
            unloaded: { $push: { $cond: [{ $and: [{ $lt: ['$records.value', 0] }, { $isArray: '$records.serials' }] }, '$records.serials', '$$REMOVE'] } },
            // The date of the latest movement that loaded serial numbers: the numbers the reset puts back keep it as the date they came in.
            loadedAt: { $max: { $cond: [{ $and: [{ $gt: ['$records.value', 0] }, { $isArray: '$records.serials' }] }, '$date', null] } },
          },
        },
        { $limit: ids.length * RECOMPUTE_GROUPS_PER_PRODUCT + 1 },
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
      if (sums.length > ids.length * RECOMPUTE_GROUPS_PER_PRODUCT) {
        throw new Error('The movements of a storage have more lots than the reset of its stock reads');
      }
      const remaining = new Map<string, { total: number; lots: Map<string, number>; loaded: unknown[]; unloaded: unknown[]; loadedAt: Date | null }>();
      for (const row of sums) {
        const key = row['_id'] as { product: string; lot?: unknown };
        const entry = remaining.get(key.product) ?? { total: 0, lots: new Map<string, number>(), loaded: [], unloaded: [], loadedAt: null };
        entry.total += row['value'] as number;
        if (key.lot instanceof ObjectId) {
          entry.lots.set(key.lot.toHexString(), row['value'] as number);
        }
        entry.loaded.push(...(row['loaded'] as unknown[]));
        entry.unloaded.push(...(row['unloaded'] as unknown[]));
        if (row['loadedAt'] instanceof Date && (entry.loadedAt === null || row['loadedAt'] > entry.loadedAt)) {
          entry.loadedAt = row['loadedAt'];
        }
        remaining.set(key.product, entry);
      }
      let dropped = 0;
      const operations: AnyBulkWriteOperation<Document>[] = [];
      const additions: AnyBulkWriteOperation<Document>[] = [];
      for (const product of block) {
        const id = product['_id'] as ObjectId;
        const sums = remaining.get(id.toHexString());
        const master = new Set((Array.isArray(product['lots']) ? (product['lots'] as unknown[]) : []).flatMap((item) => (isRecord(item) && item['_id'] instanceof ObjectId ? [item['_id'].toHexString()] : [])));
        const held = [...trackedProductOf(product, [{ placeId, storageId }]).levels.get(storageKeyOf({ placeId, storageId }))!.lots.keys()];
        const lots = new Map([...(sums?.lots ?? [])].filter(([hex]) => master.has(hex)));
        const serials = [...netSerials(sums?.loaded ?? [], sums?.unloaded ?? [])].filter(([, count]) => count > 0).map(([number]) => number);
        const stock = serialsOf(product['serials']);
        const inStorage = stock.filter((entry) => entry.placeId.equals(placeId) && entry.storageId.equals(storageId));
        const elsewhere = new Set(stock.filter((entry) => !inStorage.includes(entry)).map((entry) => entry.number));
        const unset = held.filter((hex) => !lots.has(hex)).map((hex) => `${leaf}.lots.__${hex}`);
        operations.push({
          updateOne: {
            filter: { _id: id, [`${leaf}.value`]: { $exists: true } },
            update: {
              $set: { [`${leaf}.value`]: roundStock(sums?.total ?? 0), ...Object.fromEntries([...lots].map(([hex, value]) => [`${leaf}.lots.__${hex}`, roundStock(value)])) },
              ...(unset.length === 0 ? {} : { $unset: Object.fromEntries(unset.map((path) => [path, ''])) }),
              ...(inStorage.length === 0 ? {} : { $pull: { serials: { placeId, storageId } } }),
            } as Document,
          },
        });
        // The numbers that are in stock in another storage are not duplicated, and a product never keeps more than the cap: the excess is not put back and is counted in `serialsDropped` (its total still counts them; an adjustment by serial number puts the list right).
        const fresh = serials.filter((number) => !elsewhere.has(number));
        const added = fresh.slice(0, Math.max(0, MAX_SERIALS - elsewhere.size));
        dropped += fresh.length - added.length;
        if (added.length > 0) {
          const since = sums?.loadedAt ?? new Date(now());
          additions.push({ updateOne: { filter: { _id: id }, update: { $push: { serials: { $each: added.map((number) => ({ number, placeId, storageId, insertDate: since })) } } } as Document } });
        }
      }
      // The values, the lots and the removal of the serial numbers of the storage first, then the serial numbers the remaining movements still hold: one ordered write.
      await db.collection('products').bulkWrite([...operations, ...additions], { ordered: true });
      return { last: ids[ids.length - 1]!, count: ids.length, serialsDropped: dropped };
    },

    insertMovement: async (principal, access, movement) => {
      await groupDatabaseFor(principal, access, databases).collection('warehouse').insertOne({ ...movement });
    },
  };
}
