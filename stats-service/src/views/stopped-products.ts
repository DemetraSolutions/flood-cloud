import type { Document } from 'mongodb';
import { ZERO, add, compare, fromValue, roundHalfAwayFromZero, toNumber } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { finite, localizedText } from '../semantic/expressions.ts';
import { cleanLabel } from '../semantic/reference.ts';
import type { ActiveCalendar } from '../semantic/slices.ts';
import { PERIMETER_QUERY, byText, charge, smaller, forEachRow, itemStages, saleStages, splitProgress, readSlices, withBudget } from './baskets.ts';
import { enumParams } from './params.ts';
import type { ComputeInput, ComputedView, PreviousPeriod } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The products that stopped selling: sold in the period right before the chosen one (of the same length) and not at all in the chosen one, read from the raw sales (a product
 * counts as sold in a sale when one of its lines has a quantity left after the returns; free-text lines and the amount no line could take are not products). The chosen period is
 * read first and gives the set of the products that sold; the period before is read after it and only the products NOT in that set are kept, so the memory holds the products that stopped
 * (and the sold ones), never both periods. Nothing is cut silently: the totals are over ALL the stopped products and a read that holds too many keys is refused.
 */

/** Most stopped products the result lists (the largest by what they sold in the period before). */
export const STOPPED_MAX = 200;

/** One product that stopped selling. */
export interface StoppedProduct {
  /** The product: its id (or `code:` and its code for a line with no id), its code and its name. */
  readonly key: { readonly product: string; readonly productCode: string | null; readonly productName: string | null };
  /** What it sold in the period before: the revenue of its lines, the quantity and the number of sales it was in. */
  readonly previousRevenue: number;
  readonly previousQuantity: number;
  readonly previousSales: number;
  /** The last accounting day it sold in the period before. */
  readonly lastSoldDay: string | null;
}

/** The result of the view `stoppedProducts`. */
export interface StoppedProductsResult {
  /** The accounting days of the period before. */
  readonly previousDays: { readonly from: string; readonly to: string };
  /** The stopped products, the one that sold the most in the period before first, at most {@link STOPPED_MAX}. */
  readonly products: readonly StoppedProduct[];
  /** The figures of ALL the stopped products, not only the listed ones. */
  readonly totals: { readonly products: number; readonly previousRevenue: number };
  /** The distinct products that sold in the chosen period. */
  readonly soldProducts: number;
  /** More products stopped than the list holds. */
  readonly truncated: boolean;
}

/** What is held of a product that stopped while the period before is read (exact sums). */
export interface Held {
  sales: number;
  revenue: Decimal;
  quantity: Decimal;
  last: string;
  code: string | null;
  name: string | null;
}

/** A sum of the lines as an exact decimal of the database. */
const exact = (field: string): Document => ({ $convert: { input: finite(field), to: 'decimal', onError: 0, onNull: 0 } });

/**
 * The aggregation of a slice of the chosen period: the distinct products that sold in it, one row `{ _id: product }` each.
 *
 * @param slice The places of the slice.
 * @param um Whether the non-fiscal sales are read as well.
 * @returns The pipeline.
 */
export function soldPipeline(slice: readonly ActiveCalendar[], um: boolean): Document[] {
  return [...saleStages(slice, um), ...itemStages('product'), { $project: { _id: 0, _items: 1 } }, { $unwind: '$_items' }, { $group: { _id: '$_items' } }];
}

/**
 * The aggregation of a slice of the period before: for each product the number of sales it is in (a product repeated in a sale counts once: the first line of the product in the sale
 * counts it), the revenue and the quantity of its lines, its last accounting day, and its code and name as the lines copied them.
 *
 * @param slice The places of the slice.
 * @param um Whether the non-fiscal sales are read as well.
 * @param lang Two-letter language of the names.
 * @returns The pipeline; the rows are `{ _id: product, n, rev, qty, last, code, name }`.
 */
export function previousPipeline(slice: readonly ActiveCalendar[], um: boolean, lang: string): Document[] {
  return [
    ...saleStages(slice, um),
    ...itemStages('product'),
    { $project: { _id: 0, _keys: 1, _day: 1, '_lines.code': 1, '_lines.name': 1, '_lines.rev': 1, '_lines.qty': 1 } },
    { $unwind: { path: '$_lines', includeArrayIndex: '_li' } },
    { $addFields: { _k: { $arrayElemAt: ['$_keys', '$_li'] } } },
    { $match: { _k: { $ne: null } } },
    {
      $group: {
        _id: '$_k',
        n: { $sum: { $cond: [{ $eq: [{ $indexOfArray: ['$_keys', '$_k'] }, '$_li'] }, 1, 0] } },
        rev: { $sum: exact('$_lines.rev') },
        qty: { $sum: exact('$_lines.qty') },
        last: { $max: '$_day' },
        code: { $min: '$_lines.code' },
        name: { $min: localizedText('$_lines.name', lang) },
      },
    },
  ];
}

