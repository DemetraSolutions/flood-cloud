import { FilterValues } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';

/** The query parameters of the page and of the server (the server answers `422` to any other). */
export const RECEIPTS_FILTERS = ['month', 'companyId', 'placeId'] as const;

const MONTH = /^(202\d|20[3-9]\d)-(0[1-9]|1[0-2])$/;

/**
 * Whether a text is a month the server accepts (`YYYY-MM`, from 2020 to 2099).
 *
 * @param text The text.
 */
export function isMonth(text: string): boolean {
  return MONTH.test(text);
}

/**
 * The month of an instant in the clock of the browser.
 *
 * @param nowSeconds Epoch seconds (the server clock).
 * @returns For example `2026-12`.
 */
export function monthOf(nowSeconds: number): string {
  const date = new Date(nowSeconds * 1000);
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * The filters of the URL that have a valid value; the others are dropped, never sent.
 *
 * @param raw The query parameters of the URL.
 */
export function validReceiptsFilters(raw: Readonly<Record<string, string | undefined>>): FilterValues {
  const result: Record<string, string> = {};
  const month = raw['month']?.trim();
  if (month !== undefined && isMonth(month)) {
    result['month'] = month;
  }
  for (const name of ['companyId', 'placeId']) {
    const value = raw[name]?.trim();
    if (value !== undefined && OBJECT_ID.test(value)) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The query of the report and of the workbook: the valid filters, and the current month when the
 * URL has none (the month is required by the server).
 *
 * @param filters The valid filters.
 * @param currentMonth The month to use by default.
 */
export function receiptsRequest(filters: FilterValues, currentMonth: string): Record<string, string> {
  return { month: currentMonth, ...filters };
}
