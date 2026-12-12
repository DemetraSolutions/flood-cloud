import { addDays, FilterValues, isDay } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';
import { DEFERRED_DEFAULT_LIMIT, DEFERRED_PAGE_SIZES, DEFERRED_SOURCES, DeferredSource } from './deferred-invoices.types';

/** The filters the page keeps in the URL and the server accepts (it answers `422` to any other). */
export const DEFERRED_FILTERS = ['from', 'to', 'companyId', 'placeId', 'contactId'] as const;

/** Days the period covers when the URL does not choose. */
const DEFAULT_DAYS = 30;

/** What is wrong with the period, as a dictionary key. */
export type DeferredPeriodProblem = 'DEFERRED_INVOICES.PERIOD.ORDER' | 'DEFERRED_INVOICES.PERIOD.TOO_LONG';

/** The period the page shows (the days the user sees, the last one included) and its problem, if any. */
export interface DeferredPeriod {
  readonly from: string;
  readonly to: string;
  readonly problem: DeferredPeriodProblem | null;
}

/**
 * Whether a text is one of the kinds of source.
 *
 * @param text The text, `undefined` when the URL has none.
 */
export function isDeferredSource(text: string | undefined): text is DeferredSource {
  return (DEFERRED_SOURCES as readonly (string | undefined)[]).includes(text);
}

/**
 * The filters of the URL that have a valid value; the others are dropped, never sent.
 *
 * @param raw The query parameters of the URL.
 */
export function validDeferredFilters(raw: Readonly<Record<string, string | undefined>>): FilterValues {
  const result: Record<string, string> = {};
  for (const name of DEFERRED_FILTERS) {
    const value = raw[name]?.trim();
    if (value !== undefined && (name === 'from' || name === 'to' ? isDay(value) : OBJECT_ID.test(value))) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The period: the days chosen; the end not chosen is today and the start not chosen is 30 days before the end. The server
 * wants both ends and at most one year (the end is exclusive there, so the last day is moved).
 *
 * @param filters The valid filters.
 * @param today Today, a valid day.
 */
export function deferredPeriod(filters: FilterValues, today: string): DeferredPeriod {
  const to = filters['to'] ?? today;
  const from = filters['from'] ?? addDays(to, 1 - DEFAULT_DAYS);
  if (to < from) {
    return { from, to, problem: 'DEFERRED_INVOICES.PERIOD.ORDER' };
  }
  const limit = new Date(`${from}T00:00:00Z`);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  const tooLong = Date.parse(`${addDays(to, 1)}T00:00:00Z`) > limit.getTime();
  return { from, to, problem: tooLong ? 'DEFERRED_INVOICES.PERIOD.TOO_LONG' : null };
}

/**
 * The query of the candidates.
 *
 * @param source The tab.
 * @param filters The valid filters.
 * @param period The period of {@link deferredPeriod}.
 * @param limit The groups of a page.
 * @param cursor The cursor of the page, `undefined` for the first.
 * @returns The query, `null` while the period is not valid (nothing is asked).
 */
export function candidatesRequest(
  source: DeferredSource,
  filters: FilterValues,
  period: DeferredPeriod,
  limit: number,
  cursor: string | undefined,
): Record<string, string | number> | null {
  const base = candidatesFileQuery(source, filters, period);
  if (base === null) {
    return null;
  }
  const query: Record<string, string | number> = { ...base, limit };
  if (cursor !== undefined && cursor !== '') {
    query['cursor'] = cursor;
  }
  return query;
}

/**
 * The query of the files of the candidates (`candidates.csv` and `candidates.xlsx`): the one of
 * the list without the page (`limit` and `cursor` are refused by the server).
 *
 * @param source The tab.
 * @param filters The valid filters.
 * @param period The period of {@link deferredPeriod}.
 * @returns The query, `null` while the period is not valid (nothing is asked).
 */
export function candidatesFileQuery(
  source: DeferredSource,
  filters: FilterValues,
  period: DeferredPeriod,
): Record<string, string> | null {
  if (period.problem !== null) {
    return null;
  }
  return { ...filters, source, from: period.from, to: addDays(period.to, 1) };
}

/**
 * The page size of the URL, the default one when it is missing or not offered.
 *
 * @param text The `limit` parameter.
 */
export function pageSizeOf(text: string | undefined): number {
  const value = Number(text);
  return (DEFERRED_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFERRED_DEFAULT_LIMIT;
}
