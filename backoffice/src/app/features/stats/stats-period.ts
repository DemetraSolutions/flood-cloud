import { SERVER_PERIODS, ServerPeriod, StatsFilterBody } from './stats.types';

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

/**
 * The day an instant falls on in a time zone, as `YYYY-MM-DD`.
 *
 * @param instant The instant.
 * @param timeZone An IANA time zone (the one of the answer).
 */
export function dayIn(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((one) => one.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * Days of a period already begun by an instant, both ends included: the whole period when it is
 * over, up to today when it is in progress, 0 when it has not started yet.
 *
 * @param range First and last day of the period.
 * @param timeZone The time zone its days are in.
 * @param now The instant (now by default).
 */
export function elapsedDays(range: DayRange, timeZone: string, now = new Date()): number {
  const today = dayIn(now, timeZone);
  if (today < range.from) {
    return 0;
  }
  return daysIn({ from: range.from, to: today < range.to ? today : range.to });
}

/** The granularity of a series by time: a point per day, per ISO week or per month. */
export const GRAINS = ['day', 'week', 'month'] as const;

/** A granularity of a series by time. */
export type Grain = (typeof GRAINS)[number];

/** Longest period, in days, that an automatic granularity still breaks down by day. */
export const MAX_DAILY_DAYS = 62;

/** Most days each relative period can span (the server resolves it per store). */
const PERIOD_MAX_DAYS: Readonly<Record<ServerPeriod, number>> = {
  today: 1,
  yesterday: 1,
  thisWeek: 7,
  lastWeek: 7,
  thisMonth: 31,
  previousMonth: 31,
  thisYear: 366,
};

/**
 * How many days a request spans, at most: the days of a custom range, the longest the period can
 * be for a relative one (the server resolves it, so the exact length is not known up front).
 *
 * @param body The filters of the request: a `period`, or `from` and `to` real days.
 */
export function periodMaxDays(body: StatsFilterBody): number {
  if (body.period !== undefined) {
    return PERIOD_MAX_DAYS[body.period];
  }
  return daysIn({ from: body.from!, to: body.to! });
}

/**
 * The granularity of a series by time: the one the user chose, or by day up to
 * {@link MAX_DAILY_DAYS} days and by week above.
 *
 * @param choice The choice of the user, `null` for the automatic one.
 * @param days How many days the period spans, at most.
 */
export function grainOf(choice: Grain | null, days: number): Grain {
  return choice ?? (days <= MAX_DAILY_DAYS ? 'day' : 'week');
}
