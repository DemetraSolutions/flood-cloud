import { OBJECT_ID_PATTERN } from '../db/names.ts';
import type { CustomerData } from '../auth/internal-token.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { PERIODS, PERIOD_MAX_DAYS, countDays, isCalendarDay, parseClock } from './accounting-day.ts';
import type { PeriodName } from './accounting-day.ts';
import { DIMENSION_NAMES, MEASURE_NAMES, dimensionOf, measureOf } from './catalog.ts';
import type { DimensionName, MeasureName } from './catalog.ts';
import { MAX_LIMIT } from './compile.ts';
import type { CompiledQuery } from './compile.ts';
import { REFERENCES } from './reference-period.ts';
import type { ReferenceName } from './reference-period.ts';
import { MAX_PLACES } from './scope.ts';

/** Longest period in accounting days. */
export const MAX_PERIOD_DAYS = 366;
/** Most queries in one request. */
export const MAX_QUERIES = 10;
/** Most measures in one query. */
export const MAX_MEASURES = 30;
/** Most dimensions in one query. */
export const MAX_DIMENSIONS = 2;

/** Most categories, operators and senders one request may filter on. */
export const MAX_FILTER_CATEGORIES = 50;
export const MAX_FILTER_USERS = 100;
/** Most customers one request may filter on. */
export const MAX_FILTER_CUSTOMERS = 50;

/**
 * The filters of a request: each one narrows what every query reads, identically in every slice of the period.
 * `categories`, `sentBy`, `freeProduct` and `tgm` read the lines, so they need queries of line measures only; `operators` reads the sales (`userId`) and the logs of the rooms, neither the documents nor
 * the winnings; `customers` reads the customer copied in the sale, so it fits the sale and line levels only.
 */
export interface RequestFilters {
  /** Category ids (hex): a line counts when ANY category of its path is one of them. */
  readonly categories?: readonly string[] | undefined;
  /** User ids (hex) of the operators: the sales they took. */
  readonly operators?: readonly string[] | undefined;
  /** Customer ids (hex): the sales whose customer copy carries one of them (sale and line levels). */
  readonly customers?: readonly string[] | undefined;
  /** User ids (hex) of the senders: the lines they sent (`sentBy`). */
  readonly sentBy?: readonly string[] | undefined;
  /** Only the lines of free products, or none of them. */
  readonly freeProduct?: 'only' | 'exclude' | undefined;
  /**
   * Only the lines of tobacco, games and monopoly: a TGM category in the path of the line or a product type of the three (only `true` is accepted).
   * A request may mix line and win queries: the filter narrows the line queries, the win queries (TGM by nature) are unaffected. Sale and document queries are refused.
   */
  readonly tgm?: true | undefined;
  /**
   * Set only by the server for a read that depends on another (never by the validation of a request: the key is `unknown` for a client): the products the lines are
   * narrowed to, each an id (hex) or `code:<code>` for a product with no id, exactly as the dimension `product` names them. See {@link isProductFilterValue}.
   */
  readonly products?: readonly string[] | undefined;
}

/** The validated body of `POST /internal/v1/query`. */
export interface QueryRequest {
  /** First accounting day; absent when a relative `period` is asked for. */
  readonly from?: string | undefined;
  /** Last accounting day; absent when a relative `period` is asked for. */
  readonly to?: string | undefined;
  /** A relative period, resolved by the server for each place with its time zone and its start of the day; absent when `from` and `to` are given. */
  readonly period?: PeriodName | undefined;
  /**
   * Side A of a comparison only: the period is the one right before side B (`previous`) or the same one a year earlier (`previousYear`), resolved by the server for each place from the
   * days B reads there. It replaces `from`, `to` and `period`, which are all absent then.
   */
  readonly reference?: ReferenceName | undefined;
  readonly fromTime?: string | undefined;
  readonly toTime?: string | undefined;
  /** Places asked for (a subset of the scope of the token), when given. */
  readonly places?: readonly string[] | undefined;
  /** The filters, absent when none was given. */
  readonly filters?: RequestFilters | undefined;
  readonly queries: readonly CompiledQuery[];
}

