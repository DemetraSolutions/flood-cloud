import type { QueryResult } from '../semantic/execute.ts';
import { ANOMALY_MIN_DAYS, ANOMALY_THRESHOLD, MAX_ANOMALIES, MOVING_AVERAGE_WINDOW } from './constants.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { DeriveContext, OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The daily sold with its moving average and its calendar, ported literally from the backoffice (`series/series-model.ts`, `trailingAverage` and
 * `calendarModel`). Days are numbers of days since the epoch in UTC (`Date.parse('…T00:00:00Z')`): the view never computes a day from an instant, it only reads
 * the `day` of the rows and the days of the period the server read.
 */

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The measure the view shows. */
export const DAILY_MEASURE = 'revenue';

/** Days since the epoch of a `YYYY-MM-DD` day (UTC, so no time zone or daylight saving shifts it). */
function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** The `YYYY-MM-DD` day of a number of days since the epoch. */
function dayOf(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

/** A day of the result. */
export interface DailyDay {
  readonly day: string;
  /** What the day sold. */
  readonly value: number;
  /** The trailing moving average ending that day, `null` for the first days of the period (the window would reach before it). */
  readonly average: number | null;
}

/** A day of the calendar: its date and what it sold (0 when the server has no row for it). */
export interface CalendarDay {
  readonly day: string;
  readonly value: number;
}

/** The days of the period as weeks (columns) by weekday (rows), Monday first. */
export interface DailyCalendar {
  /** The Monday of each week, from the one with the first day of the period. */
  readonly weeks: readonly string[];
  /** Seven rows (Monday to Sunday), each with one cell per week: `null` outside the period. */
  readonly rows: ReadonlyArray<ReadonlyArray<CalendarDay | null>>;
}

/** The sales of a weekday over the period: the average of its days that had sales. */
export interface WeekdayProfile {
  /** ISO weekday, Monday = 1. */
  readonly weekday: number;
  /** Days of the period of that weekday with sales (a day with no sales is a closure and does not count). */
  readonly days: number;
  /** The average sold of those days, `null` when there is none. */
  readonly revenue: number | null;
  /** The average number of sales of those days, `null` when there is none. */
  readonly salesCount: number | null;
  /** The sold over the sales of those days, `null` when there is none. */
  readonly averageTicket: number | null;
}

/** A day that sold far from the average of its weekday. */
export interface DayAnomaly {
  readonly day: string;
  /** ISO weekday of the day, Monday = 1. */
  readonly weekday: number;
  /** What the day sold. */
  readonly value: number;
  /** The average sold of the days with sales of the same weekday in the period (the day included). */
  readonly expected: number;
  /** `(value - expected) / expected`, with its sign. */
  readonly deviation: number;
}

/** The result of the view `salesByDay`. */
export interface DailyResult {
  readonly measure: typeof DAILY_MEASURE;
  /** Days in the moving average. */
  readonly window: number;
  /** The days the server read (the period of the answer). */
  readonly period: { readonly from: string; readonly to: string };
  /** The days with a row, in the order of the rows. */
  readonly days: readonly DailyDay[];
  /** The calendar of the period. */
  readonly calendar: DailyCalendar;
  /** The seven weekdays, Monday first, each with its average. */
  readonly weekdays: readonly WeekdayProfile[];
  /** The fraction of its weekday average a day must be away from to be an anomaly. */
  readonly anomalyThreshold: typeof ANOMALY_THRESHOLD;
  /** Days with sales a weekday needs to have anomalies. */
  readonly anomalyMinDays: typeof ANOMALY_MIN_DAYS;
  /** The days that deviate the most from the average of their weekday, the largest deviation first. */
  readonly anomalies: readonly DayAnomaly[];
}

/** A day of a row of the answer with what it sold: only the days with sales are the ones the weekdays and the anomalies read. */
export interface SoldDay {
  readonly day: string;
  readonly value: number;
  readonly salesCount: number;
}

/**
 * The ISO weekday (Monday = 1 to Sunday = 7) of a `YYYY-MM-DD` day, computed from the day itself in UTC and never from an instant.
 *
 * @param day The day.
 * @returns The weekday.
 */
export function weekdayOf(day: string): number {
  // 1970-01-01 was a Thursday: the day number plus 3 counts the weekday from Monday = 0
  return ((((dayNumber(day) + 3) % 7) + 7) % 7) + 1;
}

/**
 * The profile of the seven weekdays over the days with sales: how many there were, and the average sold, the average number of sales and the average ticket (the sum of the
 * sold over the sum of the sales). A weekday with no day with sales has `null` figures.
 *
 * @param days The days with sales.
 * @returns Seven entries, Monday first.
 */
export function weekdayProfiles(days: readonly SoldDay[]): WeekdayProfile[] {
  return Array.from({ length: 7 }, (_, index) => {
    const weekday = index + 1;
    const own = days.filter((one) => weekdayOf(one.day) === weekday);
    const revenue = own.reduce((sum, one) => sum + one.value, 0);
    const sales = own.reduce((sum, one) => sum + one.salesCount, 0);
    return { weekday, days: own.length, revenue: own.length === 0 ? null : revenue / own.length, salesCount: own.length === 0 ? null : sales / own.length, averageTicket: sales === 0 ? null : revenue / sales };
  });
}

/**
 * The days that sold more than {@link ANOMALY_THRESHOLD} away from the average of their weekday, for the weekdays with at least {@link ANOMALY_MIN_DAYS} days with sales
 * (a day with no sales is a closure: it is neither in an average nor an anomaly). A weekday whose average is not positive has none.
 *
 * @param days The days with sales.
 * @param profiles The profile of each weekday of those days.
 * @returns At most {@link MAX_ANOMALIES}, the largest deviation first (the earlier day first among equals).
 */
export function anomaliesOf(days: readonly SoldDay[], profiles: readonly WeekdayProfile[]): DayAnomaly[] {
  const found: DayAnomaly[] = [];
  for (const one of days) {
    const weekday = weekdayOf(one.day);
    const profile = profiles[weekday - 1] as WeekdayProfile;
    const expected = profile.revenue;
    if (profile.days >= ANOMALY_MIN_DAYS && expected !== null && expected > 0) {
      const deviation = (one.value - expected) / expected;
      if (Math.abs(deviation) > ANOMALY_THRESHOLD) {
        found.push({ day: one.day, weekday, value: one.value, expected, deviation });
      }
    }
  }
  return found.sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation) || a.day.localeCompare(b.day)).slice(0, MAX_ANOMALIES);
}

