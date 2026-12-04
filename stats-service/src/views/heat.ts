import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { HEAT_MEASURES, HEAT_WEEKDAYS } from './constants.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The heat map of the sold by weekday and hour, ported literally from the backoffice (`time-slots/heat-map.ts`): the same hours (from the hour after the longest
 * stretch without data), the same empty cells (`null`, never 0).
 */

/** A measure of the heat map. */
export type HeatMeasure = (typeof HEAT_MEASURES)[number];

/** Hours in a day. */
const HOURS = 24;

/** The measure a ratio is the average over: a cell with none of it has no ratio (it is empty, not 0). */
const DENOMINATORS: Readonly<Partial<Record<HeatMeasure, HeatMeasure>>> = { averageTicket: 'salesCount', averagePerCover: 'covers' };

/** The result of the view `weekdayHourHeat`. */
export interface HeatResult {
  /** The weekdays of the rows of every matrix, Monday (1) first. */
  readonly weekdays: readonly number[];
  /** The hours of the columns of every matrix. */
  readonly hours: readonly number[];
  /** For each measure, a matrix of 7 rows (the weekdays) by one column per hour: the value of the cell, `null` where there is no data. */
  readonly cells: Readonly<Record<HeatMeasure, ReadonlyArray<ReadonlyArray<number | null>>>>;
}

/**
 * The hours a chart by hour draws: from the hour after the longest stretch of hours without data (so a bar open from 18:00 to 02:00 starts at 18:00) up to the
 * last hour with data. Every hour when all of them have data (from 00:00), none when none has.
 *
 * @param hours Hours (0 to 23) that have data, in any order and with repetitions.
 * @returns The hours of the columns.
 */
export function hourSpan(hours: Iterable<number>): number[] {
  const present = [...new Set(hours)].sort((a, b) => a - b);
  if (present.length === HOURS) {
    return present;
  }
  let start = present[0];
  let longest = 0;
  present.forEach((hour, index) => {
    const next = present[(index + 1) % present.length] as number;
    // one hour alone gives a full turn (a gap of 24)
    const gap = (next - hour + HOURS) % HOURS || HOURS;
    if (gap > longest) {
      longest = gap;
      start = next;
    }
  });
  // `present` is empty: there is no hour to start at
  const first = start;
  return first === undefined ? [] : Array.from({ length: HOURS + 1 - longest }, (_, index) => (first + index) % HOURS);
}

/**
 * The hour of a row: a whole number from 0 to 23, `null` for a row that has none (or the "others" row, or a value of another type).
 *
 * @param row A row of an answer by hour.
 * @returns The hour.
 */
export function hourOf(row: ViewRow): number | null {
  const hour = row['hour'];
  return typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour < HOURS ? hour : null;
}

/** A number of a row, `null` when the row has none. */
function numberOf(row: ViewRow, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : null;
}

/**
 * The cells of the heat map of every measure from the rows by `weekday` and `hour`. A cell without a row is empty, and so is the one of a ratio (the average
 * ticket, the average per cover) whose sales or covers are none: an average over nothing is not 0.
 *
 * @param result Answer of the query by `weekday` and `hour` with the five measures.
 * @returns The weekdays, the hours and a matrix per measure.
 */
export function heatOf(result: QueryResult): HeatResult {
  const rows = (result.rows as readonly ViewRow[]).filter((row) => row['hour'] !== OTHERS && hourOf(row) !== null);
  const byCell = new Map(rows.map((row) => [`${String(row['weekday'])}-${String(hourOf(row))}`, row]));
  const hours = hourSpan(rows.map((row) => hourOf(row) as number));
  const matrix = (measure: HeatMeasure): Array<Array<number | null>> =>
    HEAT_WEEKDAYS.map((weekday) =>
      hours.map((hour) => {
        const row = byCell.get(`${String(weekday)}-${String(hour)}`);
        if (row === undefined) {
          return null;
        }
        const value = numberOf(row, measure);
        const denominator = DENOMINATORS[measure];
        return denominator !== undefined && (numberOf(row, denominator) ?? 0) === 0 ? null : value;
      }),
    );
  return {
    weekdays: [...HEAT_WEEKDAYS],
    hours,
    cells: { revenue: matrix('revenue'), salesCount: matrix('salesCount'), averageTicket: matrix('averageTicket'), covers: matrix('covers'), averagePerCover: matrix('averagePerCover') },
  };
}

/** The view `weekdayHourHeat`: one period, one query by weekday and hour with the five measures (the page changes the measure without asking again). */
export const HEAT_VIEW: OnePeriodView = {
  id: 'weekdayHourHeat',
  sides: 'one',
  reference: 'none',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [{ id: 'heat', measures: [...HEAT_MEASURES], dimensions: ['weekday', 'hour'] }],
  derive: (results) => heatOf(results['heat'] as QueryResult),
  // the columns of the matrices: one per hour
  maxLines: 24,
  guides: ['timeSlots.heatmap'],
  ...VIEW_TEXTS.weekdayHourHeat,
};
