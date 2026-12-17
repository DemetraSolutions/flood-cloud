import { ObjectId } from 'mongodb';
import type { AnyBulkWriteOperation, Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, escapeRegExp } from '../../shared/http/list.ts';
import { claimLease, releaseLease, renewLease } from '../../shared/jobs/job-lease.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { lotsOf, trackingOf as trackingOfProduct } from '../products/products.tracking.ts';
import { createStockRepository } from '../stock/stock.repository.ts';
import type { TrackedProduct } from '../stock/stock.tracking.ts';
import type { CountAnomaly, CountWrite, FrozenExpected, ProductTracking } from './warehouse-inventory.tracked.ts';

/** The longest a count or an aggregation of the progress of a session may take, in milliseconds. */
const PROGRESS_MAX_TIME_MS = 30_000;

/** The most products the search of a page of lines scans at once: a page that finds fewer than asked still has a cursor. */
export const MAX_SCANNED_PRODUCTS = 2000;

/** The part of a session a read shows (never the lease). */
const PUBLIC_PROJECTION: Document = Object.freeze({ lease: 0 });

/** What a session of inventory is made of when it is created. */
export interface NewInventory {
  readonly _id: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly companyId: ObjectId;
  readonly name: string;
  readonly categoryIds: readonly ObjectId[];
  readonly blind: boolean;
  readonly note: string | null;
  readonly createdBy: ObjectId;
  readonly createdByRole: string;
  readonly createdAt: Date;
}

/** What the confirmation of a session saves when it starts: who asked, the choice about the products not counted and the date of the movements. */
export interface ConfirmationStart {
  readonly uncounted: 'keep' | 'zero';
  readonly requestedBy: ObjectId;
  readonly requestedByRole: string;
  readonly requestedAt: Date;
  /** The date of every movement the confirmation writes. */
  readonly date: Date;
}

/** The progress of a confirmation, saved with every block (in the transaction of the block) and read to resume. */
export interface ConfirmationProgress {
  readonly phase: 'counts' | 'uncounted' | 'done';
  /** The last product of the previous block of the phase, `null` at the start of a phase. */
  readonly cursor: ObjectId | null;
  /** Added to the totals. */
  readonly blocks?: number;
  readonly movements?: number;
  readonly differences?: number;
  readonly skipped?: number;
  /** Added to the counters of the parts of a count that were not applied as counted (`confirmation.anomalies.<code>`). */
  readonly anomalies?: Readonly<Partial<Record<CountAnomaly, number>>>;
}

/** One count of a product, as the confirmation reads it. */
export interface StoredCount {
  readonly id: ObjectId;
  readonly productId: ObjectId;
  readonly countedQuantity: number;
  /** The lots of a product counted by lot (a lot to create has `lotId` `null`). */
  readonly lots?: readonly { readonly lotId: ObjectId | null; readonly code: string; readonly expiry: Date | null; readonly countedQuantity: number }[];
  /** What was counted with no lot, for a product counted by lot. */
  readonly unassigned?: number;
  /** The serial numbers counted, for a product counted by serial number. */
  readonly serials?: readonly string[];
}

/** What the confirmation freezes on a count when it applies it (in the same write that marks it applied), so a confirmed session stays a stable historical document. */
export interface AppliedCount {
  /** The id of the count document. */
  readonly id: ObjectId;
  /** The stock of the storage the difference was computed against; `null` when it was not a number (the product was left out of the correction). */
  readonly expectedQuantity: number | null;
  /** The counted quantity minus the expected one, rounded as the stock rounds it; `null` when the expected quantity is `null`. */
  readonly difference: number | null;
  /** The weighted average cost of the product at that moment (`0` when it has none). */
  readonly unitCost: number;
  /** The lots, the part with no lot and the serial numbers of a tracked product the count was compared with (frozen with the total, step LT4). */
  readonly expected: FrozenExpected;
}

/** The stock of a storage and the cost of a product at one moment. */
export interface ProductSnapshot {
  /** The stock of the storage: `0` for a product that has none, `null` when it is not a number. */
  readonly stock: number | null;
  /** The weighted average cost (`0` when the product has none). */
  readonly unitCost: number;
}

