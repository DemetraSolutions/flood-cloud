import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { MAX_LOTS } from '../products/products.tracking.ts';
import type { StoredLot, Tracking } from '../products/products.tracking.ts';
import { storageKeyOf } from '../stock/stock.repository.ts';
import type { StorageRef } from '../stock/stock.repository.ts';
import { roundStock } from '../stock/stock.resolve.ts';
import { MAX_STOCK_LINES } from '../stock/stock.service.ts';
import { MAX_SERIALS, consumptionOrder } from '../stock/stock.tracking.ts';
import type { TrackedProduct } from '../stock/stock.tracking.ts';
import { MAX_ALLOCATIONS } from './warehouse.tracking.ts';
import type { CorrectionLine } from './warehouse.operations.ts';

/**
 * Lots and serial numbers in the inventory (step LT4, D-42): the pure rules that judge a count against the product, show the stock a count is compared with, freeze it when the count is applied and turn a count into the correction the stock service writes. Nothing here touches the
 * database: the repository reads the products and the service and the job call these functions.
 *
 * @module
 */

/** What the validation of a count needs of a product: its tracking and the master data of its lots. */
export interface ProductTracking {
  readonly tracking: Tracking;
  readonly lots: readonly StoredLot[];
}

/** A lot of the count of a product, as it is saved: `lotId` is `null` for a lot the confirmation will create. */
export interface StoredCountLot {
  readonly lotId: ObjectId | null;
  readonly code: string;
  readonly expiry: Date | null;
  readonly countedQuantity: number;
}

/** A count as the repository writes it: the total and, for a tracked product counted in detail, its lots and the part with no lot or its serial numbers. */
export interface CountWrite {
  readonly productId: ObjectId;
  /** `null` takes the count away. */
  readonly countedQuantity: number | null;
  readonly lots?: readonly StoredCountLot[];
  readonly unassigned?: number;
  readonly serials?: readonly string[];
}

/** A count of the request, as the schema validated it. */
export interface CountItem {
  readonly productId: ObjectId;
  readonly countedQuantity?: number | null | undefined;
  readonly lots?: readonly { readonly lotId?: ObjectId | undefined; readonly newLot?: { readonly code: string; readonly expiry?: Date | null | undefined } | undefined; readonly countedQuantity: number }[] | undefined;
  readonly unassigned?: number | undefined;
  readonly serials?: readonly string[] | undefined;
}

/**
 * Judges the count of a product against the product (the validation that needs the database): a count of lots, of the part with no lot or of serial numbers for a product that is not tracked (`notTracked`); for a product tracked by lot a lot that is not one of the product (`lotUnknown`), a code
 * of a new lot that the product has (`lotCodeTaken`), a new lot without an expiry date for a product with expiry dates (`expiryRequired`) and a total that is not the sum of the lots and the part with no lot (`countMismatch`); for a product tracked by serial number no numbers (`serialsRequired`)
 * and a total that is not the number of the numbers (`serialQuantity`). A product tracked by lot may still be counted by its total alone.
 *
 * @param item The count.
 * @param product What is known of the product (`undefined` or tracking `none` for a product that is not tracked).
 * @param prefix The prefix of the field names of the count in the request (`counts.3.`).
 * @returns The problems (none when the count is fine) and the count to write (`null` when there are problems).
 */
