import { OBJECT_ID_PATTERN } from '../db/names.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { PERIODS, countDays, isCalendarDay } from '../semantic/accounting-day.ts';
import type { PeriodName } from '../semantic/accounting-day.ts';
import { MAX_PERIOD_DAYS } from '../semantic/query.schema.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import { DEFAULT_BIRTHDAY_DAYS, MAX_BIRTHDAY_DAYS } from './birthdays.ts';
import { MAX_CURSOR_CHARS, SORT_FIELDS, decodeCursor } from './cursor.ts';
import type { SortField } from './cursor.ts';
import type { DirectoryFilters, DirectoryQuery } from './directory.ts';
import { STATUSES } from './profile.ts';
import type { Status } from './profile.ts';
import { RFM_SEGMENTS } from './rfm.ts';
import type { RfmSegment } from './rfm.ts';
import { parseSegment, parseTagFilter, parseTagging } from './tagging.ts';
import type { TaggingRequest } from './tagging.ts';
import { searchTerm } from './text.ts';

/** Default and largest page of the directory. */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/** The formats a CRM file may have. */
export const CRM_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
/** A format of a CRM file. */
export type CrmFormat = (typeof CRM_FORMATS)[number];

/** Largest number a filter on counts, days or amounts accepts. */
const MAX_FILTER_NUMBER = 1_000_000_000_000;

/** The period and the places of a request. */
export interface Scope {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly period?: PeriodName | undefined;
  readonly places?: readonly string[] | undefined;
}

/** The validated body of `/crm/customers` (and its stream). */
export interface CustomersRequest extends Scope, TaggingRequest {
  readonly query: DirectoryQuery;
}

/** The validated body of `/crm/customer` (and its stream). */
export interface CustomerRequest extends Scope {
  readonly customerId: string;
  /** The definitions of the tags to show on the card. */
  readonly tagging?: TaggingRequest['tagging'];
}

/** The validated body of `/crm/overview` (and its stream). */
export interface OverviewRequest extends Scope {
  /** Days ahead of the count of the birthdays. */
  readonly birthdayDays: number;
}

/** The validated body of `/crm/birthdays`. */
export interface BirthdaysRequest {
  readonly places?: readonly string[] | undefined;
  readonly days: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Collects the keys of an object that are not allowed. */
function unknownKeys(object: Record<string, unknown>, allowed: readonly string[], path: string, issues: ErrorDetail[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ field: path === '' ? key.slice(0, 64) : `${path}.${key.slice(0, 64)}`, issue: 'unknown' });
    }
  }
}

/** Reads the period and the places (the same rules as the statistics query: days or a relative period, never both, at most 366 days). */
function readScope(body: Readonly<Record<string, unknown>>, issues: ErrorDetail[]): Scope {
  const { from, to, period } = body;
  const hasDays = from !== undefined || to !== undefined;
  let relative: PeriodName | undefined;
  if (period !== undefined) {
    if (hasDays) {
      issues.push({ field: 'period', issue: 'conflict' });
    } else if (typeof period !== 'string' || !(PERIODS as readonly string[]).includes(period)) {
      issues.push({ field: 'period', issue: 'unknown' });
    } else {
      relative = period as PeriodName;
    }
  }
  if (period === undefined || hasDays) {
    if (!isCalendarDay(from)) {
      issues.push({ field: 'from', issue: 'format' });
    }
    if (!isCalendarDay(to)) {
      issues.push({ field: 'to', issue: 'format' });
    }
  }
  if (isCalendarDay(from) && isCalendarDay(to)) {
    const days = countDays(from, to);
    if (days < 1) {
      issues.push({ field: 'to', issue: 'beforeFrom' });
    } else if (days > MAX_PERIOD_DAYS) {
      issues.push({ field: 'to', issue: 'periodTooLong' });
    }
  }
  return { from: relative === undefined ? (from as string) : undefined, to: relative === undefined ? (to as string) : undefined, period: relative, places: readPlaces(body['places'], issues) };
}

/** Reads a list of place ids: 1 to 1000 distinct 24-hex ids. */
function readPlaces(raw: unknown, issues: ErrorDetail[]): string[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PLACES) {
    issues.push({ field: 'places', issue: Array.isArray(raw) ? 'size' : 'type' });
    return undefined;
  }
  const list: string[] = [];
  raw.forEach((id: unknown, position) => {
    if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
      issues.push({ field: `places.${String(position)}`, issue: 'format' });
    } else if (list.includes(id)) {
      issues.push({ field: `places.${String(position)}`, issue: 'duplicate' });
    } else {
      list.push(id);
    }
  });
  return list;
}

