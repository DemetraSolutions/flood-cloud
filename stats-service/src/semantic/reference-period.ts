import { addDays, countDays, resolvePeriod } from './accounting-day.ts';
import type { PeriodName } from './accounting-day.ts';

/** The references side A of a comparison can ask for instead of a period: the period before side B, or the same period a year earlier. */
export const REFERENCES = ['previous', 'previousYear'] as const;
/** A reference of side A of a comparison. */
export type ReferenceName = (typeof REFERENCES)[number];

/** A run of accounting days, both ends included. */
export interface DayRun {
  readonly from: string;
  readonly to: string;
}

/** Days between a single day and its counterpart of the previous year that keeps the weekday (52 weeks). */
const SAME_WEEKDAY_YEAR_DAYS = 364;

/** The same calendar date one year earlier (`29 February` becomes `28 February`). */
function yearBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  if (date.getUTCMonth() !== month) {
    // the day does not exist in the previous year (29 February): the last day of the month
    date.setUTCDate(0);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * The accounting days side A of a comparison reads for a place, from the days side B reads in the same place.
 *
 * `previous` is the period right before B: a relative `today`, `yesterday`, `thisWeek` or `lastWeek` moves back by 7 days; `thisMonth` (days 1 to N of the month) is the days 1 to
 * `min(N, length)` of the month before; `previousMonth` is the whole month before it; `thisYear` and `last12Months` are the same dates of the year before; explicit days (`period` absent) are the same number of days
 * immediately before the first one. `previousYear` is the same calendar dates one year earlier, except for a single day, which moves back by 364 days (the same weekday).
 *
 * @param reference What the days of A refer to.
 * @param period The relative period of B, `undefined` when B has explicit days.
 * @param base The days of B in the place that have been reached (up to the accounting day in progress): `thisMonth` is then the days 1 to N with N the day number of today.
 * @param weeksBack Internal, for the views whose days the server fixes: how many weeks back `previous` moves a day or a week (1 to 4, 1 by default); it changes nothing else.
 * @returns The first and the last day of A, both included.
 */
export function referenceDays(reference: ReferenceName, period: PeriodName | undefined, base: DayRun, weeksBack = 1): DayRun {
  if (reference === 'previousYear') {
    return base.from === base.to ? { from: addDays(base.from, -SAME_WEEKDAY_YEAR_DAYS), to: addDays(base.to, -SAME_WEEKDAY_YEAR_DAYS) } : { from: yearBefore(base.from), to: yearBefore(base.to) };
  }
  switch (period) {
    case 'today':
    case 'yesterday':
    case 'thisWeek':
    case 'lastWeek':
      return { from: addDays(base.from, -7 * weeksBack), to: addDays(base.to, -7 * weeksBack) };
    case 'thisMonth': {
      const before = resolvePeriod('previousMonth', base.from);
      const upTo = addDays(before.from, countDays(base.from, base.to) - 1);
      return { from: before.from, to: upTo < before.to ? upTo : before.to };
    }
    case 'previousMonth':
      return resolvePeriod('previousMonth', base.from);
    case 'thisYear':
    case 'last12Months':
      return { from: yearBefore(base.from), to: yearBefore(base.to) };
    case undefined:
      return { from: addDays(base.from, -countDays(base.from, base.to)), to: addDays(base.from, -1) };
  }
}

/**
 * The instant up to which the last day of A is read when B's last day is still in progress: the start of A's last accounting day plus the real time elapsed since B's last day began,
 * so the two days are compared over the same stretch.
 *
 * @param baseLastDayStartMs Start of B's last accounting day in the place, in milliseconds.
 * @param lastDayStartMs Start of A's last accounting day in the place, in milliseconds.
 * @param nowMs Current time in milliseconds.
 * @returns The cut, in milliseconds.
 */
export function cutOfDay(baseLastDayStartMs: number, lastDayStartMs: number, nowMs: number): number {
  return lastDayStartMs + (nowMs - baseLastDayStartMs);
}