export function judgeCount(item: CountItem, product: ProductTracking | undefined, prefix: string): { readonly problems: ErrorDetail[]; readonly write: CountWrite | null } {
  const at = (field: string, issue: string): { problems: ErrorDetail[]; write: null } => ({ problems: [{ field: `${prefix}${field}`, issue }], write: null });
  if (item.countedQuantity === null) {
    return { problems: [], write: { productId: item.productId, countedQuantity: null } };
  }
  const tracking = product?.tracking ?? 'none';
  const named = item.lots !== undefined ? 'lots' : item.unassigned !== undefined ? 'unassigned' : item.serials !== undefined ? 'serials' : null;
  if (tracking === 'none') {
    // The schema guarantees a count that names nothing has a quantity.
    return named === null ? { problems: [], write: { productId: item.productId, countedQuantity: item.countedQuantity! } } : at(named, 'notTracked');
  }
  if (tracking === 'serial') {
    if (item.lots !== undefined || item.unassigned !== undefined) {
      return at(item.lots !== undefined ? 'lots' : 'unassigned', 'notTracked');
    }
    if (item.serials === undefined) {
      return at('serials', 'serialsRequired');
    }
    if (item.countedQuantity !== undefined && item.countedQuantity !== item.serials.length) {
      return at('countedQuantity', 'serialQuantity');
    }
    return { problems: [], write: { productId: item.productId, countedQuantity: item.serials.length, serials: [...item.serials] } };
  }
  if (item.serials !== undefined) {
    return at('serials', 'notTracked');
  }
  if (item.lots === undefined && item.unassigned === undefined) {
    return { problems: [], write: { productId: item.productId, countedQuantity: item.countedQuantity! } };
  }
  const known = new Map(product!.lots.map((lot) => [lot.id.toHexString(), lot]));
  const codes = new Set(product!.lots.map((lot) => lot.code.normalize('NFC').toLowerCase()));
  const problems: ErrorDetail[] = [];
  const lots: StoredCountLot[] = [];
  (item.lots ?? []).forEach((lot, index) => {
    const where = `${prefix}lots.${String(index)}`;
    if (lot.lotId !== undefined) {
      const stored = known.get(lot.lotId.toHexString());
      if (stored === undefined) {
        problems.push({ field: `${where}.lotId`, issue: 'lotUnknown' });
      } else {
        lots.push({ lotId: stored.id, code: stored.code, expiry: stored.expiry, countedQuantity: lot.countedQuantity });
      }
      return;
    }
    const created = lot.newLot!;
    if (codes.has(created.code.normalize('NFC').toLowerCase())) {
      problems.push({ field: `${where}.newLot.code`, issue: 'lotCodeTaken' });
    } else if (tracking === 'lotExpiry' && (created.expiry === undefined || created.expiry === null)) {
      problems.push({ field: `${where}.newLot.expiry`, issue: 'expiryRequired' });
    } else {
      lots.push({ lotId: null, code: created.code, expiry: created.expiry ?? null, countedQuantity: lot.countedQuantity });
    }
  });
  const total = roundStock(lots.reduce((sum, lot) => sum + lot.countedQuantity, 0) + (item.unassigned ?? 0));
  if (problems.length === 0 && item.countedQuantity !== undefined && roundStock(item.countedQuantity) !== total) {
    problems.push({ field: `${prefix}countedQuantity`, issue: 'countMismatch' });
  }
  return problems.length > 0 ? { problems, write: null } : { problems, write: { productId: item.productId, countedQuantity: total, lots, unassigned: item.unassigned ?? 0 } };
}

/** The serial numbers of a tracked product that are in one storage. */
const serialsIn = (view: TrackedProduct, storage: StorageRef): string[] => view.serials.filter((serial) => serial.placeId.equals(storage.placeId) && serial.storageId.equals(storage.storageId)).map((serial) => serial.number);

/**
 * Judges the count of a group that does not track lots and serial numbers: only the total is allowed, and a count that names lots, the part with no lot or serial numbers is refused (`notAllowed`).
 *
 * @param item The count.
 * @param prefix The prefix of the field names of the count in the request.
 * @returns The problems and the count to write (`null` when there are problems).
 */
export function judgeUntracked(item: CountItem, prefix: string): { readonly problems: ErrorDetail[]; readonly write: CountWrite | null } {
  const named = item.lots !== undefined ? 'lots' : item.unassigned !== undefined ? 'unassigned' : item.serials !== undefined ? 'serials' : null;
  // The schema guarantees a count that names nothing has a quantity (a number or `null`).
  return named === null ? { problems: [], write: { productId: item.productId, countedQuantity: item.countedQuantity! } } : { problems: [{ field: `${prefix}${named}`, issue: 'notAllowed' }], write: null };
}