/** Accepted ids of the queries of a request. */
export const QUERY_ID = /^[A-Za-z0-9_-]{1,40}$/;
const REQUEST_KEYS = ['from', 'to', 'period', 'fromTime', 'toTime', 'places', 'filters', 'queries'];
const REFERENCE_REQUEST_KEYS = [...REQUEST_KEYS, 'reference'];
const FILTER_KEYS = ['categories', 'operators', 'customers', 'sentBy', 'freeProduct', 'tgm'];
const QUERY_KEYS = ['id', 'measures', 'dimensions', 'limit', 'sort'];
const SORT_KEYS = ['measure', 'direction'];
/** Dimensions that read the category path of the line as a list: they cannot share a query with the one that expands it. */
/** The dimensions that cut the period into days, weeks or months: a query has at most one of them. */
const PERIOD_DIMENSIONS: readonly DimensionName[] = ['day', 'week', 'month'];
const CATEGORY_PATH_DIMENSIONS: readonly DimensionName[] = ['rootCategory', 'productKind', 'tgmKind'];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reports the keys of an object that are not allowed. */
function unknownKeys(object: Record<string, unknown>, allowed: readonly string[], path: string, issues: ErrorDetail[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ field: path === '' ? key.slice(0, 64) : `${path}.${key.slice(0, 64)}`, issue: 'unknown' });
    }
  }
}

/** Reads a list of names from a closed catalog: no unknown name, no duplicate, size within bounds. */
function readNames<T extends string>(value: unknown, catalog: readonly T[], min: number, max: number, path: string, issues: ErrorDetail[]): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    issues.push({ field: path, issue: !Array.isArray(value) ? 'type' : 'size' });
    return [];
  }
  const names: T[] = [];
  value.forEach((entry: unknown, position) => {
    if (typeof entry !== 'string' || !(catalog as readonly string[]).includes(entry)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'unknown' });
    } else if (names.includes(entry as T)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'duplicate' });
    } else {
      names.push(entry as T);
    }
  });
  return names;
}

/** Reads a list of ids (hex, no duplicate) of a filter. */
function readIds(value: unknown, max: number, path: string, issues: ErrorDetail[]): string[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) {
    issues.push({ field: path, issue: Array.isArray(value) ? 'size' : 'type' });
    return undefined;
  }
  const ids: string[] = [];
  value.forEach((id: unknown, position) => {
    if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'format' });
    } else if (ids.includes(id)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'duplicate' });
    } else {
      ids.push(id);
    }
  });
  return ids;
}

/** Validates the filters of the request by allowlist (the rules between the filters and the queries are checked once the queries are read). */
function readFilters(value: unknown, customerData: CustomerData, issues: ErrorDetail[]): RequestFilters | undefined {
  if (!isObject(value)) {
    issues.push({ field: 'filters', issue: 'type' });
    return undefined;
  }
  unknownKeys(value, FILTER_KEYS, 'filters', issues);
  const categories = value['categories'] === undefined ? undefined : readIds(value['categories'], MAX_FILTER_CATEGORIES, 'filters.categories', issues);
  const operators = value['operators'] === undefined ? undefined : readIds(value['operators'], MAX_FILTER_USERS, 'filters.operators', issues);
  // The filter reads the customer copied in the sale: a token that never reads data of the customers (`aggregate`) cannot use it, whatever it contains.
  if (customerData !== 'full' && Object.hasOwn(value, 'customers')) {
    issues.push({ field: 'filters.customers', issue: 'forbidden' });
  }
  const customers = value['customers'] === undefined || customerData !== 'full' ? undefined : readIds(value['customers'], MAX_FILTER_CUSTOMERS, 'filters.customers', issues);
  const sentBy = value['sentBy'] === undefined ? undefined : readIds(value['sentBy'], MAX_FILTER_USERS, 'filters.sentBy', issues);
  const freeProduct = value['freeProduct'];
  if (freeProduct !== undefined && freeProduct !== 'only' && freeProduct !== 'exclude') {
    issues.push({ field: 'filters.freeProduct', issue: 'unknown' });
  }
  const tgm = value['tgm'];
  if (tgm !== undefined && tgm !== true) {
    issues.push({ field: 'filters.tgm', issue: 'unknown' });
  }
  return { categories, operators, ...(customers === undefined ? {} : { customers }), sentBy, freeProduct: freeProduct === 'only' || freeProduct === 'exclude' ? freeProduct : undefined, ...(tgm === true ? { tgm } : {}) };
}

