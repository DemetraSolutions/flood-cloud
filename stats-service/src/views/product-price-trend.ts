import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { FOLLOW_UP_MAX_LIMIT, TOP_PRODUCTS, isPeriodValue } from './constants.ts';
import { PRODUCT_FIELDS, figureOf, pickFields, round2 } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import { shownProducts, topProductRows, topProductsQuery } from './products-places.ts';
import type { OnePeriodView, ViewParams } from './registry-types.ts';
import { SHARE_MAX_CELLS } from './shares.ts';
import type { ShareGrain } from './shares.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The average selling price of the best-selling products over time: for each of them, in each period, the line revenue over the quantity (VAT included, after the
 * discounts). Two reads, both limited: the best {@link TOP_PRODUCTS} products of the period, and the products by calendar period, of which only the rows of those products are kept.
 */

/** A product of the trend. */
export interface PriceLine {
  /** The product: its id, label, name and code only. */
  readonly key: Readonly<Record<string, unknown>>;
  /** What the product sold in the period, in every period. */
  readonly revenue: number;
  readonly quantity: number;
  /** The revenue over the quantity of the whole period, `null` when the quantity is 0 or less. */
  readonly averagePrice: number | null;
  /** The price in each period of `times`, `null` where the quantity of the period is 0 or less. */
  readonly prices: ReadonlyArray<number | null>;
  /** The quantity in each period of `times` (0 where the product did not sell). */
  readonly quantities: readonly number[];
  /** The first and the last price that are not `null`. */
  readonly first: number | null;
  readonly last: number | null;
  /** From the first to the last price, as a ratio of the first (0.1 being +10%); `null` with fewer than two prices or a first price of 0. */
  readonly change: number | null;
}

/** The result of the view `productPriceTrend`. */
export interface PriceTrendResult {
  readonly limit: typeof TOP_PRODUCTS;
  readonly grain: ShareGrain;
  /** The periods that have a row of the shown products, oldest first: `YYYY-MM-DD` for a day or a week, `YYYY-MM` for a month. */
  readonly times: readonly string[];
  /** The products, the one that sold the most first. */
  readonly lines: readonly PriceLine[];
  /** The series was too large for its cells: the products that sold the least were left out. */
  readonly cut: boolean;
}

/** A price: the revenue over the quantity rounded to two decimals, `null` when the quantity is 0 or less. */
function priceOf(revenue: number, quantity: number): number | null {
  return quantity > 0 ? round2(revenue / quantity) : null;
}

/**
 * The trend of the price of the best-selling products. The products are the ones of the answer by product; the periods and quantities are the real rows of the
 * answer by period and product that belong to them (a row of another product, the "others" row and a row whose period is not a real one are ignored; two rows of
 * the same period and product add up). The price of a period is its revenue over its quantity, never a `NaN`.
 *
 * @param top Answer of the query by product, sorted by line revenue.
 * @param series Answer of the query by calendar period and product, narrowed by the server to the shown products, with `lineRevenue` and `quantity`.
 * @param grain The calendar dimension of the series.
 * @returns The trend, `null` when no product sold.
 */
export function priceTrendOf(top: QueryResult, series: QueryResult, grain: ShareGrain): PriceTrendResult | null {
  const shown = topProductRows(top);
  if (shown.length === 0) {
    return null;
  }
  const ids = new Set(shown.map((row) => row['product'] as string));
  const rows = (series.rows as readonly ViewRow[]).filter((row) => typeof row['product'] === 'string' && row['product'] !== OTHERS && ids.has(row['product']) && isPeriodValue(grain, row[grain]));
  const times = [...new Set(rows.map((row) => row[grain] as string))].sort();
  const index = new Map(times.map((value, position) => [value, position]));
  const cells = new Map<string, { revenue: number; quantity: number }[]>();
  for (const row of rows) {
    const list = cells.get(row['product'] as string) ?? times.map(() => ({ revenue: 0, quantity: 0 }));
    const cell = list[index.get(row[grain] as string) as number] as { revenue: number; quantity: number };
    cell.revenue += figureOf(row, 'lineRevenue') ?? 0;
    cell.quantity += figureOf(row, 'quantity') ?? 0;
    cells.set(row['product'] as string, list);
  }
  // a series of more cells than the limit keeps the products that sold the most, as the shares do
  const kept = times.length === 0 ? shown : shown.slice(0, Math.floor(SHARE_MAX_CELLS / times.length));
  return {
    limit: TOP_PRODUCTS,
    grain,
    times,
    lines: kept.map((row): PriceLine => {
      const periods = cells.get(row['product'] as string) ?? times.map(() => ({ revenue: 0, quantity: 0 }));
      const prices = periods.map((cell) => priceOf(cell.revenue, cell.quantity));
      const known = prices.filter((price): price is number => price !== null);
      const first = known[0] ?? null;
      const last = known[known.length - 1] ?? null;
      const revenue = figureOf(row, 'lineRevenue') ?? 0;
      const quantity = figureOf(row, 'quantity') ?? 0;
      return {
        key: pickFields(row, PRODUCT_FIELDS),
        revenue,
        quantity,
        averagePrice: priceOf(revenue, quantity),
        prices,
        quantities: periods.map((cell) => Math.round(cell.quantity * 1000) / 1000),
        first,
        last,
        change: first === null || last === null || known.length < 2 || first === 0 ? null : (last - first) / first,
      };
    }),
    cut: kept.length < shown.length,
  };
}

/** The view `productPriceTrend`: one period, the average price of the best-selling products by day, week or month. */
export const PRICE_TREND_VIEW: OnePeriodView = {
  id: 'productPriceTrend',
  sides: 'one',
  reference: 'none',
  params: enumParams({ grain: { values: ['day', 'week', 'month'], default: 'day', description: 'The periods the trend is cut in.' } }),
  filters: { fixed: { freeProduct: 'exclude' }, allowed: [] },
  tables: false,
  queries: () => [topProductsQuery()],
  // the rows of the shown products by period: at most 20 products by the points of a period of 366 days, never cut
  followUps: [{ products: shownProducts, queries: (_read, params: ViewParams) => [{ id: 'series', measures: ['lineRevenue', 'quantity'], dimensions: [params['grain'] as ShareGrain, 'product'], limit: FOLLOW_UP_MAX_LIMIT, sort: { measure: 'lineRevenue', direction: 'desc' } }] }],
  derive: (results, params) => priceTrendOf(results['top'] as QueryResult, results['series'] as QueryResult, params['grain'] as ShareGrain),
  // the periods of a series are the longest list of the result
  maxLines: 1000,
  maxCells: SHARE_MAX_CELLS,
  guides: ['categories.priceTrend'],
  ...VIEW_TEXTS.productPriceTrend,
};
