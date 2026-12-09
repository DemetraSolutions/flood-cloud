import {
  DocumentKind,
  ELECTRONIC_TYPES,
  filtersOf,
  FilterName,
  OBJECT_ID,
  SEND_STATUSES,
} from './documents.types';

/** The filters of a list as they are in the URL and in the request: text by name. */
export type FilterValues = Readonly<Record<string, string>>;

const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;

/** Whether a text is a calendar day (`2026-12-04`) that exists. */
export function isDay(text: string): boolean {
  if (!DAY.test(text)) {
    return false;
  }
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/**
 * A day moved by some days (`2026-12-04` + 1 = `2026-12-05`), in the calendar and not in the
 * clock of the browser.
 *
 * @param day The day, valid.
 * @param days The days to add, also negative.
 */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Today as a calendar day of the clock given.
 *
 * @param nowSeconds Epoch seconds (the server clock).
 */
export function dayOf(nowSeconds: number): string {
  const date = new Date(nowSeconds * 1000);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Whether a value of a filter is acceptable to the backend; the invalid ones of a URL are dropped. */
const VALID: Readonly<Record<FilterName, (value: string) => boolean>> = {
  companyId: (value) => OBJECT_ID.test(value),
  placeId: (value) => OBJECT_ID.test(value),
  contactId: (value) => OBJECT_ID.test(value),
  q: (value) => value.length >= 1 && value.length <= 100,
  prefixSuffix: (value) => value.length >= 1 && value.length <= 20,
  number: (value) => /^\d{1,9}$/.test(value),
  totalMin: (value) => AMOUNT.test(value),
  totalMax: (value) => AMOUNT.test(value),
  from: isDay,
  to: isDay,
  documentType: (value) => (ELECTRONIC_TYPES as readonly string[]).includes(value),
  sendStatus: (value) => (SEND_STATUSES as readonly string[]).includes(value),
  hasCreditNote: (value) => value === 'true',
  invoiced: (value) => value === 'true' || value === 'false',
  orderStatus: (value) => /^(?:[1-9]|1[0-2])$/.test(value),
};

/**
 * The filters of the URL that the type accepts and that have a valid value (the others are
 * dropped, never sent): the server answers `422` to a filter that is not allowed for the type.
 *
 * @param kind The type of the list.
 * @param raw The query parameters of the URL.
 */
export function validFilters(kind: DocumentKind, raw: Readonly<Record<string, string | undefined>>): FilterValues {
  const result: Record<string, string> = {};
  for (const name of filtersOf(kind)) {
    const value = raw[name]?.trim();
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  return result;
}

/** What is wrong with the period of a list, as a dictionary key. */
export type PeriodProblem = 'DOCUMENTS.PERIOD.ORDER' | 'DOCUMENTS.PERIOD.TOO_LONG';

/** The period a list shows: the days the user sees (the last one included) and the problem, if any. */
export interface Period {
  readonly from: string | null;
  readonly to: string | null;
  readonly problem: PeriodProblem | null;
}

/**
 * The period of a list. Without a customer the backend wants both ends and at most one year, so
 * the days not chosen are the last 30 days up to today; with a customer the period is whatever
 * the user chose, also none (all his documents).
 *
 * @param filters The valid filters.
 * @param today Today, a valid day.
 */
export function periodOf(filters: FilterValues, today: string): Period {
  const chosen = filters['contactId'] !== undefined;
  const from = filters['from'] ?? (chosen ? null : addDays(today, 1 - DEFAULT_DAYS));
  const to = filters['to'] ?? (chosen ? null : today);
  if (from === null || to === null) {
    return { from, to, problem: null };
  }
  if (to < from) {
    return { from, to, problem: 'DOCUMENTS.PERIOD.ORDER' };
  }
  const limit = new Date(`${from}T00:00:00Z`);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  const exclusive = addDays(to, 1);
  const tooLong = !chosen && Date.parse(`${exclusive}T00:00:00Z`) > limit.getTime();
  return { from, to, problem: tooLong ? 'DOCUMENTS.PERIOD.TOO_LONG' : null };
}

/**
 * The query of the list and of the CSV: the type, the valid filters, the period (the last day
 * made exclusive, as the backend wants it) and, in the tab of the errors, `sendState=error`.
 *
 * @param kind The type of the list.
 * @param filters The valid filters.
 * @param period The period of {@link periodOf}.
 * @param errors Whether the tab of the errors is open (only for a fiscal type).
 * @returns The query, `null` while the period is not valid (nothing is asked).
 */
export function requestFilters(kind: DocumentKind, filters: FilterValues, period: Period, errors: boolean): FilterValues | null {
  if (period.problem !== null) {
    return null;
  }
  const query: Record<string, string> = { ...filters, type: kind.type };
  delete query['from'];
  delete query['to'];
  if (period.from !== null) {
    query['from'] = period.from;
  }
  if (period.to !== null) {
    query['to'] = addDays(period.to, 1);
  }
  if (errors && kind.fiscal) {
    query['sendState'] = 'error';
  }
  return query;
}
