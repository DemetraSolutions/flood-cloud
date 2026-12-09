import { endOfDayInRome } from '../groups/onboarding.documents.ts';
import { MAX_CURSOR_LENGTH, MAX_SEARCH_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { MAX_DOCUMENT_YEAR, MIN_DOCUMENT_YEAR } from '../documents/documents.limits.ts';
import { MOVEMENT_ORIGINS, MOVEMENT_TYPES, WAREHOUSE_MAX_LIMIT, storageNeedsPlace } from './warehouse.schemas.ts';

/** The URL segment of the current stock under `/groups/{groupId}` (`stock`, `stock/summary` and, with the suffix `.csv`, the export). */
export const WAREHOUSE_STOCK_SEGMENT = 'warehouse/stock';

/** The URL segment of the stock at a date under `/groups/{groupId}`. */
export const WAREHOUSE_STOCK_AT_DATE_SEGMENT = 'warehouse/stock-at-date';

/** The URL segment of the movements with their lines, for printing, under `/groups/{groupId}`. */
export const WAREHOUSE_MOVEMENT_LINES_SEGMENT = 'warehouse/movements/lines';

/** Largest page of the movements with their lines (each carries all its lines, so the page is smaller than the one of the list). */
export const MOVEMENT_LINES_MAX_LIMIT = 100;

/** Default page of the movements with their lines. */
export const MOVEMENT_LINES_DEFAULT_LIMIT = 50;

/** Default page of the stock reports (one row for each product). */
export const STOCK_DEFAULT_LIMIT = 50;

/** Longest period the printed movements may cover, in days. */
export const MOVEMENT_LINES_MAX_DAYS = 366;

/** The milliseconds in a day. */
const DAY_MS = 86_400_000;

/**
 * The stock a product has in the storage, as a filter: every product (`all`, the only one that shows a stock that is not a number), the ones with some stock (`positive`), a negative one (`negative`), none (`zero`, a product that was never moved included), none or some
 * (`nonNegative`) and the ones below the minimum of the product for the storage (`belowMin`: stock smaller than the minimum, a product with no minimum is never below it).
 */
export const STOCK_QUANTITY_FILTERS = ['all', 'positive', 'negative', 'zero', 'nonNegative', 'belowMin'] as const;

/** The cost a stock is valued at: the weighted average, the average and the last price of the loads of the product, or none (no value is computed). */
export const STOCK_VALUATIONS = ['weighted', 'average', 'last', 'none'] as const;

/** The paging parameters of a page of a report: `limit` (1 to `max`) and the opaque `cursor`. */
const paging = (max: number) => ({ limit: optional(integerString({ min: 1, max })), cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })) });

/** The search text of the products (name, code or barcode). */
const searchText = () => optional(string({ min: 1, max: MAX_SEARCH_LENGTH, trim: true }));

/** The place and the storage a stock is read in: both are required, and are judged by the server against the perimeter of the caller. */
const where = { placeId: objectId(), storageId: objectId() };

/** The filters the current stock, its totals and its export share. */
const stockFilters = {
  ...where,
  categoryId: optional(objectId()),
  quantity: optional(enumOf(STOCK_QUANTITY_FILTERS)),
  valuation: optional(enumOf(STOCK_VALUATIONS)),
  q: searchText(),
};

/** Query of `GET /v1/groups/{groupId}/warehouse/stock`. */
export const stockQuery = object({ ...stockFilters, ...paging(WAREHOUSE_MAX_LIMIT) });

/** Validated query of the current stock. */
export type StockQuery = Infer<typeof stockQuery>;

/** Query of the totals and of the CSV of the current stock (`stock/summary`, `stock.csv`): the filters of the list, no pagination. */
export const stockFiltersQuery = object(stockFilters);

/** The filters of the current stock after validation. */
export type StockFilters = Infer<typeof stockFiltersQuery>;

/** The first year and the last year the date of a report may be in (the years the warehouse works in). */
const inYears = (date: Date): boolean => date.getUTCFullYear() >= MIN_DOCUMENT_YEAR && date.getUTCFullYear() <= MAX_DOCUMENT_YEAR;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * The instant a stock is computed at: a UTC date-time (`2026-03-31T21:59:59Z`) is that very instant, a calendar date (`2026-03-31`) is the **end** of that day in `Europe/Rome` (23:59:59 local time), so "the stock at the 31st" includes the movements of the 31st. An impossible date, a text of any other
 * form and a year outside the years the warehouse works in are a `format` problem.
 */
const asOf: Schema<Date, false> = transform(
  string({ min: 1, max: 40, normalize: false }),
  (text) => {
    const dateOnly = DATE_ONLY.test(text);
    if (!dateOnly && !DATE_TIME.test(text)) {
      return undefined;
    }
    const start = new Date(text);
    const significant = dateOnly ? 10 : 19;
    if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, significant) !== text.slice(0, significant)) {
      return undefined;
    }
    const at = dateOnly ? endOfDayInRome(start) : start;
    return inYears(at) ? at : undefined;
  },
  'format',
);

/** The filters the stock at a date and its export share: the place, the storage, the date and the products (category, text). */
const atDateFilters = { ...where, date: asOf, categoryId: optional(objectId()), q: searchText() };

/** Query of `GET /v1/groups/{groupId}/warehouse/stock-at-date`. */
export const stockAtDateQuery = object({ ...atDateFilters, ...paging(WAREHOUSE_MAX_LIMIT) });

/** Validated query of the stock at a date. */
export type StockAtDateQuery = Infer<typeof stockAtDateQuery>;

/** Query of the export of the stock at a date: the filters, no pagination. */
export const stockAtDateFiltersQuery = object(atDateFilters);

/** The filters of the stock at a date after validation. */
export type StockAtDateFilters = Infer<typeof stockAtDateFiltersQuery>;

/** The filters of the printed movements: the ones of the list of the movements (and `productId`, which also keeps only the lines of that product), with the period required. */
const linesFilters = {
  dateFrom: isoDate(),
  dateTo: isoDate(),
  type: optional(enumOf(MOVEMENT_TYPES)),
  ruleId: optional(string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false })),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  storageId: optional(objectId()),
  supplierId: optional(objectId()),
  productId: optional(objectId()),
  origin: optional(enumOf(MOVEMENT_ORIGINS)),
  inventoryId: optional(objectId()),
};

/** The period runs forward (`dateTo` after `dateFrom`) and is at most {@link MOVEMENT_LINES_MAX_DAYS} days. */
const periodBounded = (value: { readonly dateFrom: Date; readonly dateTo: Date }): string[] => {
  const span = value.dateTo.getTime() - value.dateFrom.getTime();
  return span <= 0 || span > MOVEMENT_LINES_MAX_DAYS * DAY_MS ? ['dateTo'] : [];
};

/** Query of `GET /v1/groups/{groupId}/warehouse/movements/lines`: `dateFrom` is included, `dateTo` is excluded, the period is at most 366 days. */
export const movementLinesQuery = refine(object({ ...linesFilters, ...paging(MOVEMENT_LINES_MAX_LIMIT) }), (value) => [...periodBounded(value), ...storageNeedsPlace(value)], 'incorrect');

/** Validated query of the printed movements. */
export type MovementLinesQuery = Infer<typeof movementLinesQuery>;

/** Query of the export of the printed movements: the filters, no pagination. */
export const movementLinesFiltersQuery = refine(object(linesFilters), (value) => [...periodBounded(value), ...storageNeedsPlace(value)], 'incorrect');

/** The filters of the printed movements after validation. */
export type MovementLinesFilters = Infer<typeof movementLinesFiltersQuery>;
