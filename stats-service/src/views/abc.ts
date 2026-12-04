import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { MAX_LIMIT } from '../semantic/compile.ts';
import { PRODUCT_FIELDS, figureOf, hasFullCost, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView, ViewParams } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The ABC (Pareto) analysis of the products, ported literally from the backoffice (`categories/abc.ts`): the same plain numbers, the same whole thousandths
 * (`Math.round(value * 1000)`), the same stable sorts, so every share is the same double the page computed.
 */

/** What an ABC analysis classes by. */
export type AbcMeasure = 'revenue' | 'quantity' | 'margin';

/** A class of the ABC analysis. */
export type AbcClass = 'A' | 'B' | 'C';

/** Cumulative share (percent) the class A goes up to. */
export const ABC_A_LIMIT = 80;

/** Cumulative share (percent) the class B goes up to. */
export const ABC_B_LIMIT = 95;

/** The most products the analysis reads (the most rows of a query). */
export const ABC_LIMIT = MAX_LIMIT;

/** The measure the analysis classes by, and sorts its query by, for each {@link AbcMeasure}. */
export const ABC_MEASURES = { revenue: 'lineRevenue', quantity: 'quantity', margin: 'marginAverage' } as const satisfies Record<AbcMeasure, string>;

/** What the query asks for, by what it classes by: the margin also needs the bases of the cost. */
const ABC_FIGURES = {
  revenue: ['lineRevenue'],
  quantity: ['quantity'],
  margin: ['marginAverage', 'lineNet', 'lineNetWithAverageCost', 'lineRevenue'],
} as const satisfies Record<AbcMeasure, readonly string[]>;

/** A line of the ranking. */
export interface AbcLine {
  /** The product: only its id, label, name and code. */
  readonly key: Readonly<Record<string, unknown>>;
  /** The value of the measure of the analysis. */
  readonly value: number;
  /** Its share of the total of the measure (a ratio, 1 being 100%), `null` for a negative margin. */
  readonly share: number | null;
  /** The share of this product and every one before it, `null` for a negative margin. */
  readonly cumulative: number | null;
  /** The class, `null` for a product with a negative margin (listed apart). */
  readonly class: AbcClass | null;
  /** The line sums up the products beyond the limit of the query (the "others" row). */
  readonly others: boolean;
}

/** What a class amounts to. */
export interface AbcClassFigures {
  /** Products of the class that the rows name. */
  readonly count: number;
  /** Their share of the products ranked (a ratio). */
  readonly countShare: number;
  /** Their share of the total of the measure (a ratio), the "others" row included in the class C. */
  readonly valueShare: number;
}

/** The result of the view `abc`. */
export interface AbcResult {
  readonly measure: AbcMeasure;
  /** The measure of the layer the analysis classes by. */
  readonly valueMeasure: (typeof ABC_MEASURES)[AbcMeasure];
  /** The cumulative shares (percent) the classes A and B go up to. */
  readonly limits: { readonly a: number; readonly b: number };
  /** The products in order of the measure, then the "others" row, then the ones with a negative margin. */
  readonly lines: readonly AbcLine[];
  readonly classes: Readonly<Record<AbcClass, AbcClassFigures>>;
  /** The "others" row is in the ranking: the products beyond the limit are not counted one by one. */
  readonly truncated: boolean;
  /** Products with a negative margin, left out of the classes (margin only). */
  readonly negatives: number;
  /** Margin only: the products that do not take part for a missing or partial cost, with their share of the sold. */
  readonly excluded: { readonly count: number; readonly revenueShare: number | null } | null;
}

/** A value as whole thousandths, so that sums and comparisons with the thresholds are exact (the quantities have up to three decimals, the amounts two). */
function milli(value: number): number {
  return Math.round(value * 1000);
}

/**
 * The class a product belongs to: A while the share of the measure *before* adding it is under 80% (so the product that crosses 80% is still an A), B while it
 * is under 95%, C from there on. A product that starts exactly at 80% is a B, one that starts exactly at 95% a C.
 *
 * @param before The measure of the products ranked before it, as whole thousandths.
 * @param base The total of the measure, as whole thousandths (above 0).
 * @returns The class.
 */
export function abcClassOf(before: number, base: number): AbcClass {
  if (before * 100 < ABC_A_LIMIT * base) {
    return 'A';
  }
  return before * 100 < ABC_B_LIMIT * base ? 'B' : 'C';
}

/**
 * The ABC analysis of the rows by product of a query sorted by the measure: each product is ranked by its value and takes the class of {@link abcClassOf} over the
 * cumulative share of the total of the measure, the total being the one of the answer (which includes the rows the limit cut). The "others" row of a cut answer
 * is one line of the class C.
 *
 * Revenue and quantity: every product takes part. Margin: only the products with a full average cost and a margin of zero or more take part, the total is the
 * sum of their margins (the "others" row only when its cost is full too); the ones with a negative margin are listed apart without a class, and the ones without
 * a full cost are counted as excluded, with their share of the sold.
 *
 * @param result The answer of the query by product.
 * @param measure What the analysis classes by.
 * @returns The analysis, `null` when there is nothing to class (no rows, or a total of 0 or less).
 */
