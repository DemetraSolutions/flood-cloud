import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { roundStock } from '../stock/stock.resolve.ts';
import { trackedProductOf } from '../stock/stock.repository.ts';
import type { StorageRef } from '../stock/stock.repository.ts';
import { serialsOf } from '../stock/stock.tracking.ts';
import type { StoredLot } from '../products/products.tracking.ts';

/**
 * The rows of the reports by lot and by serial number (step LT4), worked out from the stored products. Pure: they read nothing; the repository reads the products in blocks and the service decides which places the caller may see.
 *
 * @module
 */

/** The product a row belongs to, with its name in the language of the caller. */
export interface ReportProduct {
  readonly id: ObjectId;
  readonly code: string | null;
  readonly name: string | null;
}

/** A row of the stock by lot: a lot (or the part with no lot, `lot` `null`) of a product in a storage. */
export interface LotStockEntry {
  readonly product: ReportProduct;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly lot: { readonly id: ObjectId; readonly code: string; readonly expiry: Date | null } | null;
  readonly quantity: number;
}

/** A row of the serial numbers in stock. */
export interface SerialEntry {
  readonly product: ReportProduct;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly number: string;
  readonly insertDate: Date | null;
}

const isRecord = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

const textOf = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw : null);

/** The product of a stored document read with the projection of the reports (`title` is the name in the language of the caller). */
export const productOf = (document: Document): ReportProduct => ({ id: document['_id'] as ObjectId, code: textOf(document['code']), name: textOf(document['title']) });

/**
 * The storages a stored product has a stock entry in (the places and storages of its `quantity` map), read tolerantly: a key that is not the id of a place or of a storage is left out.
 *
 * @param document The stored product.
 */
export function storagesOf(document: Document): StorageRef[] {
  const quantity = document['quantity'];
  const keys = (raw: unknown): string[] => (isRecord(raw) ? Object.keys(raw).flatMap((key) => (/^__[0-9a-f]{24}$/.test(key) ? [key.slice(2)] : [])) : []);
  return keys(quantity).flatMap((place) => keys((quantity as Record<string, unknown>)[`__${place}`]).map((storage) => ({ placeId: ObjectId.createFromHexString(place), storageId: ObjectId.createFromHexString(storage) })));
}

/**
 * The ids of the points of sale a stored product has stock or serial numbers in (the perimeter of the caller is judged on them).
 *
 * @param document The stored product.
 */
export function placesOf(document: Document): ObjectId[] {
  const found = new Map<string, ObjectId>();
  for (const storage of storagesOf(document)) {
    found.set(storage.placeId.toHexString(), storage.placeId);
  }
  for (const serial of serialsOf(document['serials'])) {
    found.set(serial.placeId.toHexString(), serial.placeId);
  }
  return [...found.values()];
}

/** How the rows of a product are chosen. */
export interface LotRowFilters {
  /** Whether the caller may see a point of sale (hexadecimal id). */
  readonly allowed: (placeId: string) => boolean;
  readonly placeId?: ObjectId | undefined;
  readonly storageId?: ObjectId | undefined;
  /** Keep the lots that expire on or before this day (`YYYY-MM-DD`). */
  readonly expiringBefore?: string | undefined;
  /** `true`: only the lots that expired (before `today`), `false`: only the other ones. */
  readonly expired?: boolean | undefined;
  /** Keep the lots with no stock. */
  readonly includeZero?: boolean | undefined;
  readonly today: string;
}

/** The day (`YYYY-MM-DD`) of an expiry date, `null` when the lot has none. */
export const expiryDayOf = (expiry: Date | null): string | null => (expiry === null ? null : expiry.toISOString().slice(0, 10));

/** Whether a lot expired: its day is before `today` (a lot with no expiry never does). */
export const isExpired = (expiry: Date | null, today: string): boolean => {
  const day = expiryDayOf(expiry);
  return day !== null && day < today;
};

