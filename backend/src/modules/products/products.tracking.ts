import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { isRecord, recordsOf } from '../groups/catalogs/kit.ts';

/** The kinds of tracking of the stock of a product (D-42): none, by lot, by lot with an expiry date, by serial number. `none` is how the API says "absent": it is never stored. */
export const TRACKINGS = Object.freeze(['none', 'lot', 'lotExpiry', 'serial'] as const);

/** A kind of tracking, as the API says it. */
export type Tracking = (typeof TRACKINGS)[number];

/** The kinds of tracking that are stored in `products.tracking`: the field is absent for a product without tracking. */
export const STORED_TRACKINGS: readonly string[] = Object.freeze(['lot', 'lotExpiry', 'serial']);

/** Most lots a product holds (D-42, decision 13: about 22 KB of document in one storage). */
export const MAX_LOTS = 100;

/**
 * The tracking of a stored product: the stored value when it is one of the three kinds, `none` for an absent field or a value that is none of them.
 *
 * @param document The stored product.
 */
export function trackingOf(document: Document): Tracking {
  const raw: unknown = document['tracking'];
  return typeof raw === 'string' && STORED_TRACKINGS.includes(raw) ? (raw as Tracking) : 'none';
}

/** A lot of a product as it is stored in `products.lots[]`, read tolerantly. */
export interface StoredLot {
  readonly id: ObjectId;
  readonly code: string;
  /** The expiry date, a date at 00:00 UTC; `null` for none. */
  readonly expiry: Date | null;
  readonly supplierId: ObjectId | null;
  readonly insertDate: Date | null;
  readonly updateDate: Date | null;
}

const dateField = (raw: unknown): Date | null => (raw instanceof Date && !Number.isNaN(raw.getTime()) ? raw : null);

/**
 * The lots of a stored product, read tolerantly: an element that is not an object, or has no `ObjectId` id or no text code, is left out (writers keep it as stored).
 *
 * @param raw The stored `lots`, of any type.
 */
export function lotsOf(raw: unknown): StoredLot[] {
  return recordsOf(raw).flatMap((item) =>
    item['_id'] instanceof ObjectId && typeof item['code'] === 'string'
      ? [{ id: item['_id'], code: item['code'], expiry: dateField(item['expiry']), supplierId: item['supplierId'] instanceof ObjectId ? item['supplierId'] : null, insertDate: dateField(item['insertDate']), updateDate: dateField(item['updateDate']) }]
      : [],
  );
}

/** How many elements a stored list has (`0` for anything that is not a list). */
export const listLength = (raw: unknown): number => (Array.isArray(raw) ? (raw as unknown[]).length : 0);

/**
 * Whether a change of the tracking of a product is allowed (D-42): none to anything, lot with expiry to lot; lot to lot with expiry only when every lot has an expiry; any other change (to none, to serial, from serial) only
 * when the product has no lot and no serial number.
 *
 * @param stored The stored product.
 * @param to The wanted tracking (not the current one).
 * @returns `null` when allowed, else the reason: `lotsWithoutExpiry` or `trackingInUse`.
 */
export function trackingChangeRefusal(stored: Document, to: Tracking): 'lotsWithoutExpiry' | 'trackingInUse' | null {
  const from = trackingOf(stored);
  if (from === 'none' || (from === 'lotExpiry' && to === 'lot')) {
    return null;
  }
  if (from === 'lot' && to === 'lotExpiry') {
    return lotsOf(stored['lots']).some((lot) => lot.expiry === null) ? 'lotsWithoutExpiry' : null;
  }
  return listLength(stored['lots']) === 0 && listLength(stored['serials']) === 0 ? null : 'trackingInUse';
}

/** Whether a stored `quantity` holds, in any storage of any place, a number other than zero for a lot (`quantity.__<place>.__<storage>.lots.__<lotId>`): the lot still has stock. */
export function lotHasStock(quantity: unknown, lotId: ObjectId): boolean {
  const key = `__${lotId.toHexString()}`;
  return Object.values(isRecord(quantity) ? quantity : {}).some((storages) =>
    Object.values(isRecord(storages) ? storages : {}).some((entry) => {
      const amount = isRecord(entry) && isRecord(entry['lots']) ? entry['lots'][key] : undefined;
      return typeof amount === 'number' && amount !== 0;
    }),
  );
}
