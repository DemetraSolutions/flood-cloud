import { COVERAGE_TOLERANCE } from '../stats-format';
import { StatsRow } from '../stats.types';

/** A number of a row, `null` when the row has none (the server answers `null` for what it cannot compute). */
export function figureOf(row: StatsRow, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : null;
}

/**
 * Whether the average cost is known for the whole net of a product: it has a margin, and the net
 * of the lines that have a cost (`lineNetWithAverageCost`) is the whole net (`lineNet`), with the
 * same tolerance of the cents the "parziale" mark of the tables uses. A product whose lines are
 * all without a cost, or only some of them, has no margin worth comparing.
 *
 * @param row A row by product with `marginAverage`, `lineNet` and `lineNetWithAverageCost`.
 */
export function hasFullCost(row: StatsRow): boolean {
  const margin = figureOf(row, 'marginAverage');
  const costed = figureOf(row, 'lineNetWithAverageCost');
  const net = figureOf(row, 'lineNet');
  return (
    margin !== null &&
    costed !== null &&
    net !== null &&
    costed > 0 &&
    costed >= net - COVERAGE_TOLERANCE
  );
}
