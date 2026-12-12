/**
 * Pure date and time functions of the calendar. Every day and every hour of the calendar is a
 * day and an hour of the **time zone of the point of sale**, never of the browser: the functions
 * here convert between instants (milliseconds since the epoch, as `Date.parse` reads the ISO
 * strings of the API) and the local `YYYY-MM-DD` / `HH:mm` of an IANA zone, using only `Intl`.
 * @module
 */

/** A calendar day as the API writes it: `YYYY-MM-DD`. */
export type DateString = string;

/** The local parts of an instant in a time zone. */
export interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

/** Minutes in a day of the grid (the grid always shows 24 wall-clock hours). */
export const MINUTES_PER_DAY = 1440;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Whether a text is a real `YYYY-MM-DD` day (`2027-02-30` is not).
 *
 * @param value Any value.
 */
export function isDateString(value: unknown): value is DateString {
  if (typeof value !== 'string') {
    return false;
  }
  const match = DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Whether a text is a valid `HH:mm` time.
 *
 * @param value Any value.
 */
export function isTimeString(value: unknown): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value);
}

/**
 * The local year, month, day, hour and minute of an instant in a time zone.
 *
 * @param instant Milliseconds since the epoch.
 * @param timeZone IANA zone (`Europe/Rome`).
 */
export function zonedParts(instant: number, timeZone: string): ZonedParts {
  const found: Record<string, number> = {};
  for (const part of formatterOf(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') {
      found[part.type] = Number(part.value);
    }
  }
  return {
    year: found['year']!,
    month: found['month']!,
    day: found['day']!,
    hour: found['hour']!,
    minute: found['minute']!,
  };
}

/** Minutes the zone is ahead of UTC at an instant (60 or 120 in Rome). */
function offsetMinutes(instant: number, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUtc - Math.floor(instant / MINUTE_MS) * MINUTE_MS) / MINUTE_MS);
}

/**
 * The instant of a local day and time in a zone. A time that does not exist (the hour skipped
 * when the clocks go forward) resolves to the instant after the gap; a time that exists twice
 * (clocks going back) resolves to the first one.
 *
 * @param date Local day.
 * @param time Local time `HH:mm`.
 * @param timeZone IANA zone.
 * @returns Milliseconds since the epoch.
 */
export function zonedToInstant(date: DateString, time: string, timeZone: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offset a day before and a day after tell both sides of a change of the clocks.
  const guess = wall - offsetMinutes(wall, timeZone) * MINUTE_MS;
  const offsets = new Set([
    offsetMinutes(guess - DAY_MS, timeZone),
    offsetMinutes(guess + DAY_MS, timeZone),
  ]);
  const candidates = [...offsets].map((offset) => wall - offset * MINUTE_MS);
  const valid = candidates.filter(
    (instant) => offsetMinutes(instant, timeZone) * MINUTE_MS === wall - instant,
  );
  return valid.length > 0 ? Math.min(...valid) : Math.max(...candidates);
}

/**
 * The local day of an instant.
 *
 * @param instant Milliseconds since the epoch.
 * @param timeZone IANA zone.
 */
export function dateOf(instant: number, timeZone: string): DateString {
  const { year, month, day } = zonedParts(instant, timeZone);
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

/**
 * Minutes since the local midnight of an instant (wall clock).
 *
 * @param instant Milliseconds since the epoch.
 * @param timeZone IANA zone.
 */
export function minutesOfDay(instant: number, timeZone: string): number {
  const { hour, minute } = zonedParts(instant, timeZone);
  return hour * 60 + minute;
}

/**
 * The local time `HH:mm` of an instant.
 *
 * @param instant Milliseconds since the epoch.
 * @param timeZone IANA zone.
 */
export function timeOf(instant: number, timeZone: string): string {
  return minutesToTime(minutesOfDay(instant, timeZone));
}

/**
 * Today in a zone.
 *
 * @param now Milliseconds since the epoch.
 * @param timeZone IANA zone.
 */
export function todayIn(now: number, timeZone: string): DateString {
  return dateOf(now, timeZone);
}

/**
 * Turns minutes since midnight into `HH:mm`.
 *
 * @param minutes 0 to 1440 (1440 reads `24:00`).
 */
export function minutesToTime(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/**
 * Turns `HH:mm` into minutes since midnight.
 *
 * @param time A valid `HH:mm`.
 */
export function timeToMinutes(time: string): number {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return hour * 60 + minute;
}

/**
 * Rounds minutes to the nearest multiple of the step of the appointments.
 *
 * @param minutes Any minutes.
 * @param step Step in minutes (positive).
 */
export function snapMinutes(minutes: number, step: number): number {
  return Math.round(minutes / step) * step;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function utcOf(date: DateString): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day);
}

function fromUtc(ms: number): DateString {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/**
 * A day some days away.
 *
 * @param date Local day.
 * @param days Days to add (negative to go back).
 */
export function addDays(date: DateString, days: number): DateString {
  return fromUtc(utcOf(date) + days * DAY_MS);
}

/**
 * A day some months away; the day of the month is kept, or the last one of a shorter month.
 *
 * @param date Local day.
 * @param months Months to add (negative to go back).
 */
export function addMonths(date: DateString, months: number): DateString {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last)));
}