/**
 * The trailing moving average of a series by day: for each day, the sum of the measure over that day and the ones before it (`window` calendar days in all) over
 * `window`. A calendar day with no row counts as 0 (the server answers only the days that have sales, so a missing day inside the period is a day that sold
 * nothing). The first `window - 1` days of the period have no average (`null`): the window would reach before the period.
 *
 * @param days The days (`YYYY-MM-DD`) of the rows, one row per day.
 * @param values What each day sold, aligned with `days`.
 * @param from First day of the period.
 * @param window Days in the average.
 * @returns One average per row, `null` where the window starts before the period.
 */
export function trailingAverage(days: readonly string[], values: readonly number[], from: string, window: number): Array<number | null> {
  const sold = new Map(days.map((day, index) => [dayNumber(day), values[index] as number]));
  const first = dayNumber(from);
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

/**
 * The days of a period laid out as a calendar: one column per week, one row per weekday. A day of the period with no row in the answer sold nothing (0); the days
 * of the first and last week that are outside the period are empty cells.
 *
 * @param days The days of the rows and what each sold.
 * @param period First and last day of the period (`YYYY-MM-DD`).
 * @returns The calendar.
 */
export function calendarOf(days: ReadonlyArray<{ readonly day: string; readonly value: number }>, period: { readonly from: string; readonly to: string }): DailyCalendar {
  const sold = new Map(days.map((one) => [dayNumber(one.day), one.value]));
  const [from, to] = [dayNumber(period.from), dayNumber(period.to)];
  // 1970-01-01 was a Thursday: the day number plus 3 counts the weekday from Monday = 0
  const monday = (number: number): number => number - ((number + 3) % 7);
  const weeks = Array.from({ length: (monday(to) - monday(from)) / 7 + 1 }, (_, week) => monday(from) + week * 7);
  return {
    weeks: weeks.map(dayOf),
    rows: Array.from({ length: 7 }, (_, weekday) =>
      weeks.map((start) => {
        const number = start + weekday;
        return number < from || number > to ? null : { day: dayOf(number), value: sold.get(number) ?? 0 };
      }),
    ),
  };
}

/**
 * The daily sold with its moving average and its calendar.
 *
 * @param result The answer of the query by `day`.
 * @param context The days the server read.
 * @returns The result, `null` when the answer has no day.
 */
export function dailyOf(result: QueryResult, context: DeriveContext): DailyResult | null {
  const rows = (result.rows as readonly ViewRow[]).filter((row) => typeof row['day'] === 'string' && DAY.test(row['day']));
  if (rows.length === 0) {
    return null;
  }
  const days = rows.map((row) => row['day'] as string);
  const values = rows.map((row) => (typeof row[DAILY_MEASURE] === 'number' ? row[DAILY_MEASURE] : 0));
  const averages = trailingAverage(days, values, context.period.from, MOVING_AVERAGE_WINDOW);
  const sold = days.flatMap((day, index): SoldDay[] => {
    const count = (rows[index] as ViewRow)['salesCount'];
    return typeof count === 'number' && count > 0 ? [{ day, value: values[index] as number, salesCount: count }] : [];
  });
  const weekdays = weekdayProfiles(sold);
  return {
    measure: DAILY_MEASURE,
    window: MOVING_AVERAGE_WINDOW,
    period: { from: context.period.from, to: context.period.to },
    days: days.map((day, index) => ({ day, value: values[index] as number, average: averages[index] as number | null })),
    calendar: calendarOf(
      days.map((day, index) => ({ day, value: values[index] as number })),
      context.period,
    ),
    weekdays,
    anomalyThreshold: ANOMALY_THRESHOLD,
    anomalyMinDays: ANOMALY_MIN_DAYS,
    anomalies: anomaliesOf(sold, weekdays),
  };
}

/** The view `salesByDay`: one period (or with a reference), the daily sold, always by day. */
export const DAILY_VIEW: OnePeriodView = {
  id: 'salesByDay',
  sides: 'one',
  reference: 'optional',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: true,
  queries: () => [{ id: 'daily', measures: ['salesCount', 'averageTicket', 'revenue', 'refundCount', 'refundAmount', 'canceledCount', 'canceledAmount'], dimensions: ['day'] }],
  derive: (results, _params, context) => dailyOf(results['daily'] as QueryResult, context),
  // the days of a year
  maxLines: 366,
  guides: ['sales.daily', 'sales.calendar', 'sales.weekdayProfile', 'sales.anomalies'],
  ...VIEW_TEXTS.salesByDay,
};