/** The stock of a storage of a lot product: the leaf of each lot, the part with no lot (the total less the lots, a leaf of a lot that is not in the master data included) and the total. */
function levelOf(view: TrackedProduct, storage: StorageRef): { readonly value: number; readonly lots: ReadonlyMap<string, number>; readonly unassigned: number } {
  const level = view.levels.get(storageKeyOf(storage))!;
  return { value: level.value, lots: level.lots, unassigned: roundStock(level.value - [...level.lots.values()].reduce((sum, quantity) => sum + quantity, 0)) };
}

/** What the confirmation freezes on a count of a tracked product when it applies it: the stock of each lot, the part with no lot and the serial numbers it was compared with. */
export interface FrozenExpected {
  readonly expectedLots?: readonly { readonly lotId: ObjectId; readonly code: string; readonly expiry: Date | null; readonly quantity: number }[];
  readonly expectedUnassigned?: number;
  readonly expectedSerials?: { readonly count: number; readonly numbers: readonly string[] };
}

/**
 * The stock a count of a tracked product is compared with, in the form the confirmation freezes it: the lots with some stock and the part with no lot for a product tracked by lot, the number and the list (up to {@link MAX_SERIALS}) of the serial numbers in the storage for one tracked by
 * serial number. Nothing for a product that is not tracked.
 *
 * @param view The product as the stock reads it (`undefined` when it is not there).
 * @param storage The storage that is counted.
 */
export function frozenExpected(view: TrackedProduct | undefined, storage: StorageRef): FrozenExpected {
  if (view === undefined || view.tracking === 'none') {
    return {};
  }
  if (view.tracking === 'serial') {
    const numbers = serialsIn(view, storage);
    return { expectedSerials: { count: numbers.length, numbers: numbers.slice(0, MAX_SERIALS) } };
  }
  const level = levelOf(view, storage);
  return {
    expectedLots: view.lots.flatMap((lot) => ((level.lots.get(lot.id.toHexString()) ?? 0) === 0 ? [] : [{ lotId: lot.id, code: lot.code, expiry: lot.expiry, quantity: level.lots.get(lot.id.toHexString())! }])),
    expectedUnassigned: level.unassigned,
  };
}

/** A lot of a line or of a difference: what the storage held, what was counted and the difference. `expected` and `difference` are absent in a blind count; `counted` is `null` when the product was counted by its total alone or not counted. */
export interface LotCountLine {
  /** `null` for a lot the count creates when it is confirmed. */
  readonly lotId: string | null;
  readonly code: string;
  /** `YYYY-MM-DD`, `null` for none. */
  readonly expiry: string | null;
  readonly expected?: number | null;
  readonly counted: number | null;
  readonly difference?: number | null;
}

/** What a line (or a difference) of a tracked product shows besides its total: the lots and the part with no lot, or the serial numbers. */
export interface TrackedLineView {
  readonly tracking: 'lot' | 'lotExpiry' | 'serial';
  /** Product tracked by lot: the lots that held some stock or were counted, the soonest expiry first. */
  readonly lots?: LotCountLine[];
  /** Product tracked by lot: the part of the stock that belongs to no lot. */
  readonly unassigned?: { readonly expected?: number | null; readonly counted: number | null; readonly difference?: number | null };
  /** Product tracked by serial number: `expectedCount` and `missing` (in stock, not counted) and `extra` (counted, not in stock) are absent in a blind count; the lists are at most {@link MAX_SERIALS} long. */
  readonly serials?: { readonly expectedCount?: number | null; readonly counted: string[] | null; readonly missing?: string[] | null; readonly extra?: string[] | null };
}

