import { ObjectId } from 'mongodb';
import type { Tracking } from '../products/products.tracking.ts';

/** Deepest level of components the resolution follows: a product is level 0, its components are level 1, and so on. A component below this level is not followed. */
export const MAX_STOCK_DEPTH = 10;

/** Decimals a stock quantity is rounded to (the quantities of the warehouse are kept to the millionth). */
export const STOCK_DECIMALS = 6;

/** A component of a bill of materials (`bundleProducts[]` of the legacy product), as read from the database: the values are the stored ones and the resolution validates them. */
export interface StockComponent {
  /** The product the component is. */
  readonly _id: ObjectId;
  /** How many load units of the component one unit of the bill of the parent uses. */
  readonly quantity: unknown;
  /** The waste, in percent, to add to the quantity. */
  readonly waste: unknown;
}

/** A barcode of a product, as read from the database. */
export interface StockBarcode {
  readonly value: unknown;
  /** How many load units one reading of the barcode loads. */
  readonly qtLoad: unknown;
  /** The lot this barcode row is the label of (step LT1: a lot barcode); absent for an ordinary barcode. */
  readonly lotId?: unknown;
}

/**
 * The minimal view of a legacy `products` document the stock needs, always read from the database and never taken from a client. The values are the stored ones: the resolution checks them (`measureConversionRatio`,
 * `quantity` and `waste` of a component, `qtLoad`), so a corrupted document never turns a stock into `NaN`. The fields of the snapshot a movement keeps (`_id`, `code`, `name`, `type`,
 * `measureLoad`) are here as they are stored.
 */
export interface StockProduct {
  readonly _id: ObjectId;
  readonly type: unknown;
  /** The stored `availability` container (`warehouse` is the flag that says the product is kept in stock). */
  readonly availability: Readonly<Record<string, unknown>>;
  /** How many sale units make one load unit (the stock is kept in load units). */
  readonly measureConversionRatio: unknown;
  readonly bundleProducts: readonly StockComponent[];
  readonly barcode: readonly StockBarcode[];
  readonly code: unknown;
  readonly name: unknown;
  readonly measureLoad: unknown;
  /** `lastAveragePrice.total.weightedAveragePrice` as stored, `null` when absent. */
  readonly weightedAveragePrice: unknown;
  /** The tracking of the stock of the product (D-42): absent or `none` for a product that is not tracked. */
  readonly tracking?: Tracking;
}

/** A line to move: a product, how much, and in which unit. */
export interface StockLine {
  /** The product (hexadecimal id). */
  readonly productId: string;
  /** How much, greater than zero. */
  readonly quantity: number;
  /** `sale`: the quantity is in sale units, which the stock converts to load units; `load`: it is in load units (a manual load or unload, with the barcode that was read, if any). */
  readonly unit: 'sale' | 'load';
  /** The value of the barcode that was read: with the `load` unit its `qtLoad` multiplies the quantity. With the `sale` unit it changes nothing (the till has applied `qtSale` already). */
  readonly barcode?: string;
  /** The choices of a modular menu (only for a product that is not kept in stock): each is a product with the quantity the till has already scaled. */
  readonly modularSelections?: readonly { readonly productId: string; readonly quantity: number }[];
  /** The lots the quantity is taken from or put in (a product tracked by lot), each with its quantity in the unit of the line: they add up to the quantity of the line. `lotId` is the hexadecimal id of the lot, or `-` for the part that belongs to no lot. Without it the stock service allocates automatically. */
  readonly lots?: readonly { readonly lotId: string; readonly quantity: number }[];
  /** A lot created by this very line (a load of a product tracked by lot): it takes the whole quantity of the line. */
  readonly newLot?: { readonly code: string; readonly expiry: Date | null };
  /** The serial numbers moved by the line (a product tracked by serial number): as many as the quantity of the line in load units. */
  readonly serials?: readonly string[];
  /** The lot a sale, a return or a copied document line says the goods are of (step LT3): by id, else by code. With `pinned` the lot was resolved when the line was written and `id` is the final answer (no id: the unassigned stock): a lot created, renamed or deleted since never moves the goods of the line. It never refuses: what cannot be honoured (the lot is unknown, or goes below zero) becomes an anomaly. Excludes `lots` and `newLot`. */
  readonly lotRef?: { readonly id?: string; readonly code?: string; readonly pinned?: true };
  /** The line comes from an origin that is never refused for what it says of lots and serial numbers (a sale, a return, a copied document line): a serial number or a lot of a product that is not tracked is ignored, and the count of its serial numbers may differ from its quantity. (The lot of the barcode of a line in sale units is honoured whatever this says.) */
  readonly soft?: true;
}

