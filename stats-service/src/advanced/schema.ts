import type { CustomerData } from '../auth/internal-token.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { EXPORT_FORMATS } from '../export/report.schema.ts';
import type { ExportFormat } from '../export/report.schema.ts';
import { parseQueryRequest } from '../semantic/query.schema.ts';
import type { QueryRequest, RequestFilters } from '../semantic/query.schema.ts';

/** The validated body of `POST /internal/v1/advanced-report`. */
export interface AdvancedRequest {
  /** The perimeter, the period and the filters, as the generic query validates them (its `queries` are the fixed ones of the report, never the client's). */
  readonly query: QueryRequest;
  /** The blocks of every place and day. */
  readonly days: boolean;
  /** The categories table of every place. */
  readonly categories: boolean;
  /** The products table of every place. */
  readonly products: boolean;
  /** The summary of the logs of the rooms of every place. */
  readonly logs: boolean;
}

/** The validated body of `POST /internal/v1/advanced-report/export`. */
export interface AdvancedExportRequest {
  readonly format: ExportFormat;
  readonly request: AdvancedRequest;
}

const REQUEST_KEYS = ['from', 'to', 'period', 'fromTime', 'toTime', 'places', 'filters', 'days', 'categories', 'products', 'logs'];
const FLAGS = ['days', 'categories', 'products', 'logs'] as const;
const FILTER_KEYS = ['operators', 'customers'];
/** The placeholder query the generic validation needs: it is replaced by the fixed queries of the report. */
const PLACEHOLDER = [{ id: 'report', measures: ['revenue'] }];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The problems of the body, by field, with a prefix on each path. */
function collect(body: Readonly<Record<string, unknown>>, customerData: CustomerData): { request: AdvancedRequest | null; issues: ErrorDetail[] } {
  const issues: ErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!REQUEST_KEYS.includes(key)) {
      issues.push({ field: key.slice(0, 64), issue: 'unknown' });
    }
  }
  const flags: Record<string, boolean> = {};
  for (const flag of FLAGS) {
    const value = body[flag] ?? false;
    if (typeof value !== 'boolean') {
      issues.push({ field: flag, issue: 'type' });
    }
    flags[flag] = value === true;
  }
  const filters = body['filters'];
  if (isObject(filters)) {
    for (const key of Object.keys(filters)) {
      if (!FILTER_KEYS.includes(key)) {
        issues.push({ field: `filters.${key.slice(0, 64)}`, issue: 'unknown' });
      }
    }
  }
  // the generic validation does the rest (period, places, ids of the filters); the unknown keys are reported above, so they are not passed on
  const known = Object.fromEntries(Object.entries(body).filter(([key]) => REQUEST_KEYS.includes(key) && !(FLAGS as readonly string[]).includes(key)));
  if (isObject(filters)) {
    known['filters'] = Object.fromEntries(Object.entries(filters).filter(([key]) => FILTER_KEYS.includes(key)));
  }
  let query: QueryRequest | null = null;
  try {
    query = parseQueryRequest({ ...known, queries: PLACEHOLDER }, { customerData });
  } catch (error) {
    // `parseQueryRequest` only refuses with an `HttpError` that carries details
    issues.push(...((error as HttpError).details as readonly ErrorDetail[]));
  }
  // logs have no customer: the filter cannot narrow them
  if (flags['logs'] === true && (query?.filters as RequestFilters | undefined)?.customers !== undefined) {
    issues.push({ field: 'filters.customers', issue: 'notForLogs' });
  }
  return { request: query === null ? null : { query, days: flags['days'] as boolean, categories: flags['categories'] as boolean, products: flags['products'] as boolean, logs: flags['logs'] as boolean }, issues };
}

/**
 * Validates the body of the advanced report by allowlist: the period, the places and the filters (`operators`, `customers`) as the generic query validates them,
 * and the four switches `days`, `categories`, `products` and `logs` (booleans, `false` when absent). Nothing else is accepted: the queries of the report are fixed.
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details` (`field`, `issue`) for every problem.
 */
export function parseAdvancedRequest(body: Readonly<Record<string, unknown>>, customerData: CustomerData = 'aggregate'): AdvancedRequest {
  const { request, issues } = collect(body, customerData);
  if (request === null || issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return request;
}

/**
 * Validates the body of the export of the advanced report: `format`, `query` (exactly the body of the report) and an optional `report` that is accepted and ignored
 * (the layout of the file is fixed by the route). The fields of `query` get the prefix `query.` in the problems.
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details` (`field`, `issue`) for every problem.
 */
export function parseAdvancedExport(body: Readonly<Record<string, unknown>>, customerData: CustomerData = 'aggregate'): AdvancedExportRequest {
  const issues: ErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!['format', 'query', 'report'].includes(key)) {
      issues.push({ field: key.slice(0, 64), issue: 'unknown' });
    }
  }
  const { format } = body;
  if (typeof format !== 'string' || !(EXPORT_FORMATS as readonly string[]).includes(format)) {
    issues.push({ field: 'format', issue: 'unknown' });
  }
  let request: AdvancedRequest | null = null;
  if (!isObject(body['query'])) {
    issues.push({ field: 'query', issue: 'type' });
  } else {
    const found = collect(body['query'], customerData);
    request = found.request;
    issues.push(...found.issues.map((detail) => ({ field: `query.${detail.field}`, issue: detail.issue })));
  }
  if (request === null || issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { format: format as ExportFormat, request };
}