const dayOf = (date: unknown): string | null => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null);

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * What the line or the difference of a tracked product shows: for each lot the stock, the count and the difference, and the same for the part with no lot (a product tracked by lot), or the serial numbers missing and extra (a product tracked by serial number). The stock is the one of the
 * storage **now** while the session is not confirmed, and the one frozen on the count (`expectedLots`, `expectedUnassigned`, `expectedSerials`) once it was applied (`null` when the count has none: not applied, or confirmed before they were frozen). A blind count shows no stock and no difference.
 *
 * @param view The product as the stock reads it now; `undefined` (or `none`) for a product that is not tracked, which has no tracked part.
 * @param count The stored count of the product, if any.
 * @param storage The storage that is counted.
 * @param blind Whether the count is blind.
 * @param confirmed Whether the session is confirmed.
 */
export function trackedLine(view: TrackedProduct | undefined, count: Document | undefined, storage: StorageRef, blind: boolean, confirmed: boolean): TrackedLineView | undefined {
  if (view === undefined || view.tracking === 'none') {
    return undefined;
  }
  if (view.tracking === 'serial') {
    const counted = Array.isArray(count?.['serials']) ? (count['serials'] as string[]).slice(0, MAX_SERIALS) : null;
    const frozen = count?.['expectedSerials'] as { count?: number; numbers?: string[] } | undefined;
    const expected: string[] | null = confirmed ? (Array.isArray(frozen?.numbers) ? frozen.numbers : null) : serialsIn(view, storage).slice(0, MAX_SERIALS);
    const expectedCount = confirmed ? finite(frozen?.count) : serialsIn(view, storage).length;
    const left = counted === null || expected === null ? null : expected.filter((serial) => !counted.includes(serial));
    const extra = counted === null || expected === null ? null : counted.filter((serial) => !expected.includes(serial));
    return { tracking: 'serial', serials: { ...(blind ? {} : { expectedCount }), counted, ...(blind ? {} : { missing: left, extra }) } };
  }
  const detailed = count !== undefined && (Array.isArray(count['lots']) || typeof count['unassigned'] === 'number');
  const listed = (Array.isArray(count?.['lots']) ? (count['lots'] as Document[]) : []).map((lot) => ({ id: lot['lotId'] instanceof ObjectId ? lot['lotId'].toHexString() : null, code: String(lot['code']), expiry: lot['expiry'], quantity: finite(lot['countedQuantity']) ?? 0 }));
  const frozen = confirmed && Array.isArray(count?.['expectedLots']) ? (count['expectedLots'] as Document[]) : null;
  // A lot that held nothing (and was counted) has no stock to compare with in a live session; in a confirmed one only when the stock was frozen.
  const unknownStock = confirmed && frozen === null;
  const rows = new Map<string, { lotId: string | null; code: string; expiry: string | null; expected: number | null; counted: number | null }>();
  const row = (key: string, lotId: string | null, code: string, expiry: unknown): { lotId: string | null; code: string; expiry: string | null; expected: number | null; counted: number | null } => {
    const known = rows.get(key) ?? { lotId, code, expiry: dayOf(expiry), expected: unknownStock ? null : 0, counted: detailed ? 0 : null };
    rows.set(key, known);
    return known;
  };
  let unassignedExpected: number | null = null;
  // A blind count shows no stock, and not even which lots hold some: its rows are the counted lots alone.
  if (blind) {
    // Nothing is read from the stock.
  } else if (confirmed) {
    for (const lot of frozen ?? []) {
      const id = (lot['lotId'] as ObjectId).toHexString();
      row(id, id, String(lot['code']), lot['expiry']).expected = finite(lot['quantity']);
    }
    unassignedExpected = frozen === null ? null : finite(count?.['expectedUnassigned']);
  } else {
    const level = levelOf(view, storage);
    for (const lot of view.lots) {
      const quantity = level.lots.get(lot.id.toHexString()) ?? 0;
      if (quantity !== 0) {
        row(lot.id.toHexString(), lot.id.toHexString(), lot.code, lot.expiry).expected = quantity;
      }
    }
    unassignedExpected = level.unassigned;
  }
  for (const lot of listed) {
    row(lot.id ?? `new:${lot.code.toLowerCase()}`, lot.id, lot.code, lot.expiry).counted = lot.quantity;
  }
  const lots = [...rows.values()]
    .sort((a, b) => (a.expiry ?? '9999-99-99').localeCompare(b.expiry ?? '9999-99-99') || a.code.localeCompare(b.code))
    .map((found): LotCountLine => {
      const difference = found.counted === null || found.expected === null ? null : roundStock(found.counted - found.expected);
      return { lotId: found.lotId, code: found.code, expiry: found.expiry, ...(blind ? {} : { expected: found.expected }), counted: found.counted, ...(blind ? {} : { difference }) };
    });
  const unassignedCounted = detailed ? (finite(count['unassigned']) ?? 0) : null;
  const unassignedDifference = unassignedCounted === null || unassignedExpected === null ? null : roundStock(unassignedCounted - unassignedExpected);
  return { tracking: view.tracking, lots, unassigned: { ...(blind ? {} : { expected: unassignedExpected }), counted: unassignedCounted, ...(blind ? {} : { difference: unassignedDifference }) } };
}