export function abcOf(result: QueryResult, measure: AbcMeasure): AbcResult | null {
  const rows: readonly ViewRow[] = result.rows;
  const key = ABC_MEASURES[measure];
  const real = rows.filter((row) => row['product'] !== OTHERS);
  const others = rows.find((row) => row['product'] === OTHERS);
  const valueOf = (row: ViewRow): number => figureOf(row, key) ?? 0;
  const byValue = (x: ViewRow, y: ViewRow): number => valueOf(y) - valueOf(x);

  let ranked: ViewRow[];
  let negatives: ViewRow[] = [];
  let excluded: AbcResult['excluded'] = null;
  let rest: ViewRow | undefined = others;
  let baseMilli: number;
  if (measure === 'margin') {
    const usable = real.filter(hasFullCost);
    ranked = usable.filter((row) => valueOf(row) >= 0).sort(byValue);
    negatives = usable.filter((row) => valueOf(row) < 0).sort((x, y) => valueOf(x) - valueOf(y));
    const unusable = real.filter((row) => !hasFullCost(row));
    rest = others !== undefined && hasFullCost(others) && valueOf(others) >= 0 ? others : undefined;
    const left = others !== undefined && rest === undefined ? [others] : [];
    const soldTotal = result.totals['lineRevenue'] ?? 0;
    const soldLeft = [...unusable, ...left].reduce((sum, row) => sum + milli(figureOf(row, 'lineRevenue') ?? 0), 0);
    excluded = { count: unusable.length, revenueShare: soldTotal > 0 ? soldLeft / milli(soldTotal) : null };
    baseMilli = ranked.reduce((sum, row) => sum + milli(valueOf(row)), 0) + (rest === undefined ? 0 : milli(valueOf(rest)));
  } else {
    ranked = [...real].sort(byValue);
    // the server always answers the total of the measure: the backoffice fallback on the sum of the rows has no case here
    baseMilli = milli(result.totals[key] ?? 0);
  }
  if (baseMilli <= 0) {
    return null;
  }

  const lines: AbcLine[] = [];
  const sums: Record<AbcClass, number> = { A: 0, B: 0, C: 0 };
  const counts: Record<AbcClass, number> = { A: 0, B: 0, C: 0 };
  let cumulative = 0;
  for (const row of ranked) {
    const value = milli(valueOf(row));
    const abcClass = abcClassOf(cumulative, baseMilli);
    cumulative += value;
    sums[abcClass] += value;
    counts[abcClass] += 1;
    lines.push({ key: pickFields(row, PRODUCT_FIELDS), value: valueOf(row), share: value / baseMilli, cumulative: cumulative / baseMilli, class: abcClass, others: false });
  }
  if (rest !== undefined) {
    const value = milli(valueOf(rest));
    cumulative += value;
    sums.C += value;
    lines.push({ key: pickFields(rest, PRODUCT_FIELDS), value: valueOf(rest), share: value / baseMilli, cumulative: cumulative / baseMilli, class: 'C', others: true });
  }
  for (const row of negatives) {
    lines.push({ key: pickFields(row, PRODUCT_FIELDS), value: valueOf(row), share: null, cumulative: null, class: null, others: false });
  }
  const listed = ranked.length;
  const figures = (abcClass: AbcClass): AbcClassFigures => ({
    count: counts[abcClass],
    countShare: listed === 0 ? 0 : counts[abcClass] / listed,
    valueShare: sums[abcClass] / baseMilli,
  });
  return {
    measure,
    valueMeasure: key,
    limits: { a: ABC_A_LIMIT, b: ABC_B_LIMIT },
    lines,
    classes: { A: figures('A'), B: figures('B'), C: figures('C') },
    truncated: others !== undefined,
    negatives: negatives.length,
    excluded,
  };
}

/** The id of the only query of the view. */
const QUERY = 'abc';

/** The view `abc`: one period, one query by product, the analysis by the measure of `params.measure`. */
export const ABC_VIEW: OnePeriodView = {
  id: 'abc',
  sides: 'one',
  reference: 'none',
  params: enumParams({ measure: { values: ['revenue', 'quantity', 'margin'], default: 'revenue', description: 'What the products are classed by: revenue (line revenue), quantity, margin (at the average cost).' } }),
  filters: { fixed: { freeProduct: 'exclude' }, allowed: [] },
  tables: false,
  queries: (params: ViewParams) => {
    const measure = params['measure'] as AbcMeasure;
    return [{ id: QUERY, measures: [...ABC_FIGURES[measure]], dimensions: ['product'], limit: ABC_LIMIT, sort: { measure: ABC_MEASURES[measure], direction: 'desc' } }];
  },
  derive: (results, params) => abcOf(results[QUERY] as QueryResult, params['measure'] as AbcMeasure),
  // the products of the query and the "others" row
  maxLines: ABC_LIMIT + 1,
  guides: ['categories.abc'],
  ...VIEW_TEXTS.abc,
};