/** Months from today beyond which appointments and generic events cannot be placed (as the backend). */
export const BOOKING_HORIZON_MONTHS = 24;

/**
 * The last day an appointment or a generic event can be placed on: 24 months from today, in the
 * time zone of the point of sale (the day of the month is kept, or the last one of a shorter month).
 *
 * @param today Today in the zone of the point of sale.
 */
export function maxBookingDate(today: DateString): DateString {
  return addMonths(today, BOOKING_HORIZON_MONTHS);
}

/**
 * Whether a day is past the last one that can be booked.
 *
 * @param date Local day (anything that is not a day is never too far).
 * @param today Today in the zone of the point of sale.
 */
export function isBeyondHorizon(date: string, today: DateString): boolean {
  return isDateString(date) && date > maxBookingDate(today);
}

/** Whether a text contains `<` or `>`, which the backend refuses in titles and descriptions. */
export function hasForbiddenCharacters(text: string): boolean {
  return text.includes('<') || text.includes('>');
}

/**
 * Day of the week of a local day, Monday first.
 *
 * @param date Local day.
 * @returns 0 for Monday up to 6 for Sunday.
 */
export function weekdayOf(date: DateString): number {
  return (new Date(utcOf(date)).getUTCDay() + 6) % 7;
}

/**
 * The Monday of the week of a day.
 *
 * @param date Local day.
 */
export function startOfWeek(date: DateString): DateString {
  return addDays(date, -weekdayOf(date));
}

/**
 * The seven days of the week of a day, Monday first.
 *
 * @param date Local day.
 */
export function weekDates(date: DateString): DateString[] {
  const monday = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/**
 * The weeks that cover a month, Monday first (four to six rows of seven days).
 *
 * @param date Any day of the month.
 */
export function monthWeeks(date: DateString): DateString[][] {
  const first = `${date.slice(0, 7)}-01`;
  const next = addMonths(first, 1);
  const weeks: DateString[][] = [];
  for (let monday = startOfWeek(first); monday < next; monday = addDays(monday, 7)) {
    weeks.push(weekDates(monday));
  }
  return weeks;
}

/**
 * The first day of a month.
 *
 * @param year Year.
 * @param month 1 to 12.
 */
export function firstOfMonth(year: number, month: number): DateString {
  return `${String(year).padStart(4, '0')}-${pad(month)}-01`;
}

/**
 * The half-open interval of instants a local day covers (23 or 25 hours on the days the clocks change).
 *
 * @param date Local day.
 * @param timeZone IANA zone.
 */
export function dayInterval(date: DateString, timeZone: string): { from: number; to: number } {
  return {
    from: zonedToInstant(date, '00:00', timeZone),
    to: zonedToInstant(addDays(date, 1), '00:00', timeZone),
  };
}

/**
 * The part of an event that falls on a local day, in minutes of the wall clock of that day.
 *
 * @param start Start of the event (ms).
 * @param end End of the event (ms).
 * @param date Local day.
 * @param timeZone IANA zone.
 * @returns `null` when the event does not touch the day.
 */
export function clipToDay(
  start: number,
  end: number,
  date: DateString,
  timeZone: string,
): { startMin: number; endMin: number } | null {
  const day = dayInterval(date, timeZone);
  if (end <= day.from || start >= day.to) {
    return null;
  }
  return {
    startMin: start < day.from ? 0 : minutesOfDay(start, timeZone),
    endMin: end >= day.to ? MINUTES_PER_DAY : minutesOfDay(end, timeZone),
  };
}