/** Validates the rules between the filters and the queries: the filters of the lines need line measures, the operators do not exist on the documents. */
function checkFilters(filters: RequestFilters, queries: readonly CompiledQuery[], issues: ErrorDetail[]): void {
  const levels = new Set(queries.flatMap((query) => query.measures.map((measure) => measureOf(measure).level)));
  for (const name of ['categories', 'sentBy', 'freeProduct'] as const) {
    if (filters[name] !== undefined && [...levels].some((level) => level !== 'line')) {
      issues.push({ field: `filters.${name}`, issue: 'needsLineMeasures' });
    }
  }
  // The winnings are TGM by nature: `tgm` applies to the line queries and leaves the win queries as they are; the sales and the documents have no lines to narrow.
  if (filters.tgm !== undefined && [...levels].some((level) => level !== 'line' && level !== 'win')) {
    issues.push({ field: 'filters.tgm', issue: 'needsLineMeasures' });
  }
  if (filters.operators !== undefined && levels.has('document')) {
    issues.push({ field: 'filters.operators', issue: 'notForDocuments' });
  }
  if (filters.operators !== undefined && levels.has('win')) {
    issues.push({ field: 'filters.operators', issue: 'notForWins' });
  }
  // the customer is copied in the sale: a document, a winning or a log has none
  for (const [level, issue] of [['document', 'notForDocuments'], ['win', 'notForWins'], ['log', 'notForLogs']] as const) {
    if (filters.customers !== undefined && levels.has(level)) {
      issues.push({ field: 'filters.customers', issue });
    }
  }
}

/** Validates the rules between the measures and the dimensions of one query. */
function checkCombination(measures: readonly MeasureName[], dimensions: readonly DimensionName[], path: string, issues: ErrorDetail[]): void {
  if (dimensions.filter((dimension) => PERIOD_DIMENSIONS.includes(dimension)).length > 1) {
    issues.push({ field: `${path}.dimensions`, issue: 'conflict' });
  }
  const levels = new Set(measures.map((measure) => measureOf(measure).level));
  if (levels.size > 1) {
    issues.push({ field: `${path}.measures`, issue: 'mixedLevels' });
    return;
  }
  if (levels.has('document')) {
    // the documents have a place, a company and a date, nothing else of a sale
    if (dimensions.some((dimension) => dimensionOf(dimension).document !== true)) {
      issues.push({ field: `${path}.dimensions`, issue: 'notForDocuments' });
    }
    // the dimensions of the invoices (type, payment method) mean nothing for the other documents
    if (dimensions.some((dimension) => dimensionOf(dimension).documentType !== undefined && measures.some((measure) => measureOf(measure).documentType !== dimensionOf(dimension).documentType))) {
      issues.push({ field: `${path}.dimensions`, issue: 'wrongDocumentType' });
    }
    // an invoice becomes one row per payment entry (by the dimension or by the measures): a measure that counts documents would count it once per entry.
    // When only the measures expand it, the measures that count each document once (`oncePerDocument`) stay exact; across the dimension they do not.
    const expandedByDimension = dimensions.some((dimension) => dimensionOf(dimension).level === 'document' && dimensionOf(dimension).expansion !== undefined);
    const expandedByMeasures = measures.some((measure) => measureOf(measure).perEntry === true);
    if ((expandedByDimension || expandedByMeasures) && measures.some((measure) => measureOf(measure).expansionSafe !== true && !(!expandedByDimension && measureOf(measure).oncePerDocument === true))) {
      issues.push({ field: `${path}.measures`, issue: 'notSummableByDimension' });
    }
    return;
  }
  if (levels.has('win')) {
    // the winnings have a place, a company and a date, and the game: nothing else of a sale
    if (dimensions.some((dimension) => dimensionOf(dimension).win !== true)) {
      issues.push({ field: `${path}.dimensions`, issue: 'notForWins' });
    }
    return;
  }
  if (levels.has('log')) {
    // the logs of the rooms have a place, a company, a date and the user who did the operation: nothing else of a sale
    if (dimensions.some((dimension) => dimensionOf(dimension).log !== true)) {
      issues.push({ field: `${path}.dimensions`, issue: 'notForLogs' });
    }
    return;
  }
  if (dimensions.some((dimension) => dimensionOf(dimension).level === 'document')) {
    issues.push({ field: `${path}.dimensions`, issue: 'documentDimensionNeedsDocumentMeasures' });
  }
  if (dimensions.includes('winProduct')) {
    issues.push({ field: `${path}.dimensions`, issue: 'winDimensionNeedsWinMeasures' });
  }
  const lineMeasures = levels.has('line');
  if (!lineMeasures && dimensions.some((dimension) => dimensionOf(dimension).level === 'line')) {
    issues.push({ field: `${path}.dimensions`, issue: 'lineDimensionNeedsLineMeasures' });
  }
  const expanding = dimensions.filter((dimension) => dimensionOf(dimension).expansion !== undefined && dimensionOf(dimension).level === 'sale');
  if (expanding.length > 1) {
    issues.push({ field: `${path}.dimensions`, issue: 'incompatible' });
  }
  if (expanding.length > 0 && (lineMeasures || measures.some((measure) => measureOf(measure).expansionSafe !== true))) {
    issues.push({ field: `${path}.measures`, issue: 'notSummableByDimension' });
  }
  for (const measure of measures) {
    const required = measureOf(measure).requires;
    if (required !== undefined && !dimensions.includes(required as DimensionName)) {
      issues.push({ field: `${path}.dimensions`, issue: `${measure}Requires:${required}` });
    }
  }
  if (dimensions.includes('category') && dimensions.some((dimension) => CATEGORY_PATH_DIMENSIONS.includes(dimension))) {
    issues.push({ field: `${path}.dimensions`, issue: 'incompatible' });
  }
}

