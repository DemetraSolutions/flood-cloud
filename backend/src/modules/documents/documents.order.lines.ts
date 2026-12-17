import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { StockLine } from '../stock/stock.resolve.ts';
import { trackingLineFields } from './documents.tracking.ts';
import type { LineTracking } from './documents.tracking.ts';

/**
 * What the two actions of a supplier order (`doc/Tasks.md` step DOC8a) read of its stored lines: the rows of the file for the supplier (the Logista export) and the lines the warehouse is loaded with. Pure functions of the stored `records`; nothing here reads or writes the
 * database.
 *
 * @module
 */

/** The most decimals the quantity of the export has (the legacy rounded to six). */
const QUANTITY_DECIMALS = 6;

/** Whether a stored value is a number above zero. */
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** The lines of a stored document as plain records (anything that is not a record is left out, keeping the position of the others). */
const recordsOf = (document: Document): readonly (Document | null)[] =>
  Array.isArray(document['records']) ? (document['records'] as unknown[]).map((record) => (typeof record === 'object' && record !== null && !Array.isArray(record) ? (record as Document) : null)) : [];

/** The id of a product of a line: an `ObjectId`, or the 24 hexadecimal characters the legacy may have stored as text; `null` for anything else. */
const idObjectOf = (raw: unknown): ObjectId | null => (raw instanceof ObjectId ? raw : typeof raw === 'string' && /^[0-9a-f]{24}$/.test(raw) ? ObjectId.createFromHexString(raw) : null);

/** The code of a line as the supplier knows it: the text of `code`, trimmed; `''` when the line has none. */
const codeOf = (record: Document): string => (typeof record['code'] === 'string' ? record['code'].trim() : typeof record['code'] === 'number' && Number.isFinite(record['code']) ? String(record['code']) : '');

/** One line of the file for the supplier. */
export interface LogistaRow {
  /** The code of the product (the AAMS code of the tobacco price list, kept in `code` of the line). */
  readonly code: string;
  /** The quantity in the unit of load (the sale quantity over the conversion ratio, to six decimals); the quantity of the line when the product has no ratio or it is `1`. */
  readonly quantity: number;
}

/** What the export of an order is made of. */
export interface LogistaLines {
  /** The lines that have a code, in the order of the document. */
  readonly rows: readonly LogistaRow[];
  /** The positions (from 1) of the lines that were left out because they have no code: free lines, and products without one. */
  readonly skipped: readonly number[];
}

/**
 * The ids of the products of the lines that have a code and a quantity but whose own conversion ratio is not stored in the line: the ratio of their product is read to work the quantity out (the legacy read it from the product too).
 *
 * @param document The stored order.
 */
export function productsNeedingRatio(document: Document): ObjectId[] {
  const found = new Map<string, ObjectId>();
  for (const record of recordsOf(document)) {
    const id = record === null ? null : idObjectOf(record['_id']);
    if (record !== null && id !== null && record['freeProduct'] !== true && codeOf(record) !== '' && !positive(record['measureConversionRatio'])) {
      found.set(id.toHexString(), id);
    }
  }
  return [...found.values()];
}

/**
 * The rows of the file for the supplier, as the legacy wrote them: the code of the line and its quantity divided by the conversion ratio when the ratio is above zero and not `1` (to six decimals); a free line has no ratio. A line with no code is not a row: its position is in
 * `skipped`, so the caller can tell the user instead of dropping it silently (the legacy wrote it with an empty code, which the supplier cannot read).
 *
 * @param document The stored order.
 * @param ratios The conversion ratios of the products, by hexadecimal id, for the lines that do not carry their own.
 */
export function logistaLinesOf(document: Document, ratios: ReadonlyMap<string, unknown>): LogistaLines {
  const rows: LogistaRow[] = [];
  const skipped: number[] = [];
  recordsOf(document).forEach((record, index) => {
    const code = record === null ? '' : codeOf(record);
    if (record === null || code === '') {
      skipped.push(index + 1);
      return;
    }
    const quantity = positive(record['qt']) ? record['qt'] : 0;
    const id = idObjectOf(record['_id']);
    const stored: unknown = positive(record['measureConversionRatio']) ? record['measureConversionRatio'] : id === null ? undefined : ratios.get(id.toHexString());
    const ratio = record['freeProduct'] === true || !positive(stored) ? 1 : stored;
    rows.push({ code, quantity: ratio === 1 ? quantity : Number((quantity / ratio).toFixed(QUANTITY_DECIMALS)) });
  });
  return { rows, skipped };
}

/** A line of an order that loads the warehouse, with the position of the record it is made from. */
export interface OrderStockLine {
  /** The position of the record in the order. */
  readonly index: number;
  readonly line: StockLine;
}

/**
 * The lines that load the warehouse with an order, each with the position of its record: every line of a product, in the unit of load the line carries (`qtLoad`, for an order made in that unit) or else in sale units, which the stock converts with the ratio of the product. A free
 * line moves nothing; the stock service decides what a product that is not kept in stock, a service or a kit does. The lots and serial numbers a body named for a position (step LT3) go with its line.
 *
 * @param document The stored order.
 * @param tracking What the body said of the lots and serial numbers of the lines, by position of the record.
 */
export function orderStockLines(document: Document, tracking: ReadonlyMap<number, LineTracking> = new Map()): OrderStockLine[] {
  const lines: OrderStockLine[] = [];
  recordsOf(document).forEach((record, index) => {
    const id = record === null ? null : idObjectOf(record['_id']);
    if (record === null || id === null || record['freeProduct'] === true) {
      return;
    }
    const extra = trackingLineFields(tracking.get(index));
    if (positive(record['qtLoad'])) {
      lines.push({ index, line: { productId: id.toHexString(), quantity: record['qtLoad'], unit: 'load', ...extra } });
    } else if (positive(record['qt'])) {
      lines.push({ index, line: { productId: id.toHexString(), quantity: record['qt'], unit: 'sale', ...extra } });
    }
  });
  return lines;
}

/**
 * The lines that load the warehouse with an order, without the positions (see {@link orderStockLines}).
 *
 * @param document The stored order.
 */
export function stockLinesOf(document: Document): StockLine[] {
  return orderStockLines(document).map((entry) => entry.line);
}