/** Adds the row of a product of one slice of the period before to what is held of it. */
function hold(stopped: Map<string, Held>, row: Document): void {
  const key = row['_id'] as string;
  const held = stopped.get(key) ?? { sales: 0, revenue: ZERO, quantity: ZERO, last: '', code: null, name: null };
  held.sales += row['n'] as number;
  held.revenue = add(held.revenue, fromValue(row['rev']));
  held.quantity = add(held.quantity, fromValue(row['qty']));
  held.last = [held.last, row['last'] as string].sort(byText).at(-1) as string;
  held.code = smaller(held.code, row['code']);
  held.name = smaller(held.name, row['name']);
  stopped.set(key, held);
}

/**
 * Builds the result from what was read.
 *
 * @param stopped The products that sold in the period before and not in the chosen one.
 * @param seen Whether any product sold in the period before.
 * @param sold How many distinct products sold in the chosen period.
 * @param previous The days of the period before.
 * @returns The result, `null` when no product sold in the period before.
 */
export function stoppedProductsOf(stopped: ReadonlyMap<string, Held>, seen: boolean, sold: number, previous: PreviousPeriod['days']): StoppedProductsResult | null {
  if (!seen) {
    return null;
  }
  const money = (value: Decimal): number => toNumber(roundHalfAwayFromZero(value, 2));
  // the order of the keys first, then the stable sort by revenue: the products that sold the same keep the order of their keys
  const ranked = [...stopped].sort(([a], [b]) => byText(a, b)).sort(([, a], [, b]) => compare(b.revenue, a.revenue));
  return {
    previousDays: { from: previous.from, to: previous.to },
    products: ranked.slice(0, STOPPED_MAX).map(([key, held]) => ({
      key: { product: key, productCode: held.code === null ? null : cleanLabel(held.code), productName: held.name === null ? null : cleanLabel(held.name) },
      previousRevenue: money(held.revenue),
      previousQuantity: toNumber(roundHalfAwayFromZero(held.quantity, 3)),
      previousSales: held.sales,
      lastSoldDay: held.last,
    })),
    totals: { products: stopped.size, previousRevenue: money(ranked.reduce((sum, [, held]) => add(sum, held.revenue), ZERO)) },
    soldProducts: sold,
    truncated: stopped.size > STOPPED_MAX,
  };
}

/**
 * Reads the chosen period and the one before and derives the stopped products.
 *
 * @param input The perimeter and the limits; `previous` is always there for this view.
 * @param onProgress Told before the first slice and after every slice of both reads.
 * @returns The result, `null` when no product sold in the period before.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` and `503 BUSY` as a plain query.
 */
export async function readStoppedProducts(input: ComputeInput, onProgress?: ProgressListener): Promise<StoppedProductsResult | null> {
  const previous = input.previous as PreviousPeriod;
  const progress = splitProgress(onProgress);
  return withBudget(input, async (budget) => {
    const sold = new Set<string>();
    await readSlices(input, input.calendars, (slice) => soldPipeline(slice, input.um), (rows) =>
      forEachRow(rows, async (row) => {
        const key = row['_id'] as string;
        if (!sold.has(key)) {
          await charge(budget, 0);
          sold.add(key);
        }
      }),
    progress.first);
    const stopped = new Map<string, Held>();
    let seen = false;
    await readSlices(input, previous.calendars, (slice) => previousPipeline(slice, input.um, input.lang), (rows) => {
      if (rows.length > 0) {
        seen = true;
      }
      return forEachRow(rows, async (row) => {
        const key = row['_id'] as string;
        if (sold.has(key)) {
          return;
        }
        if (!stopped.has(key)) {
          await charge(budget, 6);
        }
        hold(stopped, row);
      });
    }, progress.second);
    return stoppedProductsOf(stopped, seen, sold.size, previous.days);
  });
}

/** The view `stoppedProducts`: one period, the products of the period right before that did not sell in it. */
export const STOPPED_PRODUCTS_VIEW: ComputedView = {
  id: 'stoppedProducts',
  sides: 'one',
  reference: 'none',
  previous: true,
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [PERIMETER_QUERY],
  compute: readStoppedProducts,
  maxLines: STOPPED_MAX,
  guides: ['categories.stoppedProducts'],
  ...VIEW_TEXTS.stoppedProducts,
};