/** Reads an integer in a range. */
function readInteger(value: unknown, min: number, max: number, field: string, issues: ErrorDetail[]): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    issues.push({ field, issue: 'range' });
    return undefined;
  }
  return value;
}

/** Reads a finite non-negative number. */
function readAmount(value: unknown, field: string, issues: ErrorDetail[]): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_FILTER_NUMBER) {
    issues.push({ field, issue: 'range' });
    return undefined;
  }
  return value;
}

/**
 * The filters of the directory. `segment` is either the name of an RFM segment (a text) or a saved segment resolved by the backend (an object); `tags` is the tags filter. The last two are read by
 * {@link parseTagFilter} and {@link parseSegment}.
 */
const FILTER_KEYS = ['status', 'segment', 'minVisits', 'maxVisits', 'minRevenue', 'maxRevenue', 'minDaysSinceLastVisit', 'maxDaysSinceLastVisit', 'hasCard', 'tags'];

/** Reads the filters of the directory. A filter on the cards needs contact data. */
function readFilters(raw: unknown, contactData: boolean, issues: ErrorDetail[]): DirectoryFilters {
  if (!isObject(raw)) {
    issues.push({ field: 'filters', issue: 'type' });
    return {};
  }
  unknownKeys(raw, FILTER_KEYS, 'filters', issues);
  const choice = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const value = raw[name];
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
      issues.push({ field: `filters.${name}`, issue: 'unknown' });
      return undefined;
    }
    return value as T;
  };
  const integer = (name: string): number | undefined => (raw[name] === undefined ? undefined : readInteger(raw[name], 0, MAX_FILTER_NUMBER, `filters.${name}`, issues));
  const amount = (name: string): number | undefined => (raw[name] === undefined ? undefined : readAmount(raw[name], `filters.${name}`, issues));
  let hasCard: boolean | undefined;
  if (raw['hasCard'] !== undefined) {
    if (typeof raw['hasCard'] !== 'boolean') {
      issues.push({ field: 'filters.hasCard', issue: 'type' });
    } else if (!contactData) {
      issues.push({ field: 'filters.hasCard', issue: 'forbidden' });
    } else {
      hasCard = raw['hasCard'];
    }
  }
  const filters: DirectoryFilters = {
    status: choice<Status>('status', STATUSES),
    segment: isObject(raw['segment']) ? undefined : choice<RfmSegment>('segment', RFM_SEGMENTS),
    minVisits: integer('minVisits'),
    maxVisits: integer('maxVisits'),
    minRevenue: amount('minRevenue'),
    maxRevenue: amount('maxRevenue'),
    minDaysSinceLastVisit: integer('minDaysSinceLastVisit'),
    maxDaysSinceLastVisit: integer('maxDaysSinceLastVisit'),
    hasCard,
  };
  for (const [min, max] of [['minVisits', 'maxVisits'], ['minRevenue', 'maxRevenue'], ['minDaysSinceLastVisit', 'maxDaysSinceLastVisit']] as const) {
    if (filters[min] !== undefined && filters[max] !== undefined && (filters[min] as number) > (filters[max] as number)) {
      issues.push({ field: `filters.${max}`, issue: 'beforeMin' });
    }
  }
  return filters;
}

/** The default order of a sort field: names and the days since the last visit ascending, the rest descending. */
function defaultDirection(sort: SortField): 'asc' | 'desc' {
  return sort === 'name' || sort === 'daysSinceLastVisit' ? 'asc' : 'desc';
}

const CUSTOMERS_KEYS = ['from', 'to', 'period', 'places', 'search', 'filters', 'sort', 'direction', 'limit', 'cursor', 'tagging'];