/** The lot a soft line points to, converted to load units: the lot as the line named it, or the one its barcode is the label of. */
export interface SoftLot {
  /** The id of the lot (hexadecimal). */
  readonly lotId?: string;
  /** The code of the lot. */
  readonly code?: string;
  /** The resolution was made when the line was written: only `lotId` counts. */
  readonly pinned?: true;
  /** `ref`: named by the line; `barcode`: the lot of the barcode that was read (a lot that is gone is `lotMissing`, not `lotUnknown`). */
  readonly via: 'ref' | 'barcode';
  /** How much of the line is of the lot, in load units, positive. */
  readonly quantity: number;
}

/** What a line of a tracked product asks for, resolved to load units: the quantity of each lot (a lot the line creates carries its data and no id) and the serial numbers. */
export interface LineAllocation {
  readonly lots: readonly ({ readonly lotId: string; readonly quantity: number } | { readonly lotId: null; readonly newLot: { readonly code: string; readonly expiry: Date | null }; readonly quantity: number })[];
  readonly serials?: readonly string[];
  /** The lots the soft lines of the product point to (step LT3). */
  readonly softLots?: readonly SoftLot[];
  /** `true` when every line that gave an allocation is soft: the stock never refuses it. */
  readonly soft?: true;
}

/** Which way a set of lines moves the stock. */
export type StockDirection = 'unload' | 'load';

/**
 * Something the stock found wrong in the data and went on without. An anomaly is never an error: a sale of the till is never refused for it.
 * `productMissing`: the product is not in the database; `invalidRatio`: its conversion ratio was not a positive number, `1` was used; `cycle`: the bill of materials contains itself, the branch was skipped;
 * `tooDeep`: the bill goes deeper than {@link MAX_STOCK_DEPTH}, the branch was skipped; `tooManyProducts`: the lines need more products than one call reads, nothing was moved;
 * `noCashStorage`: the point of sale has no storage of the cash desks, nothing was moved; `multipleCashStorages`: it has more than one, the last was used;
 * `invalidQuantity`: the quantity of a product, converted to its load unit and added up, is not a finite number (a huge quantity over a tiny ratio): that product is not moved;
 * `ruleMissing`: the group has no warehouse rule for the cash desk of that type (or its sign is not the right one), the movement of that type was not written.
 * The anomalies of the tracked products (D-42): `lotNotSpecified`: a load without a lot went to the unassigned part; `lotShortfall`: an unload the lots and the unassigned stock did not cover left the unassigned part negative; `allocationLimit`: an automatic allocation took from the most lots of a line and the rest went to the unassigned part; `lotMissing`: the lot was deleted meanwhile and its part went to the
 * unassigned stock; `lotUnknown`: a sale (or another line that never refuses) named a lot the product does not have, and its part went to the unassigned stock (never to another lot); `lotOverdrawn`: a lot a line named went below zero, because the goods physically left; `serialsNotSpecified`: a product tracked by serial number was moved without serial numbers, only its total moved; `serialDuplicate`: a serial number was loaded that is in stock already, the total moved and the number was not added; `serialNotInStock`: a serial number
 * to unload is not in that storage, the total moved and the number was not removed; `serialLimitReached`: the product has the most serial numbers in stock, the total moved and the number was not added.
 */
export type StockAnomaly =
  | { readonly code: 'productMissing' | 'invalidRatio' | 'cycle' | 'tooDeep' | 'invalidQuantity' | 'lotNotSpecified' | 'lotShortfall' | 'allocationLimit' | 'lotMissing' | 'lotUnknown' | 'lotOverdrawn' | 'serialsNotSpecified' | 'serialDuplicate' | 'serialNotInStock' | 'serialLimitReached'; readonly productId: string }
  | { readonly code: 'tooManyProducts' | 'noCashStorage' | 'multipleCashStorages' }
  | { readonly code: 'ruleMissing'; readonly type: 'L' | 'D' };

/** The anomalies that never refuse or undo anything, even where a movement is never written in part (a manual operation): the data was gone around and the goods moved. */
export const SOFT_ANOMALIES: readonly StockAnomaly['code'][] = Object.freeze(['invalidRatio', 'lotNotSpecified', 'lotShortfall', 'allocationLimit', 'serialsNotSpecified']);

/** What {@link resolveStockLines} returns. */
export interface StockResolution {
  /** The change of the stock of each product (hexadecimal id), in load units, signed (an unload is negative), rounded to {@link STOCK_DECIMALS} decimals; no entry is zero. */
  readonly deltas: Map<string, number>;
  /** What the lines of the tracked products asked for (hexadecimal id of the product), in load units; only the lines that named a lot, a new lot or serial numbers have an entry. */
  readonly allocations: Map<string, LineAllocation>;
  readonly anomalies: StockAnomaly[];
}

