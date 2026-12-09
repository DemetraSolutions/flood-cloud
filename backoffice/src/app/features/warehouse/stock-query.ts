import { addDays, isDay } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';
import { MovementFilters, movementRequest, validMovementFilters } from './warehouse-query';
import { STOCK_QUANTITIES, STOCK_VALUATIONS } from './stock.types';

/** The filters of a page as they are in the URL and in the request: text by name. */
export type StockFilters = Readonly<Record<string, string>>;

/** Names of the filters of the current stock. */
export const STOCK_FILTER_NAMES = ['placeId', 'storageId', 'categoryId', 'quantity', 'valuation', 'q'] as const;

/** Names of the filters of the stock at a date. */
export const AT_DATE_FILTER_NAMES = ['placeId', 'storageId', 'date', 'categoryId', 'q'] as const;

/** Longest search text the server takes. */
export const MAX_SEARCH = 100;

/** Longest period of the printed movements, in days (both ends included). */
export const MAX_PRINT_DAYS = 366;

const VALID: Readonly<Record<string, (value: string) => boolean>> = {
  placeId: (value) => OBJECT_ID.test(value),
  storageId: (value) => OBJECT_ID.test(value),
  categoryId: (value) => OBJECT_ID.test(value),
  quantity: (value) => (STOCK_QUANTITIES as readonly string[]).includes(value),
  valuation: (value) => (STOCK_VALUATIONS as readonly string[]).includes(value),
  date: isDay,
  q: (value) => value.length >= 1 && value.length <= MAX_SEARCH,
};

function validOf(names: readonly string[], raw: Readonly<Record<string, string | undefined>>): StockFilters {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = raw[name]?.trim();
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The filters of the current stock that have a valid value (the others are dropped, never sent: the server answers `422`).
 *
 * @param raw The query parameters of the URL.
 */
export function validStockFilters(raw: Readonly<Record<string, string | undefined>>): StockFilters {
  return validOf(STOCK_FILTER_NAMES, raw);
}

/**
 * The filters of the stock at a date that have a valid value.
 *
 * @param raw The query parameters of the URL.
 */
export function validAtDateFilters(raw: Readonly<Record<string, string | undefined>>): StockFilters {
  return validOf(AT_DATE_FILTER_NAMES, raw);
}

/**
 * The query of a stock report: the filters, once the storage is chosen (point of sale and storage are required) and, for the stock at a date, the date.
 *
 * @param filters The valid filters.
 * @param needsDate Whether the report needs a date too.
 * @returns The query, `null` while something required is missing (nothing is asked).
 */
export function stockRequest(filters: StockFilters, needsDate: boolean): Record<string, string> | null {
  const complete = filters['placeId'] !== undefined && filters['storageId'] !== undefined && (!needsDate || filters['date'] !== undefined);
  return complete ? { ...filters } : null;
}

/** The days of the printed movements and what is wrong with them. */
export interface PrintPeriod {
  readonly from: string;
  readonly to: string;
  readonly problem: 'WAREHOUSE.PRINT.PERIOD_ORDER' | 'WAREHOUSE.PRINT.PERIOD_LONG' | null;
}

/**
 * The period of the printed movements. Unlike the list it has no default: the user chooses both days.
 *
 * @param filters The valid filters.
 * @returns The period, `null` while a day is missing.
 */
export function printPeriod(filters: MovementFilters): PrintPeriod | null {
  const from = filters['from'];
  const to = filters['to'];
  if (from === undefined || to === undefined) {
    return null;
  }
  const order = to < from;
  const long = !order && addDays(from, MAX_PRINT_DAYS) <= to;
  return { from, to, problem: order ? 'WAREHOUSE.PRINT.PERIOD_ORDER' : long ? 'WAREHOUSE.PRINT.PERIOD_LONG' : null };
}

/**
 * The valid filters of the printed movements (the ones of the list).
 *
 * @param raw The query parameters of the URL.
 */
export const validPrintFilters = validMovementFilters;

/**
 * The query of the printed movements.
 *
 * @param filters The valid filters.
 * @param period The period of {@link printPeriod}.
 * @returns The query, `null` while the period is missing or wrong.
 */
export function printRequest(filters: MovementFilters, period: PrintPeriod | null): Record<string, string> | null {
  if (period === null || period.problem !== null) {
    return null;
  }
  return movementRequest(filters, { from: period.from, to: period.to, problem: null });
}
