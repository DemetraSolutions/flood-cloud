/** Time zone of a place that has none (or an invalid one). */
export const DEFAULT_TIME_ZONE = 'Europe/Rome';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Where the start of the accounting day of a place comes from. */
export type DayStartSource = 'place' | 'group' | 'default';

/** A half-open interval of instants `[start, end)`. */
export interface Interval {
  readonly start: Date;
  readonly end: Date;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Whether a value is the name of a time zone the runtime knows.
 *
 * @param value Anything.
 * @returns `true` for an IANA time zone name.
 */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') {
    return false;
  }
  try {
    formatterOf(value);
    return true;
  } catch {
    // `Intl.DateTimeFormat` throws a `RangeError` for an unknown zone (and for nothing else here): that is the answer, not a failure.
    return false;
  }
}

/**
 * The time zone of a place: its own when valid, the default (`Europe/Rome`) otherwise.
 *
 * @param value The stored `timezone`.
 * @returns A valid time zone name.
 */
export function resolveTimeZone(value: unknown): string {
  return isValidTimeZone(value) ? value : DEFAULT_TIME_ZONE;
}

/**
 * Reads a clock time `HH:MM` (00:00 to 23:59).
 *
 * @param value Anything.
 * @returns The minutes since midnight, or `null` when the value is not a valid clock time.
 */
export function parseClock(value: unknown): number | null {
  const match = typeof value === 'string' ? CLOCK.exec(value) : null;
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Writes minutes since midnight as `HH:MM`.
 *
 * @param minutes Minutes, 0 to 1439.
 * @returns The clock time.
 */
export function formatClock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Whether a text is a real calendar day `YYYY-MM-DD`.
 *
 * @param value Anything.
 * @returns `true` for an existing day (so not `2026-02-30`).
 */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !CALENDAR_DAY.test(value)) {
    return false;
  }
  const instant = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(instant) && new Date(instant).toISOString().startsWith(value);
}

/**
 * Adds days to a calendar day.
 *
 * @param day `YYYY-MM-DD`.
 * @param days Days to add (negative to subtract).
 * @returns The new calendar day.
 */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Number of calendar days from `from` to `to`, both included.
 *
 * @param from First day.
 * @param to Last day.
 * @returns The count (1 for the same day).
 */
export function countDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** Offset of a time zone from UTC at an instant, in minutes (positive east of Greenwich). */
function offsetMinutes(timeZone: string, instantMs: number): number {
  const parts: Record<string, number> = {};
  for (const part of formatterOf(timeZone).formatToParts(new Date(instantMs))) {
    parts[part.type] = Number(part.value);
  }
  const wall = Date.UTC(parts['year'] as number, (parts['month'] as number) - 1, parts['day'] as number, parts['hour'], parts['minute'], parts['second']);
  return Math.round((wall - Math.floor(instantMs / 1000) * 1000) / MINUTE_MS);
}

/**
 * The instant at which the wall clock of a time zone shows a given day and time. Summer-time changes are handled: a time
 * that does not exist (spring forward) is the first valid instant after the gap, a time that happens twice (fall back) is the first occurrence.
 *
 * @param day Calendar day `YYYY-MM-DD` in the zone.
 * @param minutes Minutes since local midnight (0 to 1439).
 * @param timeZone A valid IANA time zone.
 * @returns The instant.
 */
