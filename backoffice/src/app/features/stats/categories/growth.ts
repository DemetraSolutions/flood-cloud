import { CompareRow } from '../compare/compare-views';
import { ComparedQuery } from '../stats-compare';

/** Products listed on each side of the ranking. */
export const GROWTH_SIZE = 10;

/** The products that grew and declined the most. */
export interface GrowthModel {
  /** The ones that sold more, the largest rise (in currency) first. */
  readonly growth: readonly CompareRow[];
  /** The ones that sold less, the largest fall first: also the ones that sold in the reference period and not now. */
  readonly decline: readonly CompareRow[];
  /** A side had more products than the query reads: the ranking only covers the first ones of that side. */
  readonly truncated: boolean;
}

/** The change of the sold of a row, in currency (the server's difference `B − A`). */
export function diffOf(row: CompareRow): number {
  return row.values['lineRevenue']?.diff ?? 0;
}

/**
 * The ten products that rose the most and the ten that fell the most between the reference
 * period (A) and the period (B), by the difference in currency of the sold, as the server
 * computed it for every product it read (both sides, so a product that sold only in A is there).
 * The "others" rows are not products and are left out, and so are the products that did not change.
 *
 * @param compared The comparison of the query by product, `undefined` when there is none.
 */
export function growthOf(compared: ComparedQuery | undefined): GrowthModel {
  const rows = (compared?.all ?? []).filter((row) => !row.others);
  return {
    growth: rows
      .filter((row) => diffOf(row) > 0)
      .sort((x, y) => diffOf(y) - diffOf(x))
      .slice(0, GROWTH_SIZE),
    decline: rows
      .filter((row) => diffOf(row) < 0)
      .sort((x, y) => diffOf(x) - diffOf(y))
      .slice(0, GROWTH_SIZE),
    truncated: compared?.truncated.a === true || compared?.truncated.b === true,
  };
}