/**
 * Rounds a quantity to {@link STOCK_DECIMALS} decimals and turns `-0` into `0`.
 *
 * @param value The quantity.
 * @returns The rounded quantity.
 */
export function roundStock(value: number): number {
  const rounded = Math.round(value * 10 ** STOCK_DECIMALS) / 10 ** STOCK_DECIMALS;
  return rounded === 0 ? 0 : rounded;
}

/** A finite number greater than zero, or `null`. */
const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/**
 * The ids of the products a resolution could not find, so that the caller reads them from the database and resolves again: the walk of the bill of materials is the one of the resolution itself, so there is a single set of rules.
 *
 * @param anomalies The anomalies of a resolution.
 * @returns The ids of the products that were missing, without duplicates.
 */
export function collectCatalogIds(anomalies: readonly StockAnomaly[]): string[] {
  return [...new Set(anomalies.flatMap((anomaly) => (anomaly.code === 'productMissing' ? [anomaly.productId] : [])))];
}

/**
 * Turns lines of products into the change of the stock of each product, in load units. It is a pure function over a catalog the caller has read from the database; it is the only place that knows how a sale unit, a load unit,
 * a bill of materials and a modular menu become a quantity of stock.
 *
 * - A product that is a service is skipped; a product that is not in the catalog is skipped with `productMissing`.
 * - **A product kept in stock** moves only itself (its components and its modular selections are ignored). A line in `sale` units moves `quantity / ratio`; a line in `load` units moves `quantity * qtLoad` of the barcode that was read when it has a
 *   positive `qtLoad`, otherwise `quantity`. A conversion ratio that is not a finite number greater than zero is `1`, with `invalidRatio`.
 * - **A product that is not kept in stock and has a bill of materials** moves its components. The quantity of the parent is expressed in units of its bill: `quantity` for a `sale` line, `quantity * ratio` of the parent for a `load` line. Each component
 *   moves `base * quantity * (1 + waste / 100)` **load units of the component** (never its ratio); a component that is itself not kept in stock and has a bill is expanded with that amount as the base. An invalid waste is `0`.
 * - **The modular selections** of a product that is not kept in stock are resolved as top level `sale` lines of their own quantity (already scaled by the till).
 * - A component that contains an ancestor is skipped with `cycle`; a component deeper than {@link MAX_STOCK_DEPTH} is skipped with `tooDeep`; a component that is not in the catalog is skipped with `productMissing`.
 * - The amounts of a product are summed as they are and rounded once at the end; the products whose change is zero are dropped.
 *
 * @param lines The lines to move (valid: positive quantities).
 * @param direction `unload` makes the change negative, `load` positive.
 * @param catalog The products the lines and their components refer to, by hexadecimal id.
 * @returns The changes and the anomalies found (each once).
 * @example
 * // Cases of 24 (ratio 24): 6 pieces sold unload 0.25, and 6 pieces returned load 0.25.
 * resolveStockLines([{ productId, quantity: 6, unit: 'sale' }], 'unload', catalog).deltas.get(productId); // -0.25
 */
