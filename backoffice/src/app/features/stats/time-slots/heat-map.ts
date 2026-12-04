import { OTHERS, StatsMeasure, StatsResult, StatsRow } from '../stats.types';
import { HEAT_MEASURES } from './time-slots-views';

/** A measure of the heat map. */
export type HeatMeasure = (typeof HEAT_MEASURES)[number];

/** Days of the week, Monday first (ISO numbering, the way the server answers). */
export const HEAT_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Hours in a day. */
const HOURS = 24;

/** The measure a ratio is the average over: a cell with none of it has no ratio (it is empty, not 0). */
const DENOMINATORS: Partial<Record<StatsMeasure, StatsMeasure>> = {
  averageTicket: 'salesCount',
  averagePerCover: 'covers',
};

/**
 * The measure a text of the URL names, the sold when it names none.
 *
 * @param value The `heat` query parameter.
 */
export function heatMeasureOf(value: string | undefined): HeatMeasure {
  return HEAT_MEASURES.find((measure) => measure === value) ?? 'revenue';
}

/**
 * The hours a chart by hour draws: from the hour after the longest stretch of hours without data
 * (so a bar open from 18:00 to 02:00 starts at 18:00) up to the last hour with data. Every hour
 * when all of them have data (from 00:00), none when none has.
 *
 * @param hours Hours (0 to 23) that have data, in any order and with repetitions.
 */
export function hourSpan(hours: Iterable<number>): number[] {
  const present = [...new Set(hours)].sort((a, b) => a - b);
  if (present.length === HOURS) {
    return present;
  }
  let start = present[0];
  let longest = 0;
  present.forEach((hour, index) => {
    const next = present[(index + 1) % present.length];
    // One hour alone gives a full turn (a gap of 24).
    const gap = (next - hour + HOURS) % HOURS || HOURS;
    if (gap > longest) {
      longest = gap;
      start = next;
    }
  });
  // `present` is empty: there is no hour to start at.
  return start === undefined
    ? []
    : Array.from({ length: HOURS + 1 - longest }, (_, index) => (start + index) % HOURS);
}

/** The heat map ready to draw. */
export interface Heat {
  /** The hours of the columns. */
  readonly hours: readonly number[];
  /** The value of a cell, `null` where there is no data. */
  readonly cell: (weekday: number, hour: number) => number | null;
}

function numberOf(row: StatsRow, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : null;
}

/**
 * The cells of the heat map of a measure from the rows by `weekday` and `hour`. A cell without a
 * row is empty, and so is the one of a ratio (the average ticket, the average per cover) whose
 * sales or covers are none: an average over nothing is not 0.
 *
 * @param result Answer of the query by `weekday` and `hour` (it has the measure, and the sales or the covers an average is over).
 * @param measure The measure to draw.
 */
export function heatOf(result: StatsResult, measure: StatsMeasure): Heat {
  const rows = result.rows.filter((row) => row['hour'] != null && row['hour'] !== OTHERS);
  const byCell = new Map(
    rows.map((row) => [`${Number(row['weekday'])}-${Number(row['hour'])}`, row]),
  );
  const denominator = DENOMINATORS[measure];
  return {
    hours: hourSpan(rows.map((row) => Number(row['hour']))),
    cell: (weekday, hour) => {
      const row = byCell.get(`${weekday}-${hour}`);
      if (row === undefined) {
        return null;
      }
      const value = numberOf(row, measure);
      return denominator !== undefined && (numberOf(row, denominator) ?? 0) === 0 ? null : value;
    },
  };
}
