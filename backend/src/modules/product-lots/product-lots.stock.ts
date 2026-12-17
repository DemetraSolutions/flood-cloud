import { ObjectId } from 'mongodb';
import { isRecord } from '../groups/catalogs/kit.ts';
import { roundStock } from '../stock/stock.resolve.ts';
import type { StoredSerial } from '../stock/stock.tracking.ts';

/** The stock of a lot (or the part of a storage that belongs to no lot) in one storage of a point of sale. */
export interface StockSlot {
  readonly placeId: string;
  readonly storageId: string;
  /** In load units; a lot can be negative only where the stock went below what the lots hold (an automatic allocation never makes a lot negative). */
  readonly quantity: number;
}

/** What the `quantity` of a product says by lot: the stock of each lot and the part that belongs to no lot (`value` less the lots), in every storage that has some. */
export interface StockByLot {
  /** The slots of each lot, by hexadecimal id, in the order of the places and storages as stored. */
  readonly lots: Map<string, StockSlot[]>;
  /** The part of each storage that belongs to no lot: its total minus the lots it holds. */
  readonly unassigned: StockSlot[];
}

const finite = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);

/** The id behind a stored key `__<hex>`, `null` for anything else. */
const idOfKey = (key: string): string | null => (/^__[0-9a-f]{24}$/.test(key) ? key.slice(2) : null);

/**
 * The stock by lot of a stored `quantity`, read as it is (the stock service writes it, nothing here changes it): only the points of sale `allowed` say, only the quantities that are not zero. A leaf that is not a record, a key that is not a place or a storage and a stock that is not a
 * finite number are left out.
 *
 * @param quantity The stored `quantity` of a product, of any type.
 * @param allowed The points of sale (hexadecimal ids) the caller reaches.
 */
export function stockByLot(quantity: unknown, allowed: ReadonlySet<string>): StockByLot {
  const lots = new Map<string, StockSlot[]>();
  const unassigned: StockSlot[] = [];
  for (const [placeKey, place] of Object.entries(isRecord(quantity) ? quantity : {})) {
    const placeId = idOfKey(placeKey);
    if (placeId === null || !allowed.has(placeId) || !isRecord(place)) {
      continue;
    }
    for (const [storageKey, leaf] of Object.entries(place)) {
      const storageId = idOfKey(storageKey);
      if (storageId === null || !isRecord(leaf)) {
        continue;
      }
      const held = isRecord(leaf['lots']) ? Object.entries(leaf['lots']) : [];
      let inLots = 0;
      for (const [lotKey, amount] of held) {
        const lotId = idOfKey(lotKey);
        if (lotId !== null) {
          inLots += finite(amount);
          if (finite(amount) !== 0) {
            lots.set(lotId, [...(lots.get(lotId) ?? []), { placeId, storageId, quantity: roundStock(finite(amount)) }]);
          }
        }
      }
      const rest = roundStock(finite(leaf['value']) - inLots);
      if (rest !== 0) {
        unassigned.push({ placeId, storageId, quantity: rest });
      }
    }
  }
  return { lots, unassigned };
}

/** A serial number in stock as the API shows it. */
export interface SerialView {
  readonly number: string;
  readonly placeId: string;
  readonly storageId: string;
  /** The instant it entered the storage (ISO 8601), `null` when the stored number has no date. */
  readonly since: string | null;
}

/**
 * The serial numbers in stock in some points of sale, sorted by number.
 *
 * @param serials The stored `serials` of a product, read with `serialsOf`.
 * @param allowed The points of sale (hexadecimal ids) the caller reaches.
 */
export function serialViews(serials: readonly StoredSerial[], allowed: ReadonlySet<string>): SerialView[] {
  return serials
    .filter((serial) => allowed.has(serial.placeId.toHexString()))
    .map((serial) => ({ number: serial.number, placeId: serial.placeId.toHexString(), storageId: serial.storageId.toHexString(), since: serial.insertDate === null ? null : serial.insertDate.toISOString() }))
    .sort((a, b) => (a.number < b.number ? -1 : 1));
}

/** The ids of the points of sale a stored `quantity` and `serials` mention, to ask which of them the caller reaches. */
export function placesOf(quantity: unknown, serials: readonly StoredSerial[]): ObjectId[] {
  const hexes = new Set([...Object.keys(isRecord(quantity) ? quantity : {}).flatMap((key) => idOfKey(key) ?? []), ...serials.map((serial) => serial.placeId.toHexString())]);
  return [...hexes].map((hex) => ObjectId.createFromHexString(hex));
}
