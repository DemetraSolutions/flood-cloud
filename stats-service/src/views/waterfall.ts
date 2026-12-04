import type { Comparison, CompareResult, CompareRow } from '../compare/compare.merge.ts';
import { MAX_LIMIT } from '../semantic/compile.ts';
import { CATEGORY_FIELDS, PLACE_FIELDS, pickFields } from './fields.ts';
import { enumParams } from './params.ts';
import type { ComparedView, ViewQuery } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The waterfalls of the comparison of two perimeters, ported literally from the backoffice (`compare/waterfall.ts` and `roundedQuotient` of
 * `compare/compare-views.ts`): every amount is turned into whole cents with `BigInt(Math.round(amount * 100))`, the arithmetic is on `bigint`, and the euros
 * are `Number(cents) / 100`.
 */

/** Rows of a ranking a side reads (the most rows of a query). */
export const RANK_LIMIT = MAX_LIMIT;

/** The rows a waterfall by contribution names one by one. */
export const TOP = 10;

/** Most rows of a table by company, store or operator. */
export const BREAKDOWN_LIMIT = 200;

/** The measures of the total, in order. */
export const TOTAL_MEASURES = ['revenue', 'salesCount', 'averageTicket', 'covers', 'refundAmount', 'discount'] as const;

/** The query of the totals: the waterfall of the ticket reads `revenue` and `salesCount`. */
const TOTAL_QUERY: ViewQuery = { id: 'total', measures: [...TOTAL_MEASURES] };

/** A ranking by a line dimension, read whole so the change of each row is exact. */
const ranking = (id: string, dimension: string): ViewQuery => ({ id, measures: ['lineRevenue'], dimensions: [dimension], limit: RANK_LIMIT, sort: { measure: 'lineRevenue', direction: 'desc' } });

/** A breakdown by a sale dimension. */
const breakdown = (id: string, dimension: string): ViewQuery => ({ id, measures: ['revenue'], dimensions: [dimension], limit: BREAKDOWN_LIMIT, sort: { measure: 'revenue', direction: 'desc' } });

/** The eight queries of the comparison page (`COMPARE_QUERIES` of the backoffice): read whole when the raw results are asked for. */
export const COMPARE_QUERIES: readonly ViewQuery[] = [
  TOTAL_QUERY,
  { id: 'byDay', measures: ['revenue'], dimensions: ['day'], limit: 400 },
  ranking('products', 'product'),
  ranking('categories', 'category'),
  ranking('departments', 'department'),
  breakdown('companies', 'company'),
  breakdown('places', 'place'),
  breakdown('operators', 'operator'),
];

/** The three queries the waterfalls read: the same definitions as in {@link COMPARE_QUERIES}, so the numbers do not depend on `tables`. */
export const WATERFALL_QUERIES: readonly ViewQuery[] = COMPARE_QUERIES.filter((query) => ['total', 'categories', 'places'].includes(query['id'] as string));

/** The kind of a step of a waterfall. */
export type StepKind = 'start' | 'volume' | 'ticket' | 'row' | 'others' | 'end';

/** A step of a waterfall: euros (the start and end totals, or a signed change). */
export interface WaterfallStep {
  readonly kind: StepKind;
  readonly value: number;
  /** The row of a `row` step: only the fields of its dimension (id and label). */
  readonly key?: Readonly<Record<string, unknown>>;
}

/** A waterfall: the steps add up from the start to the end exactly to the cent. */
export interface Waterfall {
  readonly steps: readonly WaterfallStep[];
}

/** The result of the view `compareWaterfalls`: each waterfall is `null` when there is nothing to show. */
export interface WaterfallsResult {
  readonly ticket: Waterfall | null;
  readonly categories: Waterfall | null;
  readonly places: Waterfall | null;
}

/** Amounts are euros with cents: all the arithmetic is on whole cents. */
const CENTS = 100;

/** An amount in euros as whole cents. */
function cents(amount: number): bigint {
  return BigInt(Math.round(amount * CENTS));
}

/** Whole cents as euros. */
function euros(amount: bigint): number {
  return Number(amount) / CENTS;
}

/**
 * `numerator / denominator` rounded half away from zero, on whole numbers.
 *
 * @param numerator The numerator.
 * @param denominator The denominator (not 0).
 * @returns The rounded quotient.
 */
export function roundedQuotient(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n !== denominator < 0n ? -1n : 1n;
  const [n, d] = [numerator < 0n ? -numerator : numerator, denominator < 0n ? -denominator : denominator];
  return sign * ((2n * n + d) / (2n * d));
}

