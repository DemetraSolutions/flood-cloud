import { ObjectId } from 'mongodb';
import { HIDDEN_CHARACTERS } from '../../shared/validation/schema.ts';
import { isRecord, recordsOf } from '../groups/catalogs/kit.ts';
import type { StoredLot, Tracking } from '../products/products.tracking.ts';
import { roundStock } from './stock.resolve.ts';

/** Most serial numbers a product keeps in stock (D-42, decision 13: about 25 KB of document). */
export const MAX_SERIALS = 300;

/** Most lots an automatic allocation takes from for one line (step LT2): what they do not cover goes to the unassigned part with the `allocationLimit` anomaly, so a line never writes more than this many lot records beyond what the origin already holds. */
export const MAX_AUTOMATIC_LOTS = 20;

/** The key of the unassigned part of a storage (the stock that belongs to no lot) in the maps of the allocation; a lot is its hexadecimal id, so it never clashes. */
export const UNASSIGNED = '-';

/** The path of the stock of one lot of a product in a storage (`quantity.__<placeId>.__<storageId>.lots.__<lotId>`): the only place that spells it, so that who may write it can be audited. */
export const lotLeafPath = (placeKey: string, storageKey: string, lotKey: string): string => `quantity.${placeKey}.${storageKey}.lots.__${lotKey}`;

/** A path built by {@link lotLeafPath}: the products repository accepts it as an owned path only to remove the leaves of a lot that is deleted (step LT2, never to set them). */
export const LOT_LEAF_PATH = /^quantity\.__[0-9a-f]{24}\.__[0-9a-f]{24}\.lots\.__[0-9a-f]{24}$/;

/**
 * Every leaf of a stored `quantity` that holds the stock of a lot, whatever its amount (zeros included).
 *
 * @param quantity The stored `quantity` of the product.
 * @param lotId The lot.
 * @returns The paths to remove when the lot is deleted.
 */
export function lotLeavesOf(quantity: unknown, lotId: ObjectId): string[] {
  const key = `__${lotId.toHexString()}`;
  const paths: string[] = [];
  for (const [place, storages] of Object.entries(isRecord(quantity) ? quantity : {})) {
    for (const [storage, leaf] of Object.entries(isRecord(storages) ? storages : {})) {
      const path = lotLeafPath(place, storage, lotId.toHexString());
      // A key that is not made of ids was never written by the stock service: it is left alone.
      if (isRecord(leaf) && isRecord(leaf['lots']) && key in leaf['lots'] && LOT_LEAF_PATH.test(path)) {
        paths.push(path);
      }
    }
  }
  return paths;
}

/** Why a manual operation on a tracked product is refused: the stock service refuses these only for a manual operation that is not a reversal (the other origins never refuse, they raise an anomaly instead). */
export type StockRefusalCode =
  | 'notTracked'
  | 'lotUnknown'
  | 'lotInsufficient'
  | 'lotCodeTaken'
  | 'lotLimitReached'
  | 'expiryRequired'
  | 'serialQuantity'
  | 'serialInStock'
  | 'serialNotInStock'
  | 'serialLimitReached';

/**
 * A refusal of the stock service on a tracked product of a manual operation. It is a plain error, never an HTTP one: it aborts the transaction of the caller, which maps it to the response of its own request (it knows which line holds the product).
 */
export class StockRefusal extends Error {
  /** The reason. */
  readonly code: StockRefusalCode;
  /** The product (hexadecimal id) the refusal is about. */
  readonly productId: string;

  /**
   * @param code The reason.
   * @param productId The product, as a hexadecimal id.
   */
  constructor(code: StockRefusalCode, productId: string) {
    super(`The stock refused a tracked product: ${code}`);
    this.name = 'StockRefusal';
    this.code = code;
    this.productId = productId;
  }
}

/** A serial number in stock, as `products.serials[]` keeps it. */
export interface StoredSerial {
  readonly number: string;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly insertDate: Date | null;
}

/**
 * The serial numbers of a stored product, read tolerantly: an element that is not an object, or has no text number or no `ObjectId` place and storage, is left out.
 *
 * @param raw The stored `serials`, of any type.
 */
export function serialsOf(raw: unknown): StoredSerial[] {
  return recordsOf(raw).flatMap((item) =>
    typeof item['number'] === 'string' && item['placeId'] instanceof ObjectId && item['storageId'] instanceof ObjectId
      ? [{ number: item['number'], placeId: item['placeId'], storageId: item['storageId'], insertDate: item['insertDate'] instanceof Date ? item['insertDate'] : null }]
      : [],
  );
}

/**
 * The canonical form of a serial number: Unicode normal form C, trimmed, 1 to 64 characters, no control character. Case is kept (two numbers that differ in case are two numbers).
 *
 * @param raw The number as typed or scanned.
 * @returns The number, or `null` when it is not a valid one.
 */
export function normalizeSerial(raw: string): string | null {
  const text = raw.normalize('NFC').trim();
  return text.length >= 1 && text.length <= 64 && !HIDDEN_CHARACTERS.test(text) ? text : null;
}

/** The stock of a product in one storage: the total and the part of each lot (`lots` is keyed by the hexadecimal id of the lot). */
export interface StorageLevel {
  readonly value: number;
  readonly lots: ReadonlyMap<string, number>;
}