/** The order of two texts by code unit (`-1`, `0` or `1`): the same everywhere, whatever the locale of the server. */
const compare = (a: string, b: string): number => Number(a > b) - Number(a < b);

const byStorage = (a: StorageRef, b: StorageRef): number => compare(a.placeId.toHexString(), b.placeId.toHexString()) || compare(a.storageId.toHexString(), b.storageId.toHexString());

/** The soonest expiry first, a lot with no expiry last, then by code (unique in a product). */
const byExpiry = (a: StoredLot, b: StoredLot): number => compare(expiryDayOf(a.expiry) ?? '9999-99-99', expiryDayOf(b.expiry) ?? '9999-99-99') || compare(a.code, b.code);

const inStorage = (filters: Pick<LotRowFilters, 'allowed' | 'placeId' | 'storageId'>, storage: StorageRef): boolean =>
  filters.allowed(storage.placeId.toHexString()) && (filters.placeId === undefined || filters.placeId.equals(storage.placeId)) && (filters.storageId === undefined || filters.storageId.equals(storage.storageId));

/**
 * The lots of a product with their stock in each storage, and the part of the stock that belongs to no lot (only when it is not zero): ordered by point of sale, storage, then expiry (a lot with no expiry last) and code. A product that is not tracked by lot has none.
 *
 * @param document The stored product, read with the projection of the reports.
 * @param filters What the caller asked for and may see.
 */
export function lotEntriesOf(document: Document, filters: LotRowFilters): LotStockEntry[] {
  const storages = storagesOf(document).filter((storage) => inStorage(filters, storage));
  const view = trackedProductOf(document, storages);
  if (view.tracking !== 'lot' && view.tracking !== 'lotExpiry') {
    return [];
  }
  const product = productOf(document);
  const lots = [...view.lots].sort(byExpiry);
  return storages.sort(byStorage).flatMap((storage) => {
    const level = view.levels.get(`${storage.placeId.toHexString()}|${storage.storageId.toHexString()}`)!;
    const rows: LotStockEntry[] = [];
    for (const lot of lots) {
      const quantity = level.lots.get(lot.id.toHexString()) ?? 0;
      const day = expiryDayOf(lot.expiry);
      const wanted =
        (quantity !== 0 || filters.includeZero === true) &&
        (filters.expiringBefore === undefined || (day !== null && day <= filters.expiringBefore)) &&
        (filters.expired === undefined || isExpired(lot.expiry, filters.today) === filters.expired);
      if (wanted) {
        rows.push({ product, placeId: storage.placeId, storageId: storage.storageId, lot: { id: lot.id, code: lot.code, expiry: lot.expiry }, quantity });
      }
    }
    const unassigned = roundStock(level.value - [...level.lots.values()].reduce((sum, quantity) => sum + quantity, 0));
    // The part with no lot has no expiry: it is not in a report of expiry or of expired lots.
    if (unassigned !== 0 && filters.expiringBefore === undefined && filters.expired === undefined) {
      rows.push({ product, placeId: storage.placeId, storageId: storage.storageId, lot: null, quantity: unassigned });
    }
    return rows;
  });
}

/**
 * The serial numbers of a product in stock, ordered by number: those in a point of sale the caller sees, in the place and storage asked for, and the number asked for.
 *
 * @param document The stored product.
 * @param filters What the caller asked for and may see (`number` is exact, in the canonical form).
 */
export function serialEntriesOf(document: Document, filters: Pick<LotRowFilters, 'allowed' | 'placeId' | 'storageId'> & { readonly number?: string | undefined }): SerialEntry[] {
  const product = productOf(document);
  return serialsOf(document['serials'])
    .filter((serial) => inStorage(filters, serial) && (filters.number === undefined || serial.number === filters.number))
    .sort((a, b) => compare(a.number, b.number))
    .map((serial) => ({ product, placeId: serial.placeId, storageId: serial.storageId, number: serial.number, insertDate: serial.insertDate }));
}