/** Validates one query of the request. */
function readQuery(value: unknown, position: number, ids: Set<string>, customerData: CustomerData, issues: ErrorDetail[]): CompiledQuery | null {
  const path = `queries.${String(position)}`;
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return null;
  }
  const before = issues.length;
  unknownKeys(value, QUERY_KEYS, path, issues);
  const id = value['id'];
  if (typeof id !== 'string' || !QUERY_ID.test(id)) {
    issues.push({ field: `${path}.id`, issue: 'format' });
  } else if (ids.has(id)) {
    issues.push({ field: `${path}.id`, issue: 'duplicate' });
  } else {
    ids.add(id);
  }
  const measures = readNames(value['measures'], MEASURE_NAMES, 1, MAX_MEASURES, `${path}.measures`, issues);
  const dimensions = readNames(value['dimensions'] ?? [], DIMENSION_NAMES, 0, MAX_DIMENSIONS, `${path}.dimensions`, issues);
  // The dimension `customer` names the customer of every sale: a token that never reads data of the customers (`aggregate`) cannot group by it.
  if (customerData !== 'full' && dimensions.includes('customer')) {
    issues.push({ field: `${path}.dimensions.${String((value['dimensions'] as unknown[]).indexOf('customer'))}`, issue: 'forbidden' });
  }
  const limit = value['limit'] ?? MAX_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    issues.push({ field: `${path}.limit`, issue: 'range' });
  }
  let sort: CompiledQuery['sort'];
  const rawSort = value['sort'];
  if (rawSort !== undefined) {
    if (!isObject(rawSort)) {
      issues.push({ field: `${path}.sort`, issue: 'type' });
    } else {
      unknownKeys(rawSort, SORT_KEYS, `${path}.sort`, issues);
      const { measure, direction } = rawSort;
      if (typeof measure !== 'string' || !measures.includes(measure as MeasureName)) {
        issues.push({ field: `${path}.sort.measure`, issue: 'notInMeasures' });
      }
      if (direction !== 'asc' && direction !== 'desc') {
        issues.push({ field: `${path}.sort.direction`, issue: 'unknown' });
      }
      sort = { measure: measure as MeasureName, direction: direction as 'asc' | 'desc' };
    }
  }
  if (measures.length > 0) {
    checkCombination(measures, dimensions, path, issues);
  }
  return issues.length > before ? null : { id: id as string, measures, dimensions, limit: limit as number, sort };
}

/**
 * Validates the body of a statistics query by allowlist: unknown properties, bad formats, bad names, periods that are too long and
 * measure/dimension combinations that do not make sense are all refused, with one entry per field.
 *
 * The period is either `from` and `to` or a relative `period` (`today`, `yesterday`, `thisWeek`, `lastWeek`, `thisMonth`, `previousMonth`, `thisYear`), never both (`period` `conflict`).
 *
 * Side A of a comparison may carry `reference` (`previous` or `previousYear`, see {@link QueryRequest.reference}) instead of the period (`options.reference`): with `from`, `to` or `period` too
 * it is `reference` `conflict`, an unknown value is `reference` `unknown`. Everywhere else `reference` is an unknown property.
 *
 * @param body The parsed JSON body.
 * @param options `reference`: whether the request may have a `reference` (side A of a comparison); `customerData`: what the token may read about the customers, `aggregate` (the default, closed in doubt) refuses the dimension `customer` and the filter `customers` with `forbidden`.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details` (`field`, `issue`) for every problem.
 */