/** A product of the perimeter of a session as a page of lines shows it. */
export interface PerimeterProduct {
  readonly id: ObjectId;
  readonly code: unknown;
  readonly name: unknown;
  readonly measureLoad: unknown;
  /** The stock of the storage: `0` for a product that has none, `null` when it is not a number. */
  readonly stock: number | null;
}

/** A counted product whose count is not its stock. */
export interface StoredDifference {
  readonly productId: ObjectId;
  readonly countedQuantity: number;
  readonly countedAt: Date;
  readonly countedBy: ObjectId;
  readonly product: { readonly code: unknown; readonly name: unknown; readonly measureLoad: unknown };
  /** The stored count as the pipeline joined it (its lots, the part with no lot, the serial numbers and, once applied, what they were compared with). */
  readonly count: Document;
  /** The stock now; `null` when it is not a number (the product is left out of the confirmation). */
  readonly stock: number | null;
  readonly difference: number | null;
  /** The difference at the weighted average cost of the product (`0` when it has none). */
  readonly value: number | null;
}

/** The totals of a session at a glance: counted products and the differences, in number and in value at the weighted average cost. */
export interface DifferenceTotals {
  readonly counted: number;
  readonly withDifference: number;
  readonly increaseValue: number;
  readonly decreaseValue: number;
}

/** The figures of a session that a confirmation saves when it ends, so the detail of a confirmed session does not count them again. */
export interface ConfirmedFigures {
  /** How many products the perimeter had; `null` when the count took too long. */
  readonly perimeter: number | null;
  /** How many products had a count. */
  readonly counted: number;
  /** The sum of the positive differences at the cost frozen on the counts (`0` when there are none). */
  readonly increaseValue: number;
  /** The sum of the negative differences at the cost frozen on the counts (`0` when there are none). */
  readonly decreaseValue: number;
}