/**
 * Whether the tracked part of a line is a real difference: a lot or the part with no lot whose count is not its stock, or serial numbers missing or extra. A product counted by its total alone has none here (its total is compared by the caller).
 *
 * @param view What {@link trackedLine} showed.
 */
export function hasTrackedDifference(view: TrackedLineView | undefined): boolean {
  if (view === undefined) {
    return false;
  }
  return (
    (view.lots ?? []).some((lot) => lot.difference !== undefined && lot.difference !== null && lot.difference !== 0) ||
    (view.unassigned?.difference !== undefined && view.unassigned.difference !== null && view.unassigned.difference !== 0) ||
    (view.serials?.missing?.length ?? 0) > 0 ||
    (view.serials?.extra?.length ?? 0) > 0
  );
}

/** Why a part of a count was not applied as counted: it went to the part with no lot, or its numbers were left out, and the confirmation went on. */
export type CountAnomaly = 'lotLimitReached' | 'lotUnknown' | 'lotCodeTaken' | 'expiryRequired' | 'serialLimitReached';

/** A count as the confirmation reads it. */
export interface AppliedCountInput {
  readonly countedQuantity: number;
  readonly lots?: readonly StoredCountLot[];
  readonly unassigned?: number;
  readonly serials?: readonly string[];
}

/** The correction of a count: the line for the stock, the anomalies that came up and what the count was compared with. */
export interface BuiltCorrection {
  readonly line: CorrectionLine;
  readonly anomalies: CountAnomaly[];
  readonly expected: FrozenExpected;
}

/**
 * Turns the count of a product into the correction the stock writes, against the stock **now** (the caller reads the product in the transaction that writes). It never refuses for a business rule, because a confirmation must not fail half way:
 *
 * - **Product not tracked** (or a group that does not track): the total, as before.
 * - **Counted by lot** (`lots` or `unassigned`): each lot goes to its counted quantity, the lots that were not counted to zero, the part with no lot to the counted one, and a lot of the count that is new is created. When the product has the most lots already the quantity goes to the part with no lot (`lotLimitReached`);
 *   the same for a lot that was deleted after the count (`lotUnknown`) and for a new lot without the expiry the product now asks for (`expiryRequired`); a new lot whose code the product has taken since is counted in that lot (`lotCodeTaken`).
 * - **Counted by its total alone** (a product tracked by lot): a surplus goes to the part with no lot; a shortage is taken first from the part with no lot and then from the lots, the soonest expiry first for a product with expiry dates and the oldest first otherwise, and what is still missing leaves the part with no lot below zero.
 * - **Serial product**: the numbers of the storage become the counted ones (the missing ones leave, the new ones enter). Numbers that would take the product over {@link MAX_SERIALS} are left out (`serialLimitReached`). A serial product counted by its total alone keeps the numbers (and the stock service reports `serialsNotSpecified`), unless the total is zero: then every number of the storage leaves.
 *
 * @param productId The product.
 * @param count The count.
 * @param view The product as the stock reads it (`undefined` when it is not there).
 * @param storage The storage.
 * @param enabled Whether the group tracks lots and serial numbers.
 */