/**
 * From the sold of A to the sold of B in two effects, split symmetrically: the one of the different number of sales (`(nB − nA) × (tA + tB) / 2`, `t` being the
 * average ticket of a side) and the one of the different average ticket (the rest of the difference, so the steps add up to the cent). With no sales on one side
 * the whole difference is the effect of the number of sales.
 *
 * @param totals The totals of the comparison: `revenue` and `salesCount` are read.
 * @returns The four steps, or `null` when there is nothing to show (no sales and no revenue on both sides, or no totals).
 */
export function ticketWaterfall(totals: Readonly<Record<string, Comparison>>): Waterfall | null {
  const revenue = totals['revenue'];
  const sales = totals['salesCount'];
  if (revenue === undefined || sales === undefined) {
    return null;
  }
  const [ra, rb] = [cents(revenue.a), cents(revenue.b)];
  const [na, nb] = [BigInt(Math.round(sales.a)), BigInt(Math.round(sales.b))];
  if (na === 0n && nb === 0n && ra === 0n && rb === 0n) {
    return null;
  }
  const diff = rb - ra;
  const volume = na === 0n || nb === 0n ? diff : roundedQuotient((nb - na) * (ra * nb + rb * na), 2n * na * nb);
  return {
    steps: [
      { kind: 'start', value: euros(ra) },
      { kind: 'volume', value: euros(volume) },
      { kind: 'ticket', value: euros(diff - volume) },
      { kind: 'end', value: euros(rb) },
    ],
  };
}

/**
 * From the total of A to the total of B by contribution: the ten rows that changed the most (by the size of the difference, the server's order on ties), then a
 * step for all the rest (the "others" row, the rows after the tenth and what the server cut), present only when it is not zero.
 *
 * @param result The comparison of a breakdown or a ranking.
 * @param measure The measure of the waterfall.
 * @param fields The fields of the dimension a row step carries.
 * @returns The steps, or `null` when there is nothing to show (no total of the measure, or A and B are 0 with no row that changed).
 */
export function contributionWaterfall(result: CompareResult, measure: string, fields: readonly string[]): Waterfall | null {
  const total = result.totals[measure];
  if (total === undefined) {
    return null;
  }
  const changes = result.rows
    .filter((row) => !row.others)
    .map((row) => ({ row, diff: cents((row.values[measure] as Comparison).diff) }))
    .filter((change) => change.diff !== 0n);
  const abs = (value: bigint): bigint => (value < 0n ? -value : value);
  const top = changes.sort((x, y) => (abs(y.diff) > abs(x.diff) ? 1 : abs(y.diff) < abs(x.diff) ? -1 : 0)).slice(0, TOP);
  const [start, end] = [cents(total.a), cents(total.b)];
  const rest = end - start - top.reduce((sum, change) => sum + change.diff, 0n);
  if (top.length === 0 && start === 0n && end === 0n) {
    return null;
  }
  return {
    steps: [
      { kind: 'start', value: euros(start) },
      ...top.map((change): WaterfallStep => ({ kind: 'row', value: euros(change.diff), key: pickFields(change.row as CompareRow, fields) })),
      ...(rest === 0n ? [] : [{ kind: 'others', value: euros(rest) } as const]),
      { kind: 'end', value: euros(end) },
    ],
  };
}

/**
 * The three waterfalls of the comparison: the ticket from the totals, the contribution of the categories (line revenue) and of the stores (revenue).
 *
 * @param results The comparison of each query by its id ({@link WATERFALL_QUERIES} at least).
 * @returns The waterfalls.
 */
export function waterfallsOf(results: Readonly<Record<string, CompareResult>>): WaterfallsResult {
  return {
    ticket: ticketWaterfall((results['total'] as CompareResult).totals),
    categories: contributionWaterfall(results['categories'] as CompareResult, 'lineRevenue', CATEGORY_FIELDS),
    places: contributionWaterfall(results['places'] as CompareResult, 'revenue', PLACE_FIELDS),
  };
}

/** The view `compareWaterfalls`: two free perimeters (A may refer to B), the three waterfalls, and the raw results of the page when `tables` is asked for. */
export const WATERFALLS_VIEW: ComparedView = {
  id: 'compareWaterfalls',
  sides: 'two',
  params: enumParams({}),
  filters: { allowed: ['operators'] },
  tables: true,
  queries: (_params, tables) => (tables ? COMPARE_QUERIES : WATERFALL_QUERIES),
  derive: (results) => waterfallsOf(results),
  // the start, the ten rows, the rest and the end
  maxLines: TOP + 3,
  guides: ['compare.ticketWaterfall', 'compare.contribution'],
  ...VIEW_TEXTS.compareWaterfalls,
};