/** The sessions of inventory, their counts and the products they are about, as the module sees them. Every read and write is scoped to the group of the verified access. */
export interface InventoryRepository {
  /** Inserts a session that is `open`; `false` when the storage has an active one already (the unique index on `(placeId, storageId)` while `active`). */
  insert(principal: ScopeHolder, access: GroupAccess, inventory: NewInventory): Promise<boolean>;
  findOne(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /** The session with its lease, for the executor of the confirmation. */
  findForRun(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  list(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /** Whether the storage has a session that is open or being confirmed. */
  hasActive(principal: ScopeHolder, access: GroupAccess, storage: { readonly placeId: ObjectId; readonly storageId: ObjectId }): Promise<boolean>;
  /**
   * Moves a session from `open` to `confirming`, only if it is open **and still has the `updatedAt` and the revision of the counts the caller read with the tag**: a count written in the meantime moved them (the revision also catches two writes in the same millisecond), so the
   * confirmation must not go on with a tag that no longer describes the session.
   *
   * @param expected The `updatedAt` and the revision of the counts of the session as they were read (`null` when it had none).
   * @returns `false` when the session is not open or was touched since.
   */
  beginConfirmation(principal: ScopeHolder, access: GroupAccess, id: ObjectId, start: ConfirmationStart, expected: { readonly updatedAt: Date | null; readonly revision: number | null }): Promise<boolean>;
  /** Moves a `failed` session back to `confirming` (a new confirmation): the failures are cleared, the phase, the cursor and the counts already applied stay, so nothing is applied twice; `false` when it is not `failed`. */
  resumeConfirmation(principal: ScopeHolder, access: GroupAccess, id: ObjectId, at: Date): Promise<boolean>;
  /**
   * Counts a failed attempt of the executor that holds the lease and gives the lease back; from `maxAttempts` consecutive failures (the counter is cleared by every block that works) the session goes to `failed` (it stays `active`: the storage is still taken) with the generic error `internal`.
   *
   * @returns The failures counted, or `null` when the executor no longer holds the lease.
   */
  recordFailure(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, maxAttempts: number, at: Date): Promise<number | null>;
  /** Cancels a session, only if it is open or failed (the corrections a failed confirmation already wrote stay: they are movements like any other); `false` when it is not. The storage is free again. */
  cancel(principal: ScopeHolder, access: GroupAccess, id: ObjectId, by: ObjectId, at: Date): Promise<boolean>;
  /** Writes the counts of a block: touches the session (only if it is open: `false` when it is not, so the caller aborts its transaction), then upserts the counts with a value and deletes the ones that are taken away. */
  writeCounts(principal: ScopeHolder, access: GroupAccess, id: ObjectId, counts: readonly CountWrite[], by: ObjectId, at: Date): Promise<boolean>;
  /** The tracking and the master data of the lots of some products (a product that is not there is missing): what the validation of the counts needs, in one read. */
  trackingOf(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, ProductTracking>>;
  /** The products as the stock reads them for the storage of a session (tracking, lots with their stock and serial numbers): the tracked part of a page of lines or differences. */
  trackedOf(principal: ScopeHolder, access: GroupAccess, session: Document, ids: readonly ObjectId[]): Promise<Map<string, TrackedProduct>>;
  /** Which of the products are in the perimeter of the session (kept in stock, not in the trash, in its categories). */
  productsInPerimeter(principal: ScopeHolder, access: GroupAccess, session: Document, ids: readonly ObjectId[]): Promise<Set<string>>;
  /** The next products of the perimeter after `after` in the order of their ids (at most `limit`), with the text filter if any; `scanned` is how many it looked at. */
  productsPage(principal: ScopeHolder, access: GroupAccess, session: Document, after: ObjectId | null, limit: number, text: string | null): Promise<PerimeterProduct[]>;
  /** The products of the perimeter by id (the ones that are in it), in the view a page of lines shows. */
  productsByIds(principal: ScopeHolder, access: GroupAccess, session: Document, ids: readonly ObjectId[]): Promise<PerimeterProduct[]>;
  countPerimeter(principal: ScopeHolder, access: GroupAccess, session: Document): Promise<number | null>;
  /** Which of the categories exist in the group (not in the trash). */
  existingCategories(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Set<string>>;
  /** How many products a session has a count for. */
  countCounts(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<number>;
  /** The counts of some products of a session. */
  countsFor(principal: ScopeHolder, access: GroupAccess, id: ObjectId, productIds: readonly ObjectId[]): Promise<Map<string, Document>>;
  /** The next counts of a session after a product, in the order of the products (at most `limit`). */
  countsPage(principal: ScopeHolder, access: GroupAccess, id: ObjectId, after: ObjectId | null, limit: number): Promise<Document[]>;
  /** The differences of a session after a product (all the counted products whose count is not the stock), at most `limit`; with `limit` `null` none are listed. */
  differences(principal: ScopeHolder, access: GroupAccess, session: Document, after: ObjectId | null, limit: number): Promise<StoredDifference[]>;
  /** The totals of the differences of a session, against the stock now. */
  totals(principal: ScopeHolder, access: GroupAccess, session: Document): Promise<DifferenceTotals>;
  /** The totals of the differences the confirmation froze on the counts of a session (the ones applied); a count without the frozen figures (a session confirmed before they existed) is a difference of unknown size and adds no value. */
  frozenTotals(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<DifferenceTotals>;
  /** The stock of a storage and the cost of some products at this moment: one read for the whole block (inside the transaction of the block, the same snapshot the correction reads). A product that is not there reads as no stock and no cost; the map has an entry for every id asked. */
  snapshotOf(principal: ScopeHolder, access: GroupAccess, session: Document, ids: readonly ObjectId[]): Promise<Map<string, ProductSnapshot>>;
  claim(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, leaseMs: number): Promise<Document | null>;
  renew(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, leaseMs: number): Promise<boolean>;
  release(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string): Promise<void>;
  /**
   * The next block of the counts the confirmation has not applied yet, in the order of the products (at most `limit`): the ones **after** the last product of the previous block (the cursor the progress saves), so the counts already applied are never read again; and still only the ones with no `appliedAt`,
   * so a count that was applied is never applied twice, also when the cursor was lost (a confirmation that started before the cursor was saved starts from the first count).
   *
   * @param after The last product of the previous block, `null` at the start.
   */
  nextCounts(principal: ScopeHolder, access: GroupAccess, id: ObjectId, after: ObjectId | null, limit: number): Promise<StoredCount[]>;
  /** Marks counts as applied by a block of the confirmation and freezes on each the expected quantity, the difference and the cost it was applied with: one write for the whole block. */
  markApplied(principal: ScopeHolder, access: GroupAccess, applied: readonly AppliedCount[], at: Date, block: number): Promise<void>;
  /** Saves the progress of the confirmation (adds to its totals), only if `owner` holds the lease: `false` when it does not (the caller aborts its transaction). */
  saveProgress(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, progress: ConfirmationProgress): Promise<boolean>;
  /** The ids of the movements the confirmation wrote (up to `limit`, oldest first: the order the index `(floodCloud.inventory.id, date, _id)` is read backwards in, with no sort in memory) and how many there are. */
  movementsOf(principal: ScopeHolder, access: GroupAccess, id: ObjectId, limit: number): Promise<{ readonly ids: ObjectId[]; readonly count: number }>;
  /**
   * Ends the confirmation: `confirmed`, the storage is free, the lease is given back; only if `owner` holds the lease. The figures a read of the detail would count again at every `GET` are saved in the confirmation, so a confirmed session never counts them again.
   *
   * @param saved How many products the perimeter of the session had and how many counts it had at the end (`perimeter` is `null` when the count of the perimeter took too long: the detail then counts it live).
   */
  confirm(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, at: Date, saved: ConfirmedFigures): Promise<boolean>;
}

/** `E11000`: a document with the same key exists already. */
const DUPLICATE_KEY = 11000;

/**
 * The filter of the products a session counts: kept in stock, not a service, not in the trash and, when the session names categories, in one of them (the category ids are stored as ids or as the text the legacy wrote).
 *
 * @param session The stored session.
 */
export function perimeterFilter(session: Document): Filter<Document> {
  const categories = session['categoryIds'] as ObjectId[];
  return { trash: { $ne: true }, type: { $ne: 'service' }, 'availability.warehouse': true, ...(categories.length === 0 ? {} : { categories: { $in: categories.flatMap((id) => [id, id.toHexString()]) } }) };
}

/** The counts of a tracked product counted in detail (by lot, with the part with no lot, or by serial number): they are listed among the differences whatever their total, because the lots or the numbers can differ while the total does not (the service drops the ones that do not). */
const DETAILED_COUNT: Document[] = [{ lots: { $exists: true } }, { unassigned: { $exists: true } }, { serials: { $exists: true } }];

const leafOf = (session: Document): string => ['quantity', `__${(session['placeId'] as ObjectId).toHexString()}`, `__${(session['storageId'] as ObjectId).toHexString()}`, 'value'].join('.');

/** The text filter of a search of products: the code (prefix), a barcode (exact) or any language of the name (contains), all case-insensitive and literal. */
function textFilter(text: string): Filter<Document> {
  const escaped = escapeRegExp(text);
  return { $or: [{ code: { $regex: `^${escaped}`, $options: 'i' } }, { 'barcode.value': text }, { $expr: { $gt: [{ $size: { $filter: { input: { $objectToArray: { $cond: [{ $eq: [{ $type: '$name' }, 'object'] }, '$name', {}] } }, as: 'entry', cond: { $regexMatch: { input: { $toString: '$$entry.v' }, regex: escaped, options: 'i' } } } } }, 0] } }] };
}

const stockOf = (document: Document, leaf: string): number | null => {
  const value = leaf.split('.').reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Document)[key] : undefined), document);
  return value === undefined ? 0 : typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const productOf = (document: Document, leaf: string): PerimeterProduct => ({ id: document['_id'] as ObjectId, code: document['code'], name: document['name'], measureLoad: document['measureLoad'], stock: stockOf(document, leaf) });

/**
 * The pipeline that joins the counts of a session to the stock and the weighted average cost of their products: the difference rounded as the stock rounds it, and its value. A product that is gone from the group is left out; a stock that is not a number gives a `null` difference.
 */
function differencesPipeline(session: Document, after: ObjectId | null, onlyDifferent: boolean): Document[] {
  const leaf = leafOf(session);
  return [
    { $match: { inventoryId: session['_id'], ...(after === null ? {} : { productId: { $gt: after } }) } },
    { $sort: { productId: 1 } },
    { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', pipeline: [{ $project: { code: 1, name: 1, measureLoad: 1, stock: `$${leaf}`, cost: '$lastAveragePrice.total.weightedAveragePrice' } }], as: 'product' } },
    { $unwind: '$product' },
    { $addFields: { stock: { $cond: [{ $eq: [{ $type: '$product.stock' }, 'missing'] }, 0, { $cond: [{ $and: [{ $isNumber: '$product.stock' }, { $gt: ['$product.stock', -1e308] }, { $lt: ['$product.stock', 1e308] }] }, '$product.stock', null] }] } } },
    { $addFields: { difference: { $cond: [{ $eq: ['$stock', null] }, null, { $round: [{ $subtract: ['$countedQuantity', '$stock'] }, 6] }] } } },
    { $addFields: { value: { $cond: [{ $eq: ['$difference', null] }, null, { $multiply: ['$difference', { $cond: [{ $and: [{ $isNumber: '$product.cost' }, { $gt: ['$product.cost', -1e308] }, { $lt: ['$product.cost', 1e308] }] }, '$product.cost', 0] }] }] } } },
    ...(onlyDifferent ? [{ $match: { $or: [{ difference: null }, { difference: { $ne: 0 } }, ...DETAILED_COUNT] } }] : []),
  ];
}

/** A number that is a usable cost, `0` otherwise. */
const costOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * The pipeline of a **confirmed** session: the same rows as {@link differencesPipeline}, but the stock, the difference and the value are the ones frozen on the counts when they were applied (never the stock now). A count without them (a session confirmed before they were
 * frozen, or a count that was not applied) has `null` stock, difference and value, never an invented number.
 */
function frozenPipeline(after: ObjectId | null, id: ObjectId, onlyDifferent: boolean, withProduct: boolean): Document[] {
  return [
    { $match: { inventoryId: id, ...(after === null ? {} : { productId: { $gt: after } }) } },
    { $sort: { productId: 1 } },
    ...(withProduct ? [{ $lookup: { from: 'products', localField: 'productId', foreignField: '_id', pipeline: [{ $project: { code: 1, name: 1, measureLoad: 1 } }], as: 'product' } }, { $unwind: '$product' }] : []),
    { $addFields: { stock: { $ifNull: ['$expectedQuantity', null] }, difference: { $ifNull: ['$difference', null] } } },
    { $addFields: { value: { $cond: [{ $eq: ['$difference', null] }, null, { $multiply: ['$difference', { $ifNull: ['$unitCost', 0] }] }] } } },
    ...(onlyDifferent ? [{ $match: { $or: [{ difference: null }, { difference: { $ne: 0 } }, ...DETAILED_COUNT] } }] : []),
  ];
}

/** The `$group` stage of the totals of a pipeline that ends with `difference` and `value`. */
const TOTALS_STAGE: Document = { $group: { _id: null, counted: { $sum: 1 }, withDifference: { $sum: { $cond: [{ $or: [{ $eq: ['$difference', null] }, { $ne: ['$difference', 0] }] }, 1, 0] } }, increaseValue: { $sum: { $cond: [{ $gt: ['$value', 0] }, '$value', 0] } }, decreaseValue: { $sum: { $cond: [{ $lt: ['$value', 0] }, '$value', 0] } } } };

const totalsOf = (row: Document | undefined): DifferenceTotals => (row === undefined ? { counted: 0, withDifference: 0, increaseValue: 0, decreaseValue: 0 } : { counted: row['counted'] as number, withDifference: row['withDifference'] as number, increaseValue: row['increaseValue'] as number, decreaseValue: row['decreaseValue'] as number });

/**
 * Builds the repository of the inventory over a database accessor: the real one in a request, or the one bound to the session of a transaction (`sessionDatabases`) so every read and write is part of it.
 *
 * @param databases Database accessor.
 */
export function createInventoryRepository(databases: Databases): InventoryRepository {
  // The reader of the stock the tracked lines are read with: made once, not at every call.
  const stock = createStockRepository(databases);
  const db = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases);
  const sessions = (principal: ScopeHolder, access: GroupAccess) => db(principal, access).collection('warehouse_inventories');
  const counts = (principal: ScopeHolder, access: GroupAccess) => db(principal, access).collection('warehouse_inventory_counts');
  const products = (principal: ScopeHolder, access: GroupAccess) => db(principal, access).collection('products');
  return {
    insert: async (principal, access, inventory) => {
      try {
        await sessions(principal, access).insertOne({ ...inventory, categoryIds: [...inventory.categoryIds], v: 1, active: true, state: 'open', confirmation: null, updatedAt: inventory.createdAt, lease: null });
        return true;
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === DUPLICATE_KEY) {
          return false;
        }
        throw error;
      }
    },

    findOne: (principal, access, filter) => bounded(() => sessions(principal, access).findOne(filter, { projection: { ...PUBLIC_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    findForRun: (principal, access, id) => bounded(() => sessions(principal, access).findOne({ _id: id }, { maxTimeMS: LIST_MAX_TIME_MS })),

    list: (principal, access, filter, limit) => bounded(() => sessions(principal, access).find(filter, { projection: { ...PUBLIC_PROJECTION }, sort: { _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    hasActive: async (principal, access, storage) => (await bounded(() => sessions(principal, access).findOne({ placeId: storage.placeId, storageId: storage.storageId, active: true }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS }))) !== null,

    beginConfirmation: async (principal, access, id, start, expected) =>
      (await sessions(principal, access).updateOne({ _id: id, state: 'open', updatedAt: expected.updatedAt, countsRevision: expected.revision }, { $set: { state: 'confirming', confirmation: { ...start, phase: 'counts', cursor: null, blocks: 0, movements: 0, differences: 0, skipped: 0 }, updatedAt: start.requestedAt } })).matchedCount === 1,

    resumeConfirmation: async (principal, access, id, at) =>
      (await sessions(principal, access).updateOne({ _id: id, state: 'failed' }, { $set: { state: 'confirming', 'confirmation.failures': 0, 'confirmation.error': null, lease: null, updatedAt: at } })).matchedCount === 1,

    recordFailure: async (principal, access, id, owner, maxAttempts, at) => {
      const after = await sessions(principal, access).findOneAndUpdate(
        { _id: id, 'lease.owner': owner, state: 'confirming' },
        [
          { $set: { 'confirmation.failures': { $add: [{ $ifNull: ['$confirmation.failures', 0] }, 1] }, updatedAt: at, lease: null } },
          { $set: { state: { $cond: [{ $gte: ['$confirmation.failures', maxAttempts] }, 'failed', 'confirming'] }, 'confirmation.error': { $cond: [{ $gte: ['$confirmation.failures', maxAttempts] }, { code: 'internal' }, null] } } },
        ],
        { returnDocument: 'after', projection: { confirmation: 1 }, maxTimeMS: LIST_MAX_TIME_MS },
      );
      return after === null ? null : ((after['confirmation'] as Document)['failures'] as number);
    },

    cancel: async (principal, access, id, by, at) => (await sessions(principal, access).updateOne({ _id: id, state: { $in: ['open', 'failed'] } }, { $set: { state: 'canceled', canceledAt: at, canceledBy: by, updatedAt: at }, $unset: { active: '' } })).matchedCount === 1,

    writeCounts: async (principal, access, id, items, by, at) => {
      if ((await sessions(principal, access).updateOne({ _id: id, state: 'open' }, { $set: { updatedAt: at }, $inc: { countsRevision: 1 } })).matchedCount !== 1) {
        return false;
      }
      const operations: AnyBulkWriteOperation<Document>[] = items.map((item) => {
        if (item.countedQuantity === null) {
          return { deleteOne: { filter: { inventoryId: id, productId: item.productId } } };
        }
        // A count replaces the previous one whole: what it does not name (lots, the part with no lot, serial numbers) is taken away.
        const named = { ...(item.lots === undefined ? {} : { lots: item.lots.map((lot) => ({ ...lot })) }), ...(item.unassigned === undefined ? {} : { unassigned: item.unassigned }), ...(item.serials === undefined ? {} : { serials: [...item.serials] }) };
        // A count never names both lots and serial numbers (the schema refuses it), so there is always something to take away.
        const dropped = Object.fromEntries(['lots', 'unassigned', 'serials'].filter((field) => !(field in named)).map((field) => [field, '']));
        return {
          updateOne: {
            filter: { inventoryId: id, productId: item.productId },
            update: { $set: { countedQuantity: item.countedQuantity, countedAt: at, countedBy: by, ...named }, $unset: dropped },
            upsert: true,
          },
        };
      });
      await counts(principal, access).bulkWrite(operations, { ordered: false });
      return true;
    },

    trackingOf: async (principal, access, ids) => {
      const found = await bounded(() => products(principal, access).find({ _id: { $in: [...ids] } }, { projection: { tracking: 1, lots: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Map(found.map((product) => [(product['_id'] as ObjectId).toHexString(), { tracking: trackingOfProduct(product), lots: lotsOf(product['lots']) }]));
    },

    trackedOf: (principal, access, session, ids) => stock.readTracked(principal, access, ids, [{ placeId: session['placeId'] as ObjectId, storageId: session['storageId'] as ObjectId }]),

    productsInPerimeter: async (principal, access, session, ids) => {
      const found = await bounded(() => products(principal, access).find({ $and: [perimeterFilter(session), { _id: { $in: [...ids] } }] }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Set(found.map((product) => (product['_id'] as ObjectId).toHexString()));
    },

    productsPage: async (principal, access, session, after, limit, text) => {
      const leaf = leafOf(session);
      const found = await bounded(() =>
        products(principal, access)
          .find({ $and: [perimeterFilter(session), ...(after === null ? [] : [{ _id: { $gt: after } }]), ...(text === null ? [] : [textFilter(text)])] }, { projection: { code: 1, name: 1, measureLoad: 1, [leaf]: 1 }, sort: { _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((product) => productOf(product, leaf));
    },

    productsByIds: async (principal, access, session, ids) => {
      const leaf = leafOf(session);
      const found = await bounded(() => products(principal, access).find({ $and: [perimeterFilter(session), { _id: { $in: [...ids] } }] }, { projection: { code: 1, name: 1, measureLoad: 1, [leaf]: 1 }, sort: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return found.map((product) => productOf(product, leaf));
    },

    countPerimeter: async (principal, access, session) => {
      try {
        return await products(principal, access).countDocuments(perimeterFilter(session), { maxTimeMS: PROGRESS_MAX_TIME_MS });
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 50) {
          return null;
        }
        throw error;
      }
    },

    existingCategories: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Set();
      }
      const found = await bounded(() => db(principal, access).collection('products_categories').find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Set(found.map((category) => (category['_id'] as ObjectId).toHexString()));
    },

    countCounts: (principal, access, id) => bounded(() => counts(principal, access).countDocuments({ inventoryId: id }, { maxTimeMS: LIST_MAX_TIME_MS })),

    countsFor: async (principal, access, id, productIds) => {
      const found = await bounded(() => counts(principal, access).find({ inventoryId: id, productId: { $in: [...productIds] } }, { limit: productIds.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Map(found.map((count) => [(count['productId'] as ObjectId).toHexString(), count]));
    },

    countsPage: (principal, access, id, after, limit) =>
      bounded(() => counts(principal, access).find({ inventoryId: id, ...(after === null ? {} : { productId: { $gt: after } }) }, { sort: { productId: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    differences: async (principal, access, session, after, limit) => {
      const pipeline = session['state'] === 'confirmed' ? frozenPipeline(after, session['_id'] as ObjectId, true, true) : differencesPipeline(session, after, true);
      const rows = await bounded(() => counts(principal, access).aggregate([...pipeline, { $limit: limit }], { maxTimeMS: PROGRESS_MAX_TIME_MS }).toArray());
      return rows.map((row) => ({
        productId: row['productId'] as ObjectId,
        countedQuantity: row['countedQuantity'] as number,
        countedAt: row['countedAt'] as Date,
        countedBy: row['countedBy'] as ObjectId,
        product: { code: row['product'].code, name: row['product'].name, measureLoad: row['product'].measureLoad },
        count: Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'product')),
        stock: row['stock'] as number | null,
        difference: row['difference'] as number | null,
        value: row['value'] as number | null,
      }));
    },

    totals: async (principal, access, session) => {
      const [row] = await bounded(() => counts(principal, access).aggregate([...differencesPipeline(session, null, false), TOTALS_STAGE], { maxTimeMS: PROGRESS_MAX_TIME_MS }).toArray());
      return totalsOf(row);
    },

    frozenTotals: async (principal, access, id) => {
      const [row] = await bounded(() => counts(principal, access).aggregate([...frozenPipeline(null, id, false, false), TOTALS_STAGE], { maxTimeMS: PROGRESS_MAX_TIME_MS }).toArray());
      return totalsOf(row);
    },

    snapshotOf: async (principal, access, session, ids) => {
      const leaf = leafOf(session);
      const found = await bounded(() => products(principal, access).find({ _id: { $in: [...ids] } }, { projection: { [leaf]: 1, 'lastAveragePrice.total.weightedAveragePrice': 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      const seen = new Map<string, ProductSnapshot>(found.map((product) => [(product['_id'] as ObjectId).toHexString(), { stock: stockOf(product, leaf), unitCost: costOf(((product['lastAveragePrice'] as Document | undefined)?.['total'] as Document | undefined)?.['weightedAveragePrice']) }]));
      // The correction reads a product that is not there as one with no stock: so does the snapshot, and it always has an entry for every id asked.
      return new Map(ids.map((id) => [id.toHexString(), seen.get(id.toHexString()) ?? { stock: 0, unitCost: 0 }]));
    },

    claim: (principal, access, id, owner, leaseMs) => claimLease(sessions(principal, access), { _id: id, state: 'confirming' }, owner, leaseMs),

    renew: (principal, access, id, owner, leaseMs) => renewLease(sessions(principal, access), id, owner, leaseMs),

    release: (principal, access, id, owner) => releaseLease(sessions(principal, access), id, owner),

    nextCounts: async (principal, access, id, after, limit) => {
      const found = await bounded(() => counts(principal, access).find({ inventoryId: id, ...(after === null ? {} : { productId: { $gt: after } }), appliedAt: { $exists: false } }, { projection: { productId: 1, countedQuantity: 1, lots: 1, unassigned: 1, serials: 1 }, sort: { productId: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return found.map((count) => ({
        id: count['_id'] as ObjectId,
        productId: count['productId'] as ObjectId,
        countedQuantity: count['countedQuantity'] as number,
        ...(Array.isArray(count['lots']) ? { lots: count['lots'] as NonNullable<StoredCount['lots']> } : {}),
        ...(typeof count['unassigned'] === 'number' ? { unassigned: count['unassigned'] } : {}),
        ...(Array.isArray(count['serials']) ? { serials: count['serials'] as string[] } : {}),
      }));
    },

    markApplied: async (principal, access, applied, at, block) => {
      if (applied.length > 0) {
        await counts(principal, access).bulkWrite(
          applied.map((count) => ({ updateOne: { filter: { _id: count.id }, update: { $set: { appliedAt: at, appliedBlock: block, expectedQuantity: count.expectedQuantity, difference: count.difference, unitCost: count.unitCost, ...count.expected } } } })),
          { ordered: false },
        );
      }
    },

    saveProgress: async (principal, access, id, owner, progress) => {
      const { blocks = 0, movements = 0, differences = 0, skipped = 0, anomalies = {}, phase, cursor } = progress;
      return (
        (await sessions(principal, access).updateOne({ _id: id, 'lease.owner': owner, state: 'confirming' }, { $set: { 'confirmation.phase': phase, 'confirmation.cursor': cursor, 'confirmation.failures': 0, updatedAt: new Date() }, $inc: { 'confirmation.blocks': blocks, 'confirmation.movements': movements, 'confirmation.differences': differences, 'confirmation.skipped': skipped, ...Object.fromEntries(Object.entries(anomalies).map(([code, count]) => [`confirmation.anomalies.${code}`, count])) } })).matchedCount === 1
      );
    },

    movementsOf: async (principal, access, id, limit) => {
      const movements = db(principal, access).collection('warehouse');
      const [found, count] = await bounded(() => Promise.all([movements.find({ 'floodCloud.inventory.id': id }, { projection: { _id: 1 }, sort: { date: 1, _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray(), movements.countDocuments({ 'floodCloud.inventory.id': id }, { maxTimeMS: LIST_MAX_TIME_MS })]));
      return { ids: found.map((movement) => movement['_id'] as ObjectId), count };
    },

    confirm: async (principal, access, id, owner, at, saved) =>
      (await sessions(principal, access).updateOne({ _id: id, 'lease.owner': owner, state: 'confirming' }, { $set: { state: 'confirmed', 'confirmation.phase': 'done', 'confirmation.finishedAt': at, 'confirmation.perimeter': saved.perimeter, 'confirmation.counted': saved.counted, 'confirmation.increaseValue': saved.increaseValue, 'confirmation.decreaseValue': saved.decreaseValue, updatedAt: at, lease: null }, $unset: { active: '' } })).matchedCount === 1,
  };
}

