import { DayRange } from '../stats-period';
import { OTHERS, StatsDimension, StatsMeasure, StatsResult, StatsRow } from '../stats.types';

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Days since the epoch of a `YYYY-MM-DD` day (UTC, so no time zone or daylight saving shifts it). */
function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** The `YYYY-MM-DD` day of a number of days since the epoch. */
function dayOf(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

/** One series of a {@link ShareModel}: a value of the dimension with its amount and share in each period. */
export interface ShareLine {
  /** The first row of the series, which names it (its dimension value and label). */
  readonly row: StatsRow;
  /** What the series sold in each period (0 where it has no row), aligned with {@link ShareModel.times}. */
  readonly amounts: readonly number[];
  /** Its part of the period's whole, 1 being all of it; `null` where the period's whole is 0. */
  readonly shares: readonly (number | null)[];
}

/** The mix of a measure by a dimension over time, as shares of each period. */
export interface ShareModel {
  /** The periods (days, weeks or months), oldest first. */
  readonly times: readonly string[];
  /** The series, the largest first. */
  readonly lines: readonly ShareLine[];
  /** Rows beyond the limit of the query were summed in an "others" row, which has no period: it is not here. */
  readonly cut: boolean;
}

/**
 * The shares of a measure by a dimension in each period of a series by time. Shares come from the
 * values of the server: a period's whole is the sum of what its series sold, a series' share is its
 * part of that whole, and a period whose whole is 0 has no share (`null`: a gap, never a `NaN`). A
 * negative value counts as 0 (a refund is not a negative part of the mix). The rows of the
 * "others" row (what did not fit in the limit of the query) have no period and are left out; the
 * model says so with {@link ShareModel.cut}.
 *
 * @param result The answer of a query by a calendar dimension and another dimension.
 * @param time The calendar dimension (`day`, `week` or `month`).
 * @param dimension The dimension the mix is made of.
 * @param measure The measure the shares are of.
 * @returns The model, `null` when there are no rows to share.
 */
export function shareModel(
  result: StatsResult | null | undefined,
  time: string,
  dimension: StatsDimension,
  measure: StatsMeasure,
): ShareModel | null {
  const rows = result?.rows ?? [];
  const real = rows.filter(
    (row) => row[time] != null && row[time] !== OTHERS && row[dimension] !== OTHERS,
  );
  if (real.length === 0) {
    return null;
  }
  const times = [...new Set(real.map((row) => String(row[time])))].sort();
  const index = new Map(times.map((value, position) => [value, position]));
  const keyOf = (row: StatsRow) => JSON.stringify(row[dimension] ?? null);
  const groups = new Map<string, { row: StatsRow; amounts: number[] }>();
  for (const row of real) {
    const group = groups.get(keyOf(row)) ?? { row, amounts: times.map(() => 0) };
    const value = row[measure];
    group.amounts[index.get(String(row[time]))!]! +=
      typeof value === 'number' && value > 0 ? value : 0;
    groups.set(keyOf(row), group);
  }
  const wholes = times.map((_, position) =>
    [...groups.values()].reduce((sum, group) => sum + group.amounts[position]!, 0),
  );
  const lines = [...groups.values()]
    .sort(
      (x, y) =>
        y.amounts.reduce((sum, value) => sum + value, 0) -
        x.amounts.reduce((sum, value) => sum + value, 0),
    )
    .map(({ row, amounts }): ShareLine => ({
      row,
      amounts,
      shares: amounts.map((value, position) =>
        wholes[position] === 0 ? null : value / wholes[position]!,
      ),
    }));
  return { times, lines, cut: result!.truncated || rows.length > real.length };
}

/**
 * The trailing moving average of a series by day: for each day, the sum of the measure over that
 * day and the ones before it (`window` calendar days in all) over `window`. A calendar day with no
 * row counts as 0 (the server answers only the days that have sales, so a missing day inside the
 * period is a day that sold nothing). The first `window - 1` days of the period have no average
 * (`null`): the window would reach before the period.
 *
 * @param days The days (`YYYY-MM-DD`) of the rows, one row per day.
 * @param values What each day sold, aligned with `days`.
 * @param from First day of the period, `null` to take the first day of the rows.
 * @param window Days in the average.
 * @returns One average per row, `null` where the window starts before the period.
 */
export function trailingAverage(
  days: readonly string[],
  values: readonly number[],
  from: string | null,
  window: number,
): (number | null)[] {
  const sold = new Map(days.map((day, index) => [dayNumber(day), values[index]!]));
  const first = from === null ? Math.min(...sold.keys()) : dayNumber(from);
  return days.map((day) => {
    const last = dayNumber(day);
    if (last - (window - 1) < first) {
      return null;
    }
    let sum = 0;
    for (let at = last - (window - 1); at <= last; at += 1) {
      sum += sold.get(at) ?? 0;
    }
    return sum / window;
  });
}

/** A day of the {@link CalendarModel}: its date, and what it sold (0 when the server has no row for it). */
export interface CalendarDay {
  readonly day: string;
  readonly value: number;
}

/** The days of a period as weeks (columns) by weekday (rows), Monday first. */
export interface CalendarModel {
  /** The Monday of each week, from the one with the first day of the period. */
  readonly weeks: readonly string[];
  /** Seven rows (Monday to Sunday), each with one cell per week: `null` outside the period. */
  readonly rows: readonly (CalendarDay | null)[][];
}

/**
 * The days of a period laid out as a calendar: one column per week, one row per weekday. A day of
 * the period with no row in the answer sold nothing (0); the days of the first and last week that
 * are outside the period are empty cells.
 *
 * @param result The answer of a query by `day`.
 * @param range First and last day of the period (`YYYY-MM-DD`).
 * @param measure The measure each day shows.
 * @returns The model, `null` when the answer has no rows.
 */
export function calendarModel(
  result: StatsResult | null | undefined,
  range: DayRange,
  measure: StatsMeasure,
): CalendarModel | null {
  const rows = (result?.rows ?? []).filter((row) => DAY.test(String(row['day'])));
  if (rows.length === 0) {
    return null;
  }
  const sold = new Map(
    rows.map((row) => [
      dayNumber(String(row['day'])),
      typeof row[measure] === 'number' ? (row[measure] as number) : 0,
    ]),
  );
  const [from, to] = [dayNumber(range.from), dayNumber(range.to)];
  // 1970-01-01 was a Thursday: the day number plus 3 counts the weekday from Monday = 0.
  const monday = (number: number) => number - ((number + 3) % 7);
  const weeks = Array.from(
    { length: (monday(to) - monday(from)) / 7 + 1 },
    (_, week) => monday(from) + week * 7,
  );
  return {
    weeks: weeks.map(dayOf),
    rows: Array.from({ length: 7 }, (_, weekday) =>
      weeks.map((start) => {
        const number = start + weekday;
        return number < from || number > to
          ? null
          : { day: dayOf(number), value: sold.get(number) ?? 0 };
      }),
    ),
  };
}