export function localToUtc(day: string, minutes: number, timeZone: string): Date {
  const wall = Date.parse(`${day}T00:00:00Z`) + minutes * MINUTE_MS;
  const before = offsetMinutes(timeZone, wall - DAY_MS);
  const after = offsetMinutes(timeZone, wall + DAY_MS);
  const valid = [...new Set([before, after])].map((offset) => wall - offset * MINUTE_MS).filter((candidate) => wall - offsetMinutes(timeZone, candidate) * MINUTE_MS === candidate);
  if (valid.length > 0) {
    return new Date(Math.min(...valid));
  }
  // Inside the gap of a spring-forward change: search the instant the offset changes.
  let low = wall - after * MINUTE_MS;
  let high = wall - before * MINUTE_MS;
  while (high - low > MINUTE_MS) {
    const middle = Math.floor((low + high) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (offsetMinutes(timeZone, middle) === before) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return new Date(high);
}

/** A moment of the accounting day on the calendar: clock times before the start of the day belong to the next calendar day. */
function onAccountingTimeline(day: string, clock: number, dayStart: number, timeZone: string): Date {
  return localToUtc(clock < dayStart ? addDays(day, 1) : day, clock, timeZone);
}

/** What {@link accountingInterval} needs. */
export interface AccountingRange {
  /** First accounting day, `YYYY-MM-DD`. */
  readonly from: string;
  /** Last accounting day, `YYYY-MM-DD`. */
  readonly to: string;
  /** Narrows the first day: `HH:MM` on the accounting timeline. */
  readonly fromTime?: string | undefined;
  /** Narrows the last day: `HH:MM` on the accounting timeline, the minute included. */
  readonly toTime?: string | undefined;
}

/**
 * The instants a place's data are read in: from the start of the first accounting day to the start of the day after the last one (excluded),
 * in the place's time zone, so a day lasts 23 or 25 hours when summer time changes. `fromTime` and `toTime` narrow the first and the last day.
 *
 * @param range The requested accounting days.
 * @param dayStart Start of the accounting day, minutes since midnight.
 * @param timeZone A valid IANA time zone.
 * @returns The interval, or `null` when the times leave nothing.
 */
export function accountingInterval(range: AccountingRange, dayStart: number, timeZone: string): Interval | null {
  const fromClock = parseClock(range.fromTime);
  const toClock = parseClock(range.toTime);
  const start = fromClock === null ? localToUtc(range.from, dayStart, timeZone) : onAccountingTimeline(range.from, fromClock, dayStart, timeZone);
  const end = toClock === null ? localToUtc(addDays(range.to, 1), dayStart, timeZone) : new Date(onAccountingTimeline(range.to, toClock, dayStart, timeZone).getTime() + MINUTE_MS);
  return end.getTime() > start.getTime() ? { start, end } : null;
}

/** The start of the accounting day of a place and where it comes from. */
export interface DayStart {
  readonly minutes: number;
  readonly source: DayStartSource;
}

/**
 * Chooses the start of the accounting day: the operating time of the place, else the opening time of the group, else `00:00`.
 * A value that is not `HH:MM` counts as absent.
 *
 * @param placeValue `general.operatingTime` of the place.
 * @param groupValue `settings.stats.openingTime` of the group.
 * @returns The start of the day and its source.
 */
export function resolveDayStart(placeValue: unknown, groupValue: unknown): DayStart {
  const place = parseClock(placeValue);
  if (place !== null) {
    return { minutes: place, source: 'place' };
  }
  const group = parseClock(groupValue);
  return group === null ? { minutes: 0, source: 'default' } : { minutes: group, source: 'group' };
}

/** The relative periods the server resolves, per place, from the accounting day it is now. */
export const PERIODS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'previousMonth', 'thisYear'] as const;
/**
 * The relative periods only the server asks for, in the views whose days it fixes: no client can name them (a request with one is refused as an unknown `period`).
 * `last12Months` is the month in progress and the eleven before it, whole months, from the first day of the oldest to the last day of the one in progress.
 */
export const INTERNAL_PERIODS = ['last12Months'] as const;
/** A relative period: the ones a client may ask for ({@link PERIODS}) and the ones only the server asks for ({@link INTERNAL_PERIODS}). */
export type PeriodName = (typeof PERIODS)[number] | (typeof INTERNAL_PERIODS)[number];

/** Most accounting days a relative period may span (a month of 31 days, a leap year of 366). */
export const PERIOD_MAX_DAYS: Readonly<Record<PeriodName, number>> = Object.freeze({ today: 1, yesterday: 1, thisWeek: 7, lastWeek: 7, thisMonth: 31, previousMonth: 31, thisYear: 366, last12Months: 366 });

/**
 * The accounting day a place is in at an instant: the day whose opening is at or before the instant and the next opening after it
 * (before the opening of the calendar day the place still lives the day before).
 *
 * @param nowMs The instant, in milliseconds.
 * @param dayStart Start of the accounting day, minutes since midnight.
 * @param timeZone A valid IANA time zone.
 * @returns The accounting day `YYYY-MM-DD`.
 */
export function currentAccountingDay(nowMs: number, dayStart: number, timeZone: string): string {
  const parts: Record<string, number> = {};
  for (const part of formatterOf(timeZone).formatToParts(new Date(nowMs))) {
    parts[part.type] = Number(part.value);
  }
  const day = new Date(Date.UTC(parts['year'] as number, (parts['month'] as number) - 1, parts['day'] as number)).toISOString().slice(0, 10);
  return (parts['hour'] as number) * 60 + (parts['minute'] as number) < dayStart ? addDays(day, -1) : day;
}

/**
 * The calendar days of a relative period around an accounting day: the weeks run from Monday to Sunday (ISO), the months and the year are the calendar ones; `last12Months` runs from the first day of the month eleven months back to the last day of the current one.
 *
 * @param period The relative period.
 * @param day The current accounting day `YYYY-MM-DD`.
 * @returns The first and the last day, both included.
 */
export function resolvePeriod(period: PeriodName, day: string): { from: string; to: string } {
  const date = new Date(`${day}T00:00:00Z`);
  const monday = addDays(day, 1 - (date.getUTCDay() === 0 ? 7 : date.getUTCDay()));
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const monthSpan = (offset: number): { from: string; to: string } => ({
    from: new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, month + offset + 1, 0)).toISOString().slice(0, 10),
  });
  switch (period) {
    case 'today':
      return { from: day, to: day };
    case 'yesterday':
      return { from: addDays(day, -1), to: addDays(day, -1) };
    case 'thisWeek':
      return { from: monday, to: addDays(monday, 6) };
    case 'lastWeek':
      return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case 'thisMonth':
      return monthSpan(0);
    case 'previousMonth':
      return monthSpan(-1);
    case 'thisYear':
      return { from: `${String(year).padStart(4, '0')}-01-01`, to: `${String(year).padStart(4, '0')}-12-31` };
    case 'last12Months':
      return { from: monthSpan(-11).from, to: monthSpan(0).to };
  }
}
