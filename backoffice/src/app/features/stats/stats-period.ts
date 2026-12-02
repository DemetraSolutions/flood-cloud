import { SERVER_PERIODS, ServerPeriod } from './stats.types';

/** The periods the filter offers: the relative ones (resolved by the server) and a custom one. */
export const PERIOD_PRESETS = [...SERVER_PERIODS, 'custom'] as const;

/** A period of the filter. */
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** The period of the filter when the URL has none. */
export const DEFAULT_PRESET: ServerPeriod = 'thisMonth';

/** Longest period the server accepts, in days. */
export const MAX_PERIOD_DAYS = 366;

/** Whole days of the first and last day of a period (included). */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86_400_000;

/** Epoch milliseconds (UTC midnight) of a `YYYY-MM-DD` day, `null` when it is not a real date. */
function dayStart(value: string): number | null {
  const match = DAY.exec(value);
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.getTime()
    : null;
}

/** Whether a text is a real calendar day `YYYY-MM-DD`. */
export function isDay(value: string): boolean {
  return dayStart(value) !== null;
}

/** Whether a text is a time `HH:MM` (24 hours). */
export function isTime(value: string): boolean {
  return TIME.test(value);
}

/**
 * Number of days of a period, both ends included.
 *
 * @param range First and last day, both real `YYYY-MM-DD` days.
 */
export function daysIn(range: DayRange): number {
  return Math.round((dayStart(range.to)! - dayStart(range.from)!) / DAY_MS) + 1;
}
