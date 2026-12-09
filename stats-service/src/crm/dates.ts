import { addDays } from '../semantic/accounting-day.ts';

/** Year, month (1 to 12) and day of a calendar day `YYYY-MM-DD`. */
function parts(day: string): [number, number, number] {
  return [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
}

/** Days of a month of the proleptic Gregorian calendar. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/**
 * The month of a day as a running index (`year * 12 + month - 1`), the unit cohorts and the months mask count in.
 *
 * @param day `YYYY-MM-DD`.
 * @returns The index.
 */
export function monthIndex(day: string): number {
  const [year, month] = parts(day);
  return year * 12 + month - 1;
}

/**
 * The month `YYYY-MM` of a running month index.
 *
 * @param index A value of {@link monthIndex}.
 * @returns The month.
 */
export function monthLabel(index: number): string {
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`;
}

/**
 * First accounting day of the profiling window that ends at `to`: the window is the `months` calendar months that end on `to`, so it starts the day after the same day `months` months earlier
 * (the day is clamped to the length of that month: 31 March minus one month is 28 or 29 February).
 *
 * @param to Last day of the window, `YYYY-MM-DD`.
 * @param months Months of the window (at least 1).
 * @returns First day of the window.
 * @example
 * windowStart('2026-12-02', 12); // '2025-12-03'
 */
export function windowStart(to: string, months: number): string {
  const [year, month, day] = parts(to);
  const total = year * 12 + (month - 1) - months;
  const earlierYear = Math.floor(total / 12);
  const earlierMonth = (total % 12) + 1;
  return addDays(`${pad(earlierYear, 4)}-${pad(earlierMonth, 2)}-${pad(Math.min(day, daysInMonth(earlierYear, earlierMonth)), 2)}`, 1);
}

/**
 * Whole days from `from` to `to` (`to` minus `from`).
 *
 * @param from `YYYY-MM-DD`.
 * @param to `YYYY-MM-DD`.
 * @returns The difference in days (negative when `to` is earlier).
 */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Whether the last day of a period closes its month (a month that is still running cannot say whether a customer came back in it).
 *
 * @param day `YYYY-MM-DD`.
 * @returns `true` for the last day of its month.
 */
export function isMonthEnd(day: string): boolean {
  const [year, month, dayOfMonth] = parts(day);
  return dayOfMonth === daysInMonth(year, month);
}

/**
 * Month and day of a calendar day.
 *
 * @param day `YYYY-MM-DD`.
 * @returns `[month, day]`.
 */
export function monthDay(day: string): [number, number] {
  const [, month, dayOfMonth] = parts(day);
  return [month, dayOfMonth];
}

/**
 * Whether the year of a day is a leap year.
 *
 * @param day `YYYY-MM-DD`.
 * @returns `true` for a leap year.
 */
export function isLeapYear(day: string): boolean {
  return daysInMonth(parts(day)[0], 2) === 29;
}

/** Years of age a contact must have reached at the end of the period to be counted by birth month in the protected aggregates. */
export const ADULT_YEARS = 18;

/**
 * The latest instant a contact may have been born at to be an adult at the END of a day: the last millisecond (UTC, the convention of the month of birth the database works out) of the same
 * calendar day {@link ADULT_YEARS} years earlier, the day clamped to the length of that month (29 February becomes 28 February in a common year). It depends only on the day it is given, never on the
 * moment of the call, so the answers of two calls about the same period never differ by a birthday.
 *
 * @param day The last day of the period, `YYYY-MM-DD`.
 * @returns The instant.
 * @example
 * adultCutoff('2026-11-30'); // 2008-11-30T23:59:59.999Z
 */
export function adultCutoff(day: string): Date {
  const [year, month, dayOfMonth] = parts(day);
  const earlier = year - ADULT_YEARS;
  return new Date(Date.UTC(earlier, month - 1, Math.min(dayOfMonth, daysInMonth(earlier, month)), 23, 59, 59, 999));
}