export function parseQueryRequest(body: Readonly<Record<string, unknown>>, options: { readonly reference?: boolean; readonly customerData?: CustomerData } = {}): QueryRequest {
  const customerData = options.customerData ?? 'aggregate';
  const issues: ErrorDetail[] = [];
  unknownKeys(body, options.reference === true ? REFERENCE_REQUEST_KEYS : REQUEST_KEYS, '', issues);

  const { from, to, period, reference } = body;
  const hasDays = from !== undefined || to !== undefined;
  // a reference replaces the days: nothing of the period is read or checked then
  const byReference = options.reference === true && reference !== undefined;
  let relative: PeriodName | undefined;
  let referenced: ReferenceName | undefined;
  if (byReference) {
    if (hasDays || period !== undefined) {
      issues.push({ field: 'reference', issue: 'conflict' });
    } else if (typeof reference !== 'string' || !(REFERENCES as readonly string[]).includes(reference)) {
      issues.push({ field: 'reference', issue: 'unknown' });
    } else {
      referenced = reference as ReferenceName;
    }
  } else if (period !== undefined) {
    if (hasDays) {
      issues.push({ field: 'period', issue: 'conflict' });
    } else if (typeof period !== 'string' || !(PERIODS as readonly string[]).includes(period)) {
      issues.push({ field: 'period', issue: 'unknown' });
    } else {
      relative = period as PeriodName;
    }
  }
  const validFrom = isCalendarDay(from);
  const validTo = isCalendarDay(to);
  if (!byReference && (period === undefined || hasDays)) {
    if (!validFrom) {
      issues.push({ field: 'from', issue: 'format' });
    }
    if (!validTo) {
      issues.push({ field: 'to', issue: 'format' });
    }
  }
  const explicit = !byReference && validFrom && validTo;
  const days = relative === undefined ? (explicit ? countDays(from, to) : 0) : PERIOD_MAX_DAYS[relative];
  if (explicit && days < 1) {
    issues.push({ field: 'to', issue: 'beforeFrom' });
  }
  if (days > MAX_PERIOD_DAYS) {
    issues.push({ field: 'to', issue: 'periodTooLong' });
  }
  for (const key of ['fromTime', 'toTime'] as const) {
    if (body[key] !== undefined && parseClock(body[key]) === null) {
      issues.push({ field: key, issue: 'format' });
    }
  }

  let places: string[] | undefined;
  const rawPlaces = body['places'];
  if (rawPlaces !== undefined) {
    if (!Array.isArray(rawPlaces) || rawPlaces.length < 1 || rawPlaces.length > MAX_PLACES) {
      issues.push({ field: 'places', issue: Array.isArray(rawPlaces) ? 'size' : 'type' });
    } else {
      const list: string[] = [];
      rawPlaces.forEach((id: unknown, position) => {
        if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
          issues.push({ field: `places.${String(position)}`, issue: 'format' });
        } else if (list.includes(id)) {
          issues.push({ field: `places.${String(position)}`, issue: 'duplicate' });
        } else {
          list.push(id);
        }
      });
      places = list;
    }
  }

  const queries: CompiledQuery[] = [];
  const rawQueries = body['queries'];
  if (!Array.isArray(rawQueries) || rawQueries.length < 1 || rawQueries.length > MAX_QUERIES) {
    issues.push({ field: 'queries', issue: Array.isArray(rawQueries) ? 'size' : 'type' });
  } else {
    const ids = new Set<string>();
    rawQueries.forEach((raw: unknown, position) => {
      const query = readQuery(raw, position, ids, customerData, issues);
      if (query !== null) {
        queries.push(query);
      }
    });
  }

  const filters = body['filters'] === undefined ? undefined : readFilters(body['filters'], customerData, issues);
  if (filters !== undefined) {
    checkFilters(filters, queries, issues);
  }

  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  const given = filters !== undefined && Object.values(filters).some((value) => value !== undefined);
  const explicitDays = relative === undefined && referenced === undefined;
  return { from: explicitDays ? (from as string) : undefined, to: explicitDays ? (to as string) : undefined, period: relative, ...(referenced === undefined ? {} : { reference: referenced }), fromTime: body['fromTime'] as string | undefined, toTime: body['toTime'] as string | undefined, places, filters: given ? filters : undefined, queries };
}
