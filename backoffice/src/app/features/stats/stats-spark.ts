import { ComparedQuery } from './stats-compare';
import { NON_ADDITIVE_MEASURES } from './stats-format';
import { StatsDimension, StatsMeasure, StatsRow } from './stats.types';

/** Hours of a day. */
const HOURS = 24;

/** The trend of a measure over a dimension of time, ready for a sparkline: one value per position, and the reference aligned with it. */
export interface SparkSeries {
  /** The measure at each position, `null` where there is none. */
  readonly values: readonly (number | null)[];
  /** The measure of the reference (side A of the comparison) at the same positions, `null` without a comparison or when it has no value at all. */
  readonly reference: readonly (number | null)[] | null;
}

/** The measure at a position: the value of the period and the one of its reference. */
interface Point {
  readonly position: number;
  readonly value: number | null;
  readonly before: number | null;
}

/**
 * The trend of a measure over a dimension of time, from the rows of a query of the page.
 *
 * - **By hour** it has the 24 hours from the opening of the first store, an hour with no row being
 *   0 (a ratio has none: a gap).
 * - **By day, week or month** it has the periods the answer names, in order (a period that only
 *   the reference has is a gap on the line of the period: the days to come have no sales yet).
 * - With a comparison, the reference is side A aligned by position (the same hour, or the same
 *   day, week or month number of its period, like the dashed line of a chart by time); without one,
 *   or when side A has no value of the measure, there is none.
 *
 * @param dimension The dimension of time of the query.
 * @param measure The measure to follow.
 * @param rows The plain rows of the answer (side B).
 * @param compared The comparison of the same query, `undefined` when the page does not compare.
 * @param opening Hour (0 to 23) the day opens at, where a series by hour starts.
 */
export function sparkSeriesOf(
  dimension: StatsDimension,
  measure: StatsMeasure,
  rows: readonly StatsRow[],
  compared: ComparedQuery | undefined,
  opening: number,
): SparkSeries {
  const byHour = dimension === 'hour';
  const numeric = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  const points: Point[] =
    compared === undefined
      ? rows.map((row, index) => ({
          position: byHour ? Number(row['hour']) : index,
          value: numeric(row[measure]),
          before: null,
        }))
      : compared.all.map((row) => ({
          position: Number(byHour ? row['hour'] : row[`${dimension}Index`]),
          value: row.presence === 'a' ? null : numeric(row.values[measure]?.b),
          before: row.presence === 'b' ? null : numeric(row.values[measure]?.a),
        }));
  const ordered = byHour
    ? Array.from({ length: HOURS }, (_, index) => {
        const hour = (opening + index) % HOURS;
        const point = points.find((one) => one.position === hour);
        // An hour with no row sold nothing, but a ratio of nothing is not a value.
        const none = NON_ADDITIVE_MEASURES.has(measure) ? null : 0;
        return {
          position: hour,
          value: point?.value ?? none,
          before: compared === undefined ? null : (point?.before ?? none),
        };
      })
    : [...points].sort((x, y) => x.position - y.position);
  const before = ordered.map((point) => point.before);
  return {
    values: ordered.map((point) => point.value),
    reference: before.some((value) => value !== null) ? before : null,
  };
}