export function resolveStockLines(lines: readonly StockLine[], direction: StockDirection, catalog: ReadonlyMap<string, StockProduct>): StockResolution {
  const sign = direction === 'unload' ? -1 : 1;
  const raw = new Map<string, number>();
  const anomalies = new Map<string, StockAnomaly>();
  const note = (anomaly: Extract<StockAnomaly, { readonly productId: string }>): void => {
    anomalies.set(`${anomaly.code}:${anomaly.productId}`, anomaly);
  };
  const allocations = new Map<string, LineAllocation>();
  const add = (productId: string, amount: number): void => {
    raw.set(productId, (raw.get(productId) ?? 0) + sign * amount);
  };
  /** Keeps what a line asks for, converted like the line is: its lots in the same unit, then every quantity in load units. A soft line also keeps the lot it points to, by id or code, or the one its barcode is the label of. */
  const allocate = (line: StockLine, amount: number, product: StockProduct): void => {
    const lotOfBarcode = line.unit === 'sale' && line.lotRef === undefined && line.lots === undefined && line.newLot === undefined && line.barcode !== undefined ? product.barcode.find((entry) => entry.value === line.barcode && entry.lotId instanceof ObjectId)?.lotId : undefined;
    const soft: SoftLot[] =
      line.lotRef !== undefined
        ? [{ ...(line.lotRef.id === undefined ? {} : { lotId: line.lotRef.id }), ...(line.lotRef.code === undefined ? {} : { code: line.lotRef.code }), ...(line.lotRef.pinned === true ? { pinned: true as const } : {}), via: 'ref', quantity: roundStock(amount) }]
        : lotOfBarcode instanceof ObjectId
          ? [{ lotId: lotOfBarcode.toHexString(), via: 'barcode', quantity: roundStock(amount) }]
          : [];
    if (line.lots === undefined && line.newLot === undefined && line.serials === undefined && soft.length === 0) {
      return;
    }
    const factor = amount / line.quantity;
    const known = allocations.get(line.productId);
    // A line that is only the label of a lot (the barcode that was read) never refuses either.
    const lineSoft = line.soft === true || (lotOfBarcode instanceof ObjectId && line.serials === undefined);
    allocations.set(line.productId, {
      lots: [...(known?.lots ?? []), ...(line.lots ?? []).map((lot) => ({ lotId: lot.lotId, quantity: roundStock(lot.quantity * factor) })), ...(line.newLot === undefined ? [] : [{ lotId: null, newLot: line.newLot, quantity: roundStock(line.quantity * factor) }])],
      ...(line.serials === undefined && known?.serials === undefined ? {} : { serials: [...(known?.serials ?? []), ...(line.serials ?? [])] }),
      ...(soft.length === 0 && known?.softLots === undefined ? {} : { softLots: [...(known?.softLots ?? []), ...soft] }),
      ...((known === undefined ? lineSoft : known.soft === true && lineSoft) ? { soft: true } : {}),
    });
  };
  /** The conversion ratio of a product, `1` (with the anomaly) when it is not usable. */
  const ratioOf = (product: StockProduct, productId: string): number => {
    const ratio = positive(product.measureConversionRatio);
    if (ratio === null) {
      note({ code: 'invalidRatio', productId });
      return 1;
    }
    return ratio;
  };
  /** Moves the components of a product that is not kept in stock, `base` being the number of units of its bill. */
  const expand = (parent: StockProduct, base: number, ancestors: ReadonlySet<string>, depth: number): void => {
    for (const component of parent.bundleProducts) {
      const componentId = component._id.toHexString();
      const child = catalog.get(componentId);
      if (child === undefined) {
        note({ code: 'productMissing', productId: componentId });
      } else if (ancestors.has(componentId)) {
        note({ code: 'cycle', productId: componentId });
      } else if (depth + 1 > MAX_STOCK_DEPTH) {
        note({ code: 'tooDeep', productId: componentId });
      } else if (child.type !== 'service' && typeof component.quantity === 'number' && Number.isFinite(component.quantity)) {
        const waste = typeof component.waste === 'number' && Number.isFinite(component.waste) && component.waste >= 0 ? component.waste : 0;
        const amount = base * component.quantity * (1 + waste / 100);
        if (child.availability['warehouse'] === true) {
          add(componentId, amount);
        } else if (child.bundleProducts.length > 0) {
          expand(child, amount, new Set([...ancestors, componentId]), depth + 1);
        }
      }
    }
  };
  /** Moves a top level line. */
  const move = (line: StockLine): void => {
    const product = catalog.get(line.productId);
    if (product === undefined) {
      note({ code: 'productMissing', productId: line.productId });
    } else if (product.type !== 'service') {
      if (product.availability['warehouse'] === true) {
        if (line.unit === 'sale') {
          const amount = line.quantity / ratioOf(product, line.productId);
          add(line.productId, amount);
          allocate(line, amount, product);
        } else {
          const multiplier = line.barcode === undefined ? null : positive(product.barcode.find((entry) => entry.value === line.barcode)?.qtLoad);
          const amount = line.quantity * (multiplier ?? 1);
          add(line.productId, amount);
          allocate(line, amount, product);
        }
      } else {
        if (product.bundleProducts.length > 0) {
          expand(product, line.unit === 'sale' ? line.quantity : line.quantity * ratioOf(product, line.productId), new Set([line.productId]), 0);
        }
        for (const selection of line.modularSelections ?? []) {
          move({ productId: selection.productId, quantity: selection.quantity, unit: 'sale' });
        }
      }
    }
  };
  for (const line of lines) {
    move(line);
  }
  const deltas = new Map<string, number>();
  for (const [productId, amount] of raw) {
    const rounded = roundStock(amount);
    if (rounded !== 0) {
      deltas.set(productId, rounded);
    }
  }
  return { deltas, allocations, anomalies: [...anomalies.values()] };
}