/** A tracked product as the allocation needs it, read in the transaction of the reconciliation. */
export interface TrackedProduct {
  readonly id: ObjectId;
  readonly tracking: Tracking;
  /** The master data of the lots. */
  readonly lots: readonly StoredLot[];
  /** The serial numbers in stock, in every storage. */
  readonly serials: readonly StoredSerial[];
  /** The stock of the storages that were asked for, by `<place hex>|<storage hex>`. */
  readonly levels: ReadonlyMap<string, StorageLevel>;
}

/** What an origin has moved of one lot (or of the unassigned part) in a storage: the sum of its signed values, and the order of its latest movement (later is bigger). */
export interface LotState {
  readonly value: number;
  readonly order: number;
}

const time = (date: Date | null): number => (date === null ? Infinity : date.getTime());

/**
 * The lots in the order they are consumed: with expiry dates the soonest expiry first (FEFO, a lot without an expiry last), then the oldest entry (the lots without a date last), then the id; without expiry dates the oldest entry first (FIFO), then the id.
 *
 * @param lots The master data of the lots.
 * @param tracking `lotExpiry` for FEFO, anything else for FIFO.
 */
export function consumptionOrder(lots: readonly StoredLot[], tracking: Tracking): StoredLot[] {
  return [...lots].sort((a, b) => (tracking === 'lotExpiry' ? time(a.expiry) - time(b.expiry) : 0) || time(a.insertDate) - time(b.insertDate) || (a.id.toHexString() < b.id.toHexString() ? -1 : 1));
}

/** What the automatic allocation of one product in one storage decided. */
export interface AutomaticAllocation {
  /** The state the origin must be in, by lot (hexadecimal id) and {@link UNASSIGNED}; the keys it already had are kept (the allocation is sticky). */
  readonly desired: Map<string, number>;
  /** `lotNotSpecified`: a load without a lot went to the unassigned part; `lotShortfall`: the lots and the unassigned stock did not cover an unload, which left the unassigned part negative. */
  readonly anomalies: Set<'lotNotSpecified' | 'lotShortfall' | 'allocationLimit'>;
}

/**
 * The automatic allocation of the change of a tracked product (a line that names no lot): what the origin already took stays where it is (sticky), and only the new difference is placed.
 *
 * - **More to unload** (or less loaded): first what the origin itself loaded into lots is taken back (the latest allocation first), then the lots with stock, soonest expiry first for the products with an expiry date and oldest first otherwise;
 *   what the lots do not cover goes to the unassigned part, which may become negative (`lotShortfall` when it does).
 * - **Less to unload** (or more loaded, or a reversal): first what the origin took from lots is given back (the latest allocation first, up to what it took from each), then what it took from the unassigned part; the rest is a load without a lot, in the unassigned part (`lotNotSpecified`).
 *
 * @param input The tracking of the product, the total the origin wants in the storage, what it holds now by lot, the master data of the lots and the stock of the storage.
 */
export function allocateAutomatic(input: { readonly tracking: Tracking; readonly wanted: number; readonly current: ReadonlyMap<string, LotState>; readonly lots: readonly StoredLot[]; readonly level: StorageLevel }): AutomaticAllocation {
  const { current, level } = input;
  const desired = new Map<string, number>([...current].map(([key, state]) => [key, state.value]));
  const anomalies = new Set<'lotNotSpecified' | 'lotShortfall' | 'allocationLimit'>();
  const move = (key: string, delta: number): void => {
    desired.set(key, roundStock((desired.get(key) ?? 0) + delta));
  };
  const held = (key: string): number => current.get(key)?.value ?? 0;
  const ownLots = (sign: 1 | -1): string[] =>
    [...current]
      .filter(([key, state]) => key !== UNASSIGNED && sign * state.value > 0)
      .sort((a, b) => b[1].order - a[1].order)
      .map(([key]) => key);
  let remaining = roundStock(input.wanted - [...current.values()].reduce((sum, state) => sum + state.value, 0));
  if (remaining > 0) {
    for (const key of [...ownLots(-1), UNASSIGNED]) {
      const owed = key === UNASSIGNED ? Math.max(0, -held(UNASSIGNED)) : -held(key);
      const back = Math.min(remaining, owed);
      if (back > 0) {
        move(key, back);
        remaining = roundStock(remaining - back);
      }
    }
    if (remaining > 0) {
      move(UNASSIGNED, remaining);
      anomalies.add('lotNotSpecified');
    }
  } else if (remaining < 0) {
    let need = -remaining;
    for (const key of [...ownLots(1), UNASSIGNED]) {
      const loaded = Math.max(0, held(key));
      const take = Math.min(need, loaded);
      if (take > 0) {
        move(key, -take);
        need = roundStock(need - take);
      }
    }
    let taken = 0;
    for (const lot of consumptionOrder(input.lots, input.tracking)) {
      if (need <= 0) {
        break;
      }
      if (taken >= MAX_AUTOMATIC_LOTS) {
        anomalies.add('allocationLimit');
        break;
      }
      const hex = lot.id.toHexString();
      const available = roundStock((level.lots.get(hex) ?? 0) + (desired.get(hex) ?? 0) - held(hex));
      const take = Math.min(need, available);
      if (take > 0) {
        move(hex, -take);
        need = roundStock(need - take);
        taken += 1;
      }
    }
    if (need > 0) {
      const free = roundStock(level.value - [...level.lots.values()].reduce((sum, quantity) => sum + quantity, 0) + (desired.get(UNASSIGNED) ?? 0) - held(UNASSIGNED));
      if (need > Math.max(0, free)) {
        anomalies.add('lotShortfall');
      }
      move(UNASSIGNED, -need);
    }
  }
  return { desired, anomalies };
}
