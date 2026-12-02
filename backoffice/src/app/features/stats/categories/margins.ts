import { OTHERS, StatsResult, StatsRow } from '../stats.types';
import { figureOf, hasFullCost } from './product-cost';

/** Products among the best sellers the ones to review are chosen from. */
export const REVIEW_POOL = 50;

/** Products to review that the page lists. */
export const REVIEW_SIZE = 10;

/** A product with a full average cost: what it sold, what it earned and the percentage that is. */
export interface MarginPoint {
  /** The row of the answer. */
  readonly row: StatsRow;
  /** What it sold (`lineRevenue`). */
  readonly revenue: number;
  /** The margin at the average cost (`marginAverage`). */
  readonly margin: number;
  /** The margin over the net of its lines (a ratio, 1 being 100%): the marginality. */
  readonly marginality: number;
}

/** The margins of the products of an answer. */
export interface MarginsModel {
  /** The products with a full cost, in the order of the answer (the best sellers first). */
  readonly points: readonly MarginPoint[];
  /** Median of what they sold, `null` without points. */
  readonly medianRevenue: number | null;
  /** Median of their marginality (a ratio), `null` without points. */
  readonly medianMarginality: number | null;
  /** The same products, the largest margin first. */
  readonly byMargin: readonly MarginPoint[];
  /** The ones with the lowest marginality among the best sellers ({@link REVIEW_POOL}), the lowest first. */
  readonly toReview: readonly MarginPoint[];
  /** Products left out for a missing or partial cost. */
  readonly excludedCount: number;
  /** What they sold as a share of the total sold (a ratio), `null` when there is no total. */
  readonly excludedShare: number | null;
  /** The answer was cut: the products beyond the limit are not counted one by one (their sold is in the share). */
  readonly truncated: boolean;
}

/** Median of numbers (the mean of the two in the middle for an even count), `null` for none. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((x, y) => x - y);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * The margins of the products: the ones with a full average cost (see {@link hasFullCost}) as
 * points (revenue, marginality), the others counted as excluded with their share of the sold.
 * The total sold is the one of the answer, so what the limit cut is in the share, and the
 * "others" row is never a point.
 *
 * @param result The answer of the query by product, ordered by what they sold (the best sellers first).
 */
export function marginsOf(result: StatsResult | undefined): MarginsModel {
  const rows = result?.rows ?? [];
  const real = rows.filter((row) => row['product'] !== OTHERS);
  const points = real.filter(hasFullCost).map((row): MarginPoint => ({
    row,
    revenue: figureOf(row, 'lineRevenue') ?? 0,
    margin: figureOf(row, 'marginAverage')!,
    marginality: figureOf(row, 'marginAverage')! / figureOf(row, 'lineNetWithAverageCost')!,
  }));
  const kept = new Set(points.map((point) => point.row));
  const left = rows.filter((row) => !kept.has(row));
  const soldTotal = result?.totals['lineRevenue'] ?? 0;
  const soldLeft = left.reduce(
    (sum, row) => sum + Math.round((figureOf(row, 'lineRevenue') ?? 0) * 1000),
    0,
  );
  return {
    points,
    medianRevenue: medianOf(points.map((point) => point.revenue)),
    medianMarginality: medianOf(points.map((point) => point.marginality)),
    byMargin: [...points].sort((x, y) => y.margin - x.margin),
    toReview: [...points]
      .sort((x, y) => y.revenue - x.revenue)
      .slice(0, REVIEW_POOL)
      .sort((x, y) => x.marginality - y.marginality)
      .slice(0, REVIEW_SIZE),
    excludedCount: left.filter((row) => row['product'] !== OTHERS).length,
    excludedShare: soldTotal > 0 ? soldLeft / Math.round(soldTotal * 1000) : null,
    truncated: rows.some((row) => row['product'] === OTHERS),
  };
}
