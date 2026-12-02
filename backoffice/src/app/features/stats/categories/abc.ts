import { OTHERS, StatsResult, StatsRow } from '../stats.types';
import { AbcMeasure } from '../stats-spec';
import { ABC_MEASURES } from './categories-views';
import { figureOf, hasFullCost } from './product-cost';

/** A class of the ABC analysis. */
export type AbcClass = 'A' | 'B' | 'C';

/** The classes, in order. */
export const ABC_CLASSES: readonly AbcClass[] = ['A', 'B', 'C'];

/** Cumulative share (percent) the class A goes up to. */
export const ABC_A_LIMIT = 80;

/** Cumulative share (percent) the class B goes up to. */
export const ABC_B_LIMIT = 95;

/** A line of the ranking of an ABC analysis. */
export interface AbcLine {
  /** The row of the answer. */
  readonly row: StatsRow;
  /** The value of the measure of the analysis. */
  readonly value: number;
  /** Its share of the total of the measure (a ratio, 1 being 100%), `null` for a negative margin. */
  readonly share: number | null;
  /** The share of the measure of this product and every one before it, `null` for a negative margin. */
  readonly cumulative: number | null;
  /** The class, `null` for a product with a negative margin (listed apart). */
  readonly abcClass: AbcClass | null;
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

/** The result of an ABC analysis. */
export interface AbcModel {
  /** The products in order of the measure, then the "others" row, then the ones with a negative margin. */
  readonly lines: readonly AbcLine[];
  readonly classes: Readonly<Record<AbcClass, AbcClassFigures>>;
  /** The "others" row is in the ranking: the products beyond the first 1000 are not counted one by one. */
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
 * The class a product belongs to: A while the share of the measure *before* adding it is under
 * 80% (so the product that crosses 80% is still an A), B while it is under 95%, C from there on.
 * A product that starts exactly at 80% is a B, one that starts exactly at 95% a C.
 *
 * @param before The measure of the products ranked before it, as whole thousandths.
 * @param base The total of the measure, as whole thousandths (above 0).
 */
export function abcClassOf(before: number, base: number): AbcClass {
  if (before * 100 < ABC_A_LIMIT * base) {
    return 'A';
  }
  return before * 100 < ABC_B_LIMIT * base ? 'B' : 'C';
}

/**
 * The ABC (Pareto) analysis of the rows by product of a query sorted by the measure: each product
 * is ranked by its value, takes the class of {@link abcClassOf} over the cumulative share of the
 * total of the measure, and the totals come from the answer (`totals`, which include the rows the
 * limit cut), never from the rows alone. The "others" row of a cut answer is one line of the class C.
 *
 * Revenue and quantity: every product takes part, the total is the one of the answer. Margin: only
 * the products with a full average cost and a margin of zero or more take part, the total is the
 * sum of their margins (the "others" row only when its cost is full too); the ones with a negative
 * margin are listed apart without a class, and the ones without a full cost are counted as excluded,
 * with their share of the sold.
 *
 * @param result The answer of the query (rows by `product`, with `lineNet`, `lineNetWithAverageCost` and `lineRevenue` for the margin).
 * @param measure What the analysis classes by.
 * @returns `null` when there is nothing to class (no rows, or a total of 0 or less).
 */
export function abcOf(result: StatsResult | undefined, measure: AbcMeasure): AbcModel | null {
  const rows = result?.rows ?? [];
  const key = ABC_MEASURES[measure];
  const real = rows.filter((row) => row['product'] !== OTHERS);
  const others = rows.find((row) => row['product'] === OTHERS);
  const valueOf = (row: StatsRow) => figureOf(row, key) ?? 0;
  const byValue = (x: StatsRow, y: StatsRow) => valueOf(y) - valueOf(x);

  let ranked: StatsRow[];
  let negatives: StatsRow[] = [];
  let excluded: AbcModel['excluded'] = null;
  let rest: StatsRow | undefined = others;
  let baseMilli: number;
  if (measure === 'margin') {
    const usable = real.filter(hasFullCost);
    ranked = usable.filter((row) => valueOf(row) >= 0).sort(byValue);
    negatives = usable.filter((row) => valueOf(row) < 0).sort((x, y) => valueOf(x) - valueOf(y));
    const unusable = real.filter((row) => !hasFullCost(row));
    rest = others !== undefined && hasFullCost(others) && valueOf(others) >= 0 ? others : undefined;
    const left = others !== undefined && rest === undefined ? [others] : [];
    const soldTotal = result?.totals['lineRevenue'] ?? 0;
    const soldLeft = [...unusable, ...left].reduce(
      (sum, row) => sum + milli(figureOf(row, 'lineRevenue') ?? 0),
      0,
    );
    excluded = {
      count: unusable.length,
      revenueShare: soldTotal > 0 ? soldLeft / milli(soldTotal) : null,
    };
    baseMilli =
      ranked.reduce((sum, row) => sum + milli(valueOf(row)), 0) +
      (rest === undefined ? 0 : milli(valueOf(rest)));
  } else {
    ranked = [...real].sort(byValue);
    const total = result?.totals[key];
    baseMilli =
      typeof total === 'number'
        ? milli(total)
        : ranked.reduce((sum, row) => sum + milli(valueOf(row)), 0) +
          (rest === undefined ? 0 : milli(valueOf(rest)));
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
    lines.push({
      row,
      value: valueOf(row),
      share: value / baseMilli,
      cumulative: cumulative / baseMilli,
      abcClass,
      others: false,
    });
  }
  if (rest !== undefined) {
    const value = milli(valueOf(rest));
    cumulative += value;
    sums.C += value;
    lines.push({
      row: rest,
      value: valueOf(rest),
      share: value / baseMilli,
      cumulative: cumulative / baseMilli,
      abcClass: 'C',
      others: true,
    });
  }
  for (const row of negatives) {
    lines.push({
      row,
      value: valueOf(row),
      share: null,
      cumulative: null,
      abcClass: null,
      others: false,
    });
  }
  const listed = ranked.length;
  const figures = (abcClass: AbcClass): AbcClassFigures => ({
    count: counts[abcClass],
    countShare: listed === 0 ? 0 : counts[abcClass] / listed,
    valueShare: sums[abcClass] / baseMilli,
  });
  return {
    lines,
    classes: { A: figures('A'), B: figures('B'), C: figures('C') },
    truncated: others !== undefined,
    negatives: negatives.length,
    excluded,
  };
}