export function correctionFor(productId: ObjectId, count: AppliedCountInput, view: TrackedProduct | undefined, storage: StorageRef, enabled: boolean): BuiltCorrection {
  if (!enabled || view === undefined || view.tracking === 'none') {
    return { line: { productId, countedQuantity: count.countedQuantity }, anomalies: [], expected: {} };
  }
  const expected = frozenExpected(view, storage);
  const anomalies = new Set<CountAnomaly>();
  if (view.tracking === 'serial') {
    if (count.serials === undefined && count.countedQuantity !== 0) {
      return { line: { productId, countedQuantity: count.countedQuantity }, anomalies: [], expected };
    }
    const counted = count.serials ?? [];
    const here = new Set(serialsIn(view, storage));
    const others = view.serials.length - here.size;
    const kept = counted.filter((serial) => here.has(serial));
    let room = MAX_SERIALS - others - kept.length;
    for (const serial of counted.filter((entry) => !here.has(entry))) {
      if (room > 0) {
        kept.push(serial);
        room -= 1;
      } else {
        anomalies.add('serialLimitReached');
      }
    }
    return { line: { productId, serials: kept }, anomalies: [...anomalies], expected };
  }
  const level = levelOf(view, storage);
  const known = new Map(view.lots.map((lot) => [lot.id.toHexString(), lot]));
  const targets = new Map<string, number>();
  const creations: { code: string; expiry: Date | null; countedQuantity: number }[] = [];
  let unassigned: number;
  if (count.lots === undefined && count.unassigned === undefined) {
    unassigned = level.unassigned;
    const difference = roundStock(count.countedQuantity - level.value);
    if (difference > 0) {
      unassigned = roundStock(unassigned + difference);
    } else if (difference < 0) {
      let need = -difference;
      const free = Math.min(need, Math.max(0, level.unassigned));
      unassigned = roundStock(unassigned - free);
      need = roundStock(need - free);
      for (const lot of consumptionOrder(view.lots, view.tracking)) {
        const held = level.lots.get(lot.id.toHexString()) ?? 0;
        if (need <= 0) {
          break;
        }
        if (held > 0) {
          const take = Math.min(need, held);
          targets.set(lot.id.toHexString(), roundStock(held - take));
          need = roundStock(need - take);
        }
      }
      unassigned = roundStock(unassigned - need);
    }
  } else {
    unassigned = count.unassigned ?? 0;
    for (const lot of view.lots) {
      if ((level.lots.get(lot.id.toHexString()) ?? 0) !== 0) {
        targets.set(lot.id.toHexString(), 0);
      }
    }
    const byCode = new Map(view.lots.map((lot) => [lot.code.normalize('NFC').toLowerCase(), lot.id.toHexString()]));
    const named = new Set<string>();
    // A lot named twice (by its id and by the code of a lot that was created meanwhile) takes both quantities; the first one replaces the zero a lot that was not counted gets.
    const target = (hex: string, quantity: number): void => {
      targets.set(hex, roundStock((named.has(hex) ? (targets.get(hex) ?? 0) : 0) + quantity));
      named.add(hex);
    };
    for (const lot of count.lots ?? []) {
      if (lot.lotId === null && lot.countedQuantity === 0) {
        continue;
      }
      if (lot.lotId !== null && known.has(lot.lotId.toHexString())) {
        target(lot.lotId.toHexString(), lot.countedQuantity);
      } else if (lot.lotId !== null) {
        anomalies.add('lotUnknown');
        unassigned = roundStock(unassigned + lot.countedQuantity);
      } else if (byCode.has(lot.code.normalize('NFC').toLowerCase())) {
        anomalies.add('lotCodeTaken');
        target(byCode.get(lot.code.normalize('NFC').toLowerCase())!, lot.countedQuantity);
      } else if (view.tracking === 'lotExpiry' && lot.expiry === null) {
        anomalies.add('expiryRequired');
        unassigned = roundStock(unassigned + lot.countedQuantity);
      } else if (view.lots.length + creations.length >= MAX_LOTS) {
        anomalies.add('lotLimitReached');
        unassigned = roundStock(unassigned + lot.countedQuantity);
      } else {
        creations.push({ code: lot.code, expiry: lot.expiry, countedQuantity: lot.countedQuantity });
      }
    }
  }
  return {
    line: {
      productId,
      ...(targets.size === 0 ? {} : { lots: [...targets].map(([hex, quantity]) => ({ lotId: view.lots.find((lot) => lot.id.toHexString() === hex)!.id, countedQuantity: quantity })) }),
      ...(creations.length === 0 ? {} : { newLots: creations }),
      unassignedCounted: unassigned,
    },
    anomalies: [...anomalies],
    expected,
  };
}

