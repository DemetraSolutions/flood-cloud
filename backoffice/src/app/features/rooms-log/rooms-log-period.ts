import { MAX_PERIOD_DAYS } from './rooms-log.types';

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** An ISO 8601 instant in UTC, as the API takes and the URL keeps. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

/** Why a period cannot be searched: the end is not after the start, or it is longer than allowed. */
export type PeriodProblem = 'ORDER' | 'TOO_LONG';

/**
 * Reads an instant of the URL.
 *
 * @param value Query parameter, as the router binds it.
 * @returns The instant as an ISO 8601 string in UTC, `null` when it is missing or not an instant.
 */
export function parseInstant(value: string | undefined): string | null {
  if (value === undefined || !INSTANT.test(value)) {
    return null;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * The text of a `datetime-local` field for an instant, in the time zone of the browser.
 *
 * @param instant ISO 8601 instant.
 * @returns For example `2026-12-09T00:00`.
 */
export function toLocalInput(instant: string): string {
  const date = new Date(instant);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/**
 * The instant a `datetime-local` field holds, read in the time zone of the browser.
 *
 * @param text Value of the field (`2026-12-09T00:00`), empty while the user has not finished typing.
 * @returns The instant as an ISO 8601 string in UTC, `null` when the text is not a complete date and time.
 */
export function fromLocalInput(text: string): string | null {
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * The period the page starts with: today from 00:00 to tomorrow 00:00 in the time zone of the browser.
 *
 * @param now The current time.
 */
export function defaultPeriod(now: Date): { readonly from: string; readonly to: string } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

/**
 * Whether a period can be searched.
 *
 * @param from Start, ISO 8601 instant.
 * @param to End, ISO 8601 instant.
 * @returns The problem, `null` when the period is fine (start before end, at most 31 days).
 */
export function periodProblem(from: string, to: string): PeriodProblem | null {
  const span = Date.parse(to) - Date.parse(from);
  if (span <= 0) {
    return 'ORDER';
  }
  return span > MAX_PERIOD_DAYS * DAY_MS ? 'TOO_LONG' : null;
}