/**
 * Validates the body of the directory by allowlist. The search term is never repeated in an error: an invalid one is reported as `search` `format` only; the cursor must be one this service
 * wrote for the same sort field (typed, at most 200 characters).
 *
 * @param body The parsed JSON body.
 * @param contactData Whether the token allows contact data (a filter on the cards needs it).
 * @param paged Whether the request is a page (`limit` and `cursor` allowed) or an export (neither).
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseCustomers(body: Readonly<Record<string, unknown>>, contactData: boolean, paged: boolean): CustomersRequest {
  const issues: ErrorDetail[] = [];
  unknownKeys(body, paged ? CUSTOMERS_KEYS : CUSTOMERS_KEYS.filter((key) => key !== 'limit' && key !== 'cursor'), '', issues);
  const scope = readScope(body, issues);
  let search: string | undefined;
  if (body['search'] !== undefined) {
    const term = typeof body['search'] === 'string' ? searchTerm(body['search']) : null;
    if (term === null) {
      issues.push({ field: 'search', issue: 'format' });
    } else {
      search = term;
    }
  }
  const filters = body['filters'] === undefined ? {} : readFilters(body['filters'], contactData, issues);
  const rawFilters = body['filters'];
  const tagFilter = isObject(rawFilters) && rawFilters['tags'] !== undefined ? parseTagFilter(rawFilters['tags'], 'filters.tags', issues) : undefined;
  const segment = isObject(rawFilters) && isObject(rawFilters['segment']) ? parseSegment(rawFilters['segment'], 'filters.segment', issues) : undefined;
  const tagging = body['tagging'] === undefined ? undefined : parseTagging(body['tagging'], 'tagging', issues);
  const sortRaw = body['sort'] ?? 'name';
  const sort = (SORT_FIELDS as readonly unknown[]).includes(sortRaw) ? (sortRaw as SortField) : undefined;
  if (sort === undefined) {
    issues.push({ field: 'sort', issue: 'unknown' });
  }
  const directionRaw = body['direction'];
  if (directionRaw !== undefined && directionRaw !== 'asc' && directionRaw !== 'desc') {
    issues.push({ field: 'direction', issue: 'unknown' });
  }
  const limit = !paged || body['limit'] === undefined ? DEFAULT_LIMIT : readInteger(body['limit'], 1, MAX_LIMIT, 'limit', issues);
  let cursor: string | undefined;
  if (paged && body['cursor'] !== undefined) {
    if (typeof body['cursor'] !== 'string' || body['cursor'].length > MAX_CURSOR_CHARS || (sort !== undefined && decodeCursor(sort, body['cursor']) === null)) {
      issues.push({ field: 'cursor', issue: 'format' });
    } else {
      cursor = body['cursor'];
    }
  }
  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  const field = sort as SortField;
  return { ...scope, tagging, tagFilter, segment, query: { search, filters, sort: field, direction: (directionRaw as 'asc' | 'desc' | undefined) ?? defaultDirection(field), limit: limit as number, cursor } };
}

/**
 * Validates the body of the card of a customer: the period, the places and the customer id (24 lowercase hex characters).
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseCustomer(body: Readonly<Record<string, unknown>>): CustomerRequest {
  const issues: ErrorDetail[] = [];
  unknownKeys(body, ['from', 'to', 'period', 'places', 'customerId', 'tagging'], '', issues);
  const scope = readScope(body, issues);
  const tagging = body['tagging'] === undefined ? undefined : parseTagging(body['tagging'], 'tagging', issues);
  const { customerId } = body;
  if (typeof customerId !== 'string' || !OBJECT_ID_PATTERN.test(customerId)) {
    issues.push({ field: 'customerId', issue: 'format' });
  }
  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { ...scope, customerId: customerId as string, ...(tagging === undefined ? {} : { tagging }) };
}

/** Reads `days` of a birthday request (1 to 31). */
function readDays(raw: unknown, issues: ErrorDetail[]): number {
  return raw === undefined ? DEFAULT_BIRTHDAY_DAYS : (readInteger(raw, 1, MAX_BIRTHDAY_DAYS, 'days', issues) ?? DEFAULT_BIRTHDAY_DAYS);
}

/**
 * Validates the body of the overview: the period, the places and, optionally, the days of the count of the birthdays (`days`, 1 to 31, 7 when absent).
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseOverview(body: Readonly<Record<string, unknown>>): OverviewRequest {
  const issues: ErrorDetail[] = [];
  unknownKeys(body, ['from', 'to', 'period', 'places', 'days'], '', issues);
  const scope = readScope(body, issues);
  const birthdayDays = readDays(body['days'], issues);
  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { ...scope, birthdayDays };
}

/**
 * Validates the body of the list of birthdays: the places and the days ahead (`days`, 1 to 31, 7 when absent).
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseBirthdays(body: Readonly<Record<string, unknown>>): BirthdaysRequest {
  const issues: ErrorDetail[] = [];
  unknownKeys(body, ['places', 'days'], '', issues);
  const places = readPlaces(body['places'], issues);
  const days = readDays(body['days'], issues);
  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { places, days };
}

/**
 * Reads the `format` of an export and returns the body without it (the rest is validated by the parser of the list the file is made of).
 *
 * @param body The parsed JSON body.
 * @returns The format and the rest of the body.
 * @throws {HttpError} `422 VALIDATION_ERROR` when the format is missing or unknown.
 */
export function splitFormat(body: Readonly<Record<string, unknown>>): { readonly format: CrmFormat; readonly rest: Record<string, unknown> } {
  const { format, ...rest } = body;
  if (typeof format !== 'string' || !(CRM_FORMATS as readonly string[]).includes(format)) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: 'format', issue: format === undefined ? 'required' : 'unknown' }]);
  }
  return { format: format as CrmFormat, rest };
}
