import { MAX_LIMIT, OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { PRODUCT_FIELDS, figureOf, hasFullCost, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The margins of the products, ported literally from the backoffice (`categories/margins.ts`): plain numbers, the marginality a float division, the shares on
 * whole thousandths (`Math.round(value * 1000)`), the same stable sorts.
 */

/** Products among the best sellers the ones to review are chosen from. */
export const REVIEW_POOL = 50;

/** Products to review that the page lists. */
export const REVIEW_SIZE = 10;

/** The most products the analysis reads (the most rows of a query). */
export const MARGINS_LIMIT = MAX_LIMIT;

/** A product with a full average cost: what it sold, what it earned and the percentage that is. */
export interface MarginPoint {
  /** The product: only its id, label, name and code. */
  readonly key: Readonly<Record<string, unknown>>;
  /** What it sold (`lineRevenue`). */
  readonly revenue: number;
  /** The margin at the average cost (`marginAverage`). */
  readonly margin: number;
  /** The margin over the net of its lines with a cost (a ratio, 1 being 100%): the marginality. */
  readonly marginality: number;
}

/** The result of the view `margins`. */
export interface MarginsResult {
  /** The products with a full cost, in the order of the answer (the best sellers first). */
  readonly points: readonly MarginPoint[];
  /** Median of what they sold, `null` without points. */
  readonly medianRevenue: number | null;
  /** Median of their marginality (a ratio), `null` without points. */
  readonly medianMarginality: number | null;
  /** The positions in `points` of the same products, the largest margin first. */
  readonly byMargin: readonly number[];
  /** The positions in `points` of the lowest marginalities among the best sellers ({@link REVIEW_POOL}), the lowest first ({@link REVIEW_SIZE} at most). */
  readonly toReview: readonly number[];
  /** Products left out for a missing or partial cost. */
  readonly excludedCount: number;
  /** What they sold (the "others" row included) as a share of the total sold (a ratio), `null` when there is no total. */
  readonly excludedShare: number | null;
  /** The answer was cut: the products beyond the limit are not counted one by one (their sold is in the share). */
  readonly truncated: boolean;
}

/**
 * Median of numbers (the mean of the two in the middle for an even count), `null` for none.
 *
 * @param values The numbers.
 * @returns The median.
 */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((x, y) => x - y);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** A point with its position in `points`, to give the orders as positions. */
interface Placed {
  readonly point: MarginPoint;
  readonly position: number;
}

/**
 * The margins of the products: the ones with a full average cost as points (revenue, marginality), the others counted as excluded with their share of the
 * sold. The total sold is the one of the answer, so what the limit cut is in the share, and the "others" row is never a point.
 *
 * @param result The answer of the query by product, ordered by what they sold (the best sellers first).
 * @returns The margins.
 */
export function marginsOf(result: QueryResult): MarginsResult {
  const rows: readonly ViewRow[] = result.rows;
  const real = rows.filter((row) => row['product'] !== OTHERS);
  const kept = real.filter(hasFullCost);
  const points = kept.map(
    (row): MarginPoint => ({
      key: pickFields(row, PRODUCT_FIELDS),
      revenue: figureOf(row, 'lineRevenue') ?? 0,
      margin: figureOf(row, 'marginAverage') as number,
      marginality: (figureOf(row, 'marginAverage') as number) / (figureOf(row, 'lineNetWithAverageCost') as number),
    }),
  );
  const keptRows = new Set(kept);
  const left = rows.filter((row) => !keptRows.has(row));
  const soldTotal = result.totals['lineRevenue'] ?? 0;
  const soldLeft = left.reduce((sum, row) => sum + Math.round((figureOf(row, 'lineRevenue') ?? 0) * 1000), 0);
  const placed: Placed[] = points.map((point, position) => ({ point, position }));
  return {
    points,
    medianRevenue: medianOf(points.map((point) => point.revenue)),
    medianMarginality: medianOf(points.map((point) => point.marginality)),
    byMargin: [...placed].sort((x, y) => y.point.margin - x.point.margin).map((entry) => entry.position),
    toReview: [...placed]
      .sort((x, y) => y.point.revenue - x.point.revenue)
      .slice(0, REVIEW_POOL)
      .sort((x, y) => x.point.marginality - y.point.marginality)
      .slice(0, REVIEW_SIZE)
      .map((entry) => entry.position),
    excludedCount: left.filter((row) => row['product'] !== OTHERS).length,
    excludedShare: soldTotal > 0 ? soldLeft / Math.round(soldTotal * 1000) : null,
    truncated: rows.some((row) => row['product'] === OTHERS),
  };
}

/** The id of the only query of the view. */
const QUERY = 'margins';

/** The view `margins`: one period, one query by product sorted by what they sold. */
export const MARGINS_VIEW: OnePeriodView = {
  id: 'margins',
  sides: 'one',
  reference: 'none',
  params: enumParams({}),
  filters: { fixed: { freeProduct: 'exclude' }, allowed: [] },
  tables: false,
  queries: () => [{ id: QUERY, measures: ['lineRevenue', 'lineNet', 'marginAverage', 'lineNetWithAverageCost'], dimensions: ['product'], limit: MARGINS_LIMIT, sort: { measure: 'lineRevenue', direction: 'desc' } }],
  derive: (results) => marginsOf(results[QUERY] as QueryResult),
  maxLines: MARGINS_LIMIT,
  guides: ['categories.margins', 'categories.marginsReview', 'categories.marginsRanking'],
  ...VIEW_TEXTS.margins,
};
