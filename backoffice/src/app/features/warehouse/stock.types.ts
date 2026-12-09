import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The stock a report keeps: every product, the ones with stock, a negative one, none, none or some, and the ones below their minimum. */
export const STOCK_QUANTITIES = ['all', 'positive', 'negative', 'zero', 'nonNegative', 'belowMin'] as const;

/** A filter of the stock quantity. */
export type StockQuantity = (typeof STOCK_QUANTITIES)[number];

/** The cost a stock is valued at: weighted average, average, last price, or none. */
export const STOCK_VALUATIONS = ['weighted', 'average', 'last', 'none'] as const;

/** A valuation of the stock. */
export type StockValuation = (typeof STOCK_VALUATIONS)[number];

/** What every row of a stock report says of the product. */
export interface StockProduct {
  readonly id: string;
  readonly name: string | null;
  readonly code: string | null;
  readonly barcode: string | null;
  /** The unit the stock is kept in (load). */
  readonly loadUnit: string | null;
  /** The unit of sale. */
  readonly saleUnit: string | null;
  /** How many units of sale are in a unit of load. */
  readonly ratio: number;
}

/** A row of the current stock (`GET …/warehouse/stock`); a stock that is not a number has `null` quantities and `anomaly`. */
export interface StockRow extends StockProduct {
  readonly min: number | null;
  readonly max: number | null;
  readonly quantityLoad: number | null;
  readonly quantitySale: number | null;
  readonly unitCost: number | null;
  readonly value: number | null;
  readonly anomaly: boolean;
}

/** The totals of the current stock (`GET …/warehouse/stock/summary`). */
export interface StockSummary {
  readonly products: number;
  readonly anomalies: number;
  readonly quantityLoad: number;
  readonly quantitySale: number;
  readonly value: number | null;
  readonly belowMin: number;
  readonly negative: number;
}

/** A row of the stock at a date (`GET …/warehouse/stock-at-date`). */
export interface StockAtDateRow extends StockProduct {
  readonly quantityLoad: number;
  readonly quantitySale: number;
  readonly unitCost: number;
  readonly value: number;
}

/** The answer of the stock at a date: the page, and whether the stock could be rebuilt. */
export interface StockAtDateAnswer {
  readonly data: readonly StockAtDateRow[];
  readonly page: { readonly limit: number; readonly next: string | null };
  /** `false` when the storage was reset after the date: the movements before the reset are gone. */
  readonly complete: boolean;
  /** When the last reset ended (only when `complete` is `false`). */
  readonly resetAt: string | null;
}

/** What is wrong with a row of the current stock, if anything. */
export type StockAlert = 'anomaly' | 'negative' | 'belowMin';

/**
 * What stands out in a row of the stock: a stock that is not a number, a negative one, or one below the minimum (in that order of weight).
 *
 * @param row The row.
 * @returns The alert, `null` for an ordinary row.
 */
export function stockAlert(row: StockRow): StockAlert | null {
  if (row.anomaly || row.quantityLoad === null) {
    return 'anomaly';
  }
  if (row.quantityLoad < 0) {
    return 'negative';
  }
  return row.min !== null && row.quantityLoad < row.min ? 'belowMin' : null;
}

/**
 * The tone of the badge of an alert (the text says the same in words).
 *
 * @param alert The alert.
 */
export function alertTone(alert: StockAlert): BadgeTone {
  return alert === 'belowMin' ? 'warning' : 'danger';
}

/**
 * The name of a product of a report: its name, else its code, else the dash is left to the caller.
 *
 * @param product The product.
 */
export function productLabel(product: Pick<StockProduct, 'name' | 'code'>): string | null {
  return product.name ?? product.code;
}
