import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { isRecord } from '../groups/catalogs/kit.ts';
import { plainBarcodeRows } from '../products/products.barcodes.ts';
import { roundStock } from '../stock/stock.resolve.ts';
import type { MovedProduct } from './warehouse-reports.repository.ts';
import { VALUATION_FIELDS } from './warehouse-reports.expressions.ts';
import { movementDetail, totalAmountOf } from './warehouse.mapper.ts';
import type { MovementDetail } from './warehouse.mapper.ts';

/** Longest text a row of a report shows: the documents of the legacy are not trusted to be short. */
const MAX_TEXT = 500;

/** What every row of a report of the stock says of the product: who it is, its units and the ratio between them. */
export interface ProductIdentity {
  readonly id: string;
  /** The name in the language of the caller, `null` when the product has none. */
  readonly name: string | null;
  readonly code: string | null;
  /** The first barcode of the product. */
  readonly barcode: string | null;
  /** The unit of load, in which the stock is kept. */
  readonly loadUnit: string | null;
  /** The unit of sale (`measureDownload`). */
  readonly saleUnit: string | null;
  /** How many units of sale are in a unit of load; `1` when the stored ratio is not a finite number greater than zero. */
  readonly ratio: number;
}

/** A row of the current stock of a storage. The stock is `null` (and `anomaly` true) when the stored value is not a finite number; such a row has no value and is never in a total. */
export interface StockRow extends ProductIdentity {
  /** The minimum stock of the product in the storage (`null` for none). */
  readonly min: number | null;
  /** The maximum stock of the product in the storage (`null` for none). */
  readonly max: number | null;
  /** The stock in the unit of load. */
  readonly quantityLoad: number | null;
  /** The stock in the unit of sale (the stock in the unit of load times the ratio). */
  readonly quantitySale: number | null;
  /** The unit cost, in the unit of load, at the valuation asked for; `null` when the stock is not valued. */
  readonly unitCost: number | null;
  /** The stock at the unit cost, two decimals; `null` when the stock is not valued or is an anomaly. */
  readonly value: number | null;
  /** Whether the stored stock is not a number (a historical `NaN`). */
  readonly anomaly: boolean;
}

/** A row of the stock of a storage at a date: the quantity the movements up to the date add up to, valued at the weighted average cost of the loads with a supplier up to the date (`0` when there is none). */
export interface StockAtDateRow extends ProductIdentity {
  /** The stock in the unit of load. */
  readonly quantityLoad: number;
  /** The stock in the unit of sale. */
  readonly quantitySale: number;
  /** The weighted average cost, in the unit of load, of the loads with a supplier up to the date; `0` for none. */
  readonly unitCost: number;
  /** The stock at the unit cost, two decimals. */
  readonly value: number;
}

/** A stored finite number, `null` for anything else. */
const numberOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null);

/** A stored text, cut at {@link MAX_TEXT}; `null` for anything else and for an empty one. */
const textOf = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw.slice(0, MAX_TEXT) : null);

/** An amount rounded to two decimals, with no negative zero. */
const money = (value: number): number => Math.round(value * 100) / 100 + 0;

/** The identity of a product read with {@link stockProjection}. */
function identityOf(product: Document): ProductIdentity {
  // The first barcode of the product itself: the barcode of a lot (D-42) is not it.
  const first = plainBarcodeRows(product['barcode'])[0];
  const stored = numberOf(product['measureConversionRatio']);
  return {
    id: (product['_id'] as ObjectId).toHexString(),
    name: textOf(product['title']),
    code: textOf(product['code']),
    barcode: isRecord(first) ? textOf(first['value']) : null,
    loadUnit: textOf(product['measureLoad']),
    saleUnit: textOf(product['measureDownload']),
    ratio: stored !== null && stored > 0 ? stored : 1,
  };
}

/** The entry of a storage of a place in the stock of a product, `null` when there is none. */
function entryOf(product: Document, placeId: ObjectId, storageId: ObjectId): Document | null {
  const places = isRecord(product['quantity']) ? product['quantity'] : {};
  const storages = places[`__${placeId.toHexString()}`];
  const entry = isRecord(storages) ? storages[`__${storageId.toHexString()}`] : undefined;
  return isRecord(entry) ? entry : null;
}

/**
 * A row of the current stock, read tolerantly (the documents are the legacy's). A product that was never moved in the storage has a stock of `0`; a stock that is not a finite number (a historical `NaN`) is an anomaly: its quantities and its value are `null`.
 *
 * @param product The product as the page read it.
 * @param placeId The point of sale.
 * @param storageId The storage.
 * @param valuation The cost the stock is valued at; `none` leaves the cost and the value `null`.
 */
export function stockRow(product: Document, placeId: ObjectId, storageId: ObjectId, valuation: keyof typeof VALUATION_FIELDS | 'none'): StockRow {
  const identity = identityOf(product);
  const entry = entryOf(product, placeId, storageId);
  const raw: unknown = entry?.['value'];
  const stock = raw === undefined || raw === null ? 0 : numberOf(raw);
  const costs = isRecord(product['lastAveragePrice']) && isRecord(product['lastAveragePrice']['total']) ? product['lastAveragePrice']['total'] : {};
  const unitCost = valuation === 'none' ? null : (numberOf(costs[VALUATION_FIELDS[valuation]]) ?? 0);
  return {
    ...identity,
    min: numberOf(entry?.['min']),
    max: numberOf(entry?.['max']),
    quantityLoad: stock === null ? null : roundStock(stock),
    quantitySale: stock === null ? null : roundStock(stock * identity.ratio),
    unitCost,
    value: stock === null || unitCost === null ? null : money(stock * unitCost),
    anomaly: stock === null,
  };
}

/**
 * A row of the stock at a date: the product and what the movements up to the date did to it (nothing for a product with none).
 *
 * @param product The product as the page read it.
 * @param moved What the movements of the storage did to it, `undefined` when there is none.
 */
export function stockAtDateRow(product: Document, moved: MovedProduct | undefined): StockAtDateRow {
  const identity = identityOf(product);
  const quantity = moved?.quantity ?? 0;
  const unitCost = moved !== undefined && moved.costQuantity > 0 ? money(moved.cost / moved.costQuantity) : 0;
  return { ...identity, quantityLoad: roundStock(quantity), quantitySale: roundStock(quantity * identity.ratio), unitCost, value: money(quantity * unitCost) };
}

/**
 * A movement as the printout shows it: the detail of the movement (header, author, lines) with, when a product was asked for, only the lines of that product.
 *
 * @param stored The movement as the print projection reads it.
 * @param productId The product whose lines are kept, `undefined` to keep all of them.
 */
export function printedMovement(stored: Document, productId: ObjectId | undefined): MovementDetail {
  const detail = movementDetail(stored);
  if (productId === undefined) {
    return detail;
  }
  const lines = detail.lines.filter((line) => line.product.id === productId.toHexString());
  return { ...detail, lines, totalAmount: totalAmountOf(lines) };
}

/**
 * The total of two decimals of an amount the database added up (the sum of many decimal numbers carries noise).
 *
 * @param value The sum.
 */
export const totalMoney = (value: number): number => money(value);

/**
 * A quantity the database added up, rounded to the six decimals the stock keeps.
 *
 * @param value The sum.
 */
export const totalQuantity = (value: number): number => roundStock(value);
