import { addDays, countDays, localToUtc } from './accounting-day.ts';
import type { Interval } from './accounting-day.ts';
import type { PlaceCalendar } from './scope.ts';

/** Accounting days of one slice of a period unless a slice has to be smaller. */
export const SLICE_DAYS = 31;

/** A place whose request leaves something to read. */
export type ActiveCalendar = PlaceCalendar & { readonly interval: Interval };

/** A run of accounting days counted from the first day of the period of each place: `from` included, `to` excluded. */
export interface DayRange {
  readonly from: number;
  readonly to: number;
}

/**
 * The days of the period of a place (a relative period may have a different length in places whose "today" differs).
 *
 * @param calendar A place.
 * @returns The number of accounting days, both ends included.
 */
export function periodDays(calendar: PlaceCalendar): number {
  return countDays(calendar.days.from, calendar.days.to);
}

/** Accounting days of the first slice of a request: small, because nothing is known yet of how fast the data of the group reads. */
export const INITIAL_SLICE_DAYS = 7;

/** Time one slice is sized for, in milliseconds: far below the `maxTimeMS` of a read, so a slice rarely has to be halved. */
export const TARGET_SLICE_MS = 15_000;

/**
 * The size of the next slice from the time the last one took: the days that would take {@link TARGET_SLICE_MS} at the same speed, at least one day,
 * at most {@link SLICE_DAYS} and at most twice the last one (a fast slice does not make the next one jump from a week to a month).
 *
 * @param days Days of the slice that was just read.
 * @param elapsedMs Time it took, in milliseconds.
 * @returns The days of the next slice.
 */
export function nextSliceDays(days: number, elapsedMs: number): number {
  const wanted = Math.round((days * TARGET_SLICE_MS) / Math.max(elapsedMs, 1));
  return Math.max(1, Math.min(wanted, days * 2, SLICE_DAYS));
}

/**
 * The places as they are for one run of days: the interval of each one is cut at the start of the accounting days of the run on ITS day
 * grid (its time zone and its start of the day), so consecutive runs share their boundary instant exactly and nothing is read twice or missed.
 * The first run keeps the start of the period (narrowed by `fromTime`), the last one its end (narrowed by `toTime`); a place whose period is
 * shorter than the run leaves it out (the run of a period always keeps the place with the longest one, so it is never empty).
 *
 * @param calendars The places that have something to read.
 * @param range The run of days.
 * @returns The places that have something to read in the run, with the interval of the run (never empty for a run of the plan).
 */
export function sliceCalendars(calendars: readonly ActiveCalendar[], range: DayRange): ActiveCalendar[] {
  const sliced: ActiveCalendar[] = [];
  for (const calendar of calendars) {
    const days = periodDays(calendar);
    if (range.from < days) {
      const boundary = (offset: number): Date => localToUtc(addDays(calendar.days.from, offset), calendar.dayStartMinutes, calendar.timezone);
      const start = range.from === 0 ? calendar.interval.start : boundary(range.from);
      const end = range.to >= days ? calendar.interval.end : boundary(range.to);
      // `start` is always before `end`: the run starts inside the period of the place and a day lasts at least 23 hours
      sliced.push({ ...calendar, interval: { start, end } });
    }
  }
  return sliced;
}