/**
 * Splits the lines of a correction into groups the stock service takes in one call: at most {@link MAX_STOCK_LINES} movement lines (a tracked product writes up to two lines and one more for each lot it creates) and {@link MAX_ALLOCATIONS} allocations, which are the lots a line names or creates and the
 * serial numbers it brings in or takes out (every one is a record of a movement).
 *
 * @param lines The lines, in order.
 * @param serialsOut For each line (same order), how many serial numbers it takes out of the storage; missing entries count as none.
 * @returns The groups, in order; none for no lines.
 */
export function chunkCorrections(lines: readonly CorrectionLine[], serialsOut: readonly number[] = []): CorrectionLine[][] {
  const chunks: CorrectionLine[][] = [];
  let current: CorrectionLine[] = [];
  let weight = 0;
  let allocations = 0;
  lines.forEach((line, index) => {
    const named = (line.lots?.length ?? 0) + (line.newLots?.length ?? 0) + (line.serials?.length ?? 0) + (serialsOut[index] ?? 0);
    const tracked = line.lots !== undefined || line.newLots !== undefined || line.unassignedCounted !== undefined || line.serials !== undefined;
    const cost = tracked ? 2 + (line.newLots?.length ?? 0) : 1;
    if (current.length > 0 && (weight + cost > MAX_STOCK_LINES || allocations + named > MAX_ALLOCATIONS)) {
      chunks.push(current);
      current = [];
      weight = 0;
      allocations = 0;
    }
    current.push(line);
    weight += cost;
    allocations += named;
  });
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/** Most lots and serial numbers (brought in and taken out) one block of the confirmation names: a block is one transaction, so the size of what it writes is bounded and not only the number of products. */
export const MAX_BLOCK_ALLOCATIONS = 5000;

/**
 * How many of the counts, from the first, fit in one block of the confirmation: as many as keep the lots and the serial numbers they name (the counted ones and, as the worst case, the same number again taken out) within {@link MAX_BLOCK_ALLOCATIONS}, and always at least one.
 *
 * @param counts The counts of the block, in the order they are applied.
 * @returns A number from 1 (0 for no counts) to `counts.length`.
 */
export function countsInBlock(counts: readonly AppliedCountInput[]): number {
  let load = 0;
  let taken = 0;
  for (const count of counts) {
    const cost = (count.lots?.length ?? 0) + (count.serials?.length ?? 0) * 2;
    if (taken > 0 && load + cost > MAX_BLOCK_ALLOCATIONS) {
      break;
    }
    load += cost;
    taken += 1;
  }
  return taken;
}
