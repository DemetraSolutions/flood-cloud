/**
 * Days and months of the report "receipts and invoices" (step DOC11a): the day of a closure or of a document is the calendar day of its instant in the time zone of the place (the platform's fiscal zone when the place has none or has an unknown one).
 *
 * @module
 */

/** The time zone of a place that has none, and of the documents that have no place. */
export const DEFAULT_TIME_ZONE = 'Europe/Rome';

/** The widest offsets a time zone has from UTC (+14:00 and -12:00), in hours, plus one: the reads are wider than the month by this much so that no day of the month is missed in any zone. */
const MARGIN_MS = 15 * 3_600_000;

const formatters = new Map<string, Intl.DateTimeFormat | null>();

/** The formatter of a zone, `null` when the platform does not know it. */
function formatterOf(timeZone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timeZone)) {
    try {
      formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
    } catch {
      // A name the platform does not know: the default zone is used instead (a place is never refused for it).
      formatters.set(timeZone, null);
    }
  }
  return formatters.get(timeZone) ?? null;
}

/**
 * The time zone a place is read in: its own when the platform knows it, else {@link DEFAULT_TIME_ZONE}.
 *
 * @param raw The stored time zone of the place.
 */
export function timeZoneOf(raw: unknown): string {
  return typeof raw === 'string' && raw !== '' && formatterOf(raw) !== null ? raw : DEFAULT_TIME_ZONE;
}

/**
 * The calendar day of an instant in a time zone.
 *
 * @param date The instant.
 * @param timeZone A zone the platform knows (see {@link timeZoneOf}).
 * @returns `YYYY-MM-DD`.
 */
export function dayOf(date: Date, timeZone: string): string {
  const parts = formatterOf(timeZone)!.formatToParts(date);
  const part = (type: string): string => parts.find((entry) => entry.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The window of reads of a month. */
export interface MonthWindow {
  /** Start of the month in UTC minus the margin: closures and documents are read from here (`$gte`). */
  readonly from: Date;
  /** Start of the next month in UTC plus the margin (`$lt`). */
  readonly to: Date;
}

/**
 * The window to read the data of a month with: wider than the month by the largest offset of a time zone, because the day of a closure is decided afterwards, in the zone of its place.
 *
 * @param month The month, `YYYY-MM`.
 */
export function monthWindow(month: string): MonthWindow {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  return { from: new Date(Date.UTC(year, index, 1) - MARGIN_MS), to: new Date(Date.UTC(year, index + 1, 1) + MARGIN_MS) };
}

/**
 * The days of a month.
 *
 * @param month The month, `YYYY-MM`.
 * @returns `YYYY-MM-01` to the last day of the month.
 */
export function daysOfMonth(month: string): string[] {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return Array.from({ length: last }, (_, day) => `${month}-${String(day + 1).padStart(2, '0')}`);
}
