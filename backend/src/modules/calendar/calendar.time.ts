/**
 * Wall-clock time of a place: the only place of the calendar module that converts between UTC instants and the local days and minutes of a place's IANA time zone (`Intl.DateTimeFormat`, no library).
 *
 * The availability algorithm works in **wall minutes from the start of the place's day** (0 to 1440); this file converts at the edges. Daylight saving time is defined as follows (and tested for `Europe/Rome`):
 * - a wall time that does **not exist** (the hour skipped when the clock moves forward) is never offered as a start, and an end that falls in it is moved forward by the skipped time (the offset before the change applies);
 * - a wall time that exists **twice** (the hour repeated when the clock moves back) is read as its **first** occurrence; a booking already stored in the second occurrence is read at the same wall minutes (so it blocks the first one: the safe side).
 */

/** A calendar day of a place (`month` is 1 to 12). */
export interface WallDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** A half-open interval of wall minutes from the start of a day. */
export interface Interval {
  readonly start: number;
  readonly end: number;
}

/** Minutes of a day. */
export const DAY_MINUTES = 1440;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The formatter of a time zone (cached; the cache is bounded). */
function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let known = formatters.get(timeZone);
  if (known === undefined) {
    if (formatters.size >= 64) {
      formatters.clear();
    }
    known = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(timeZone, known);
  }
  return known;
}

/**
 * Whether a text is an IANA time zone this runtime knows.
 *
 * @param timeZone Any value.
 */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone === '') {
    return false;
  }
  try {
    formatterOf(timeZone);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses `YYYY-MM-DD` into a real calendar day.
 *
 * @param text The text.
 * @returns The day, or `null` when the text is not a date that exists (`2026-02-30`).
 */
export function parseDay(text: string): WallDay | null {
  const match = DAY_PATTERN.exec(text);
  if (match === null) {
    return null;
  }
  const day: WallDay = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(day.year, day.month - 1, day.day));
  return check.getUTCFullYear() === day.year && check.getUTCMonth() === day.month - 1 && check.getUTCDate() === day.day ? day : null;
}

/** The `YYYY-MM-DD` text of a day. */
export function dayKey(day: WallDay): string {
  return `${String(day.year).padStart(4, '0')}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}

/** The day `count` days after (or before, negative) a day. */
export function addDays(day: WallDay, count: number): WallDay {
  const moved = new Date(Date.UTC(day.year, day.month - 1, day.day + count));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

/**
 * The day `count` calendar months after a day: the same day of the month, or the last day of that month when it has no such day (the 29th of February plus 24 months is the 28th).
 *
 * @param day The day.
 * @param count How many months to add (not negative).
 */
export function addMonths(day: WallDay, count: number): WallDay {
  const first = new Date(Date.UTC(day.year, day.month - 1 + count, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return { year: first.getUTCFullYear(), month: first.getUTCMonth() + 1, day: Math.min(day.day, last) };
}

/** The number of days from the first to the second (negative when the second is before). */
export function daysBetween(from: WallDay, to: WallDay): number {
  return Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / DAY_MS);
}

/** The weekday of a day, 0 (Sunday) to 6 (Saturday), as the legacy `weekGeneric` of a place counts them. */
export function weekdayOf(day: WallDay): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

/**
 * The offset from UTC of a time zone at an instant, in milliseconds (positive east of Greenwich).
 *
 * @param timeZone A valid IANA time zone.
 * @param utcMs The instant (epoch milliseconds).
 */
export function offsetAt(timeZone: string, utcMs: number): number {
  const parts = Object.fromEntries(formatterOf(timeZone).formatToParts(new Date(Math.floor(utcMs / 1000) * 1000)).map((part) => [part.type, Number(part.value)]));
  const asUtc = Date.UTC(parts['year']!, parts['month']! - 1, parts['day']!, parts['hour']!, parts['minute']!, parts['second']!);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The instant of a wall time of a place.
 *
 * @param timeZone A valid IANA time zone.
 * @param day The local day.
 * @param minutes Wall minutes from the start of that day (it may be 1440 or more: the following days).
 * @returns `utc` (epoch milliseconds) and `exists`: `false` when that wall time was skipped by the clock (then `utc` is the instant the clock reached by moving forward by the skipped time). A wall time that exists twice gives its first occurrence.
 */
export function wallToUtc(timeZone: string, day: WallDay, minutes: number): { readonly utc: number; readonly exists: boolean } {
  const guess = Date.UTC(day.year, day.month - 1, day.day, 0, minutes);
  const before = offsetAt(timeZone, guess - DAY_MS);
  const after = offsetAt(timeZone, guess + DAY_MS);
  const candidates = [...new Set([before, after])].map((offset) => guess - offset).filter((utc) => utc + offsetAt(timeZone, utc) === guess).sort((a, b) => a - b);
  if (candidates.length > 0) {
    return { utc: candidates[0]!, exists: true };
  }
  return { utc: guess - before, exists: false };
}

/**
 * The local day and wall minutes of an instant.
 *
 * @param timeZone A valid IANA time zone.
 * @param utcMs The instant.
 */
export function wallOf(timeZone: string, utcMs: number): { readonly day: WallDay; readonly minutes: number } {
  const wall = new Date(utcMs + offsetAt(timeZone, utcMs));
  return { day: { year: wall.getUTCFullYear(), month: wall.getUTCMonth() + 1, day: wall.getUTCDate() }, minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes() };
}

/**
 * The instants a local day starts and ends at (the end is the start of the next day).
 *
 * @param timeZone A valid IANA time zone.
 * @param day The local day.
 */
export function dayBounds(timeZone: string, day: WallDay): { readonly start: number; readonly end: number } {
  return { start: wallToUtc(timeZone, day, 0).utc, end: wallToUtc(timeZone, addDays(day, 1), 0).utc };
}

/**
 * The wall minutes of an instant counted from the start of a given day (negative before it, 1440 or more after it).
 *
 * @param timeZone A valid IANA time zone.
 * @param day The reference day.
 * @param utcMs The instant.
 */
export function relativeMinutes(timeZone: string, day: WallDay, utcMs: number): number {
  const wall = wallOf(timeZone, utcMs);
  return daysBetween(day, wall.day) * DAY_MINUTES + wall.minutes;
}

/**
 * The wall minutes of a day that the clock skips (daylight saving time moving forward), `null` on an ordinary day.
 *
 * @param timeZone A valid IANA time zone.
 * @param day The local day.
 */
export function skippedMinutes(timeZone: string, day: WallDay): Interval | null {
  const bounds = dayBounds(timeZone, day);
  const first = offsetAt(timeZone, bounds.start);
  const last = offsetAt(timeZone, bounds.end - MINUTE_MS);
  if (last <= first) {
    return null;
  }
  // The single change of the day, found to the minute.
  let low = Math.floor(bounds.start / MINUTE_MS);
  let high = Math.floor(bounds.end / MINUTE_MS);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (offsetAt(timeZone, middle * MINUTE_MS) === first) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const change = high * MINUTE_MS;
  const wallStart = Date.UTC(day.year, day.month - 1, day.day);
  return { start: Math.round((change + first - wallStart) / MINUTE_MS), end: Math.round((change + last - wallStart) / MINUTE_MS) };
}

/**
 * `HH:mm` of wall minutes of a day.
 *
 * @param minutes Minutes from 0 to 1439.
 */
export function formatMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Wall minutes of an `HH:mm` text.
 *
 * @param text A text such as `09:30`.
 * @returns The minutes, or `null` when the text is not a time of the day.
 */
export function parseMinutes(text: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}
