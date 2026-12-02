import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { bodyIssues } from '../stats/stats.schemas.ts';
import type { StatsExportBody, StatsQueryBody } from '../stats/stats.schemas.ts';

/** Body limit of a request to the CRM: the same as a statistics query. */
export { STATS_BODY_LIMIT as CRM_BODY_LIMIT } from '../stats/stats.schemas.ts';

/** The formats the exports of the CRM are made in (CSV, XLSX and PDF): the cells are neutralized against formulas by the service, which also says how many data rows a file has. */
export const CRM_EXPORT_FORMATS: readonly string[] = Object.freeze(['csv', 'xlsx', 'pdf']);

/** The id of a customer: 24 lowercase hexadecimal characters. */
const CUSTOMER_ID = /^[0-9a-f]{24}$/;

/** The members of a body that only the backend writes (the definitions of the tags it sends, what the service answers, the places of the rules): a client that sends one is refused, never overwritten silently. */
const BACKEND_ONLY_KEYS: readonly string[] = ['tagging', 'earned', 'ruleScopes', 'stale'];

/** The members of the `filters.tags` filter. */
const TAG_FILTER_KEYS: readonly string[] = ['match', 'ids'];

/** Most tags a `filters.tags` names. */
const MAX_TAG_FILTER_IDS = 20;

/** The problems of the `filters.tags` of a query: `match` is `all` or `any`, `ids` are 1 to 20 distinct ids of 24 lowercase hexadecimal characters. */
function tagFilterIssues(tags: unknown, prefix: string): ErrorDetail[] {
  if (!isRecord(tags)) {
    return [{ field: `${prefix}filters.tags`, issue: 'type' }];
  }
  const issues: ErrorDetail[] = Object.keys(tags)
    .filter((key) => !TAG_FILTER_KEYS.includes(key))
    .map((key) => ({ field: `${prefix}filters.tags.${key.slice(0, 40)}`, issue: 'unknown' }));
  const match = Object.hasOwn(tags, 'match') ? tags['match'] : undefined;
  if (match === undefined) {
    issues.push({ field: `${prefix}filters.tags.match`, issue: 'required' });
  } else if (match !== 'all' && match !== 'any') {
    issues.push({ field: `${prefix}filters.tags.match`, issue: 'enum' });
  }
  const ids = Object.hasOwn(tags, 'ids') ? tags['ids'] : undefined;
  if (ids === undefined) {
    issues.push({ field: `${prefix}filters.tags.ids`, issue: 'required' });
  } else if (!Array.isArray(ids)) {
    issues.push({ field: `${prefix}filters.tags.ids`, issue: 'type' });
  } else if (ids.length < 1 || ids.length > MAX_TAG_FILTER_IDS) {
    issues.push({ field: `${prefix}filters.tags.ids`, issue: ids.length < 1 ? 'required' : 'tooMany' });
  } else {
    (ids as unknown[]).forEach((id, index) => {
      if (typeof id !== 'string' || !CUSTOMER_ID.test(id)) {
        issues.push({ field: `${prefix}filters.tags.ids.${String(index)}`, issue: 'format' });
      } else if ((ids as unknown[]).indexOf(id) !== index) {
        issues.push({ field: `${prefix}filters.tags.ids.${String(index)}`, issue: 'incorrect' });
      }
    });
  }
  return issues;
}

/**
 * The problems of the members a CRM body has about tags and segments: no member only the backend writes, `filters.tags` well formed, `filters.segmentId` an id, and no `filters.segment` that is an object (a saved segment is chosen by its id: the backend resolves the filter, the client never sends one;
 * the text `segment` of the RFM filter is left to the statistics service).
 *
 * @param body The body, or the query of an export.
 * @param prefix What goes before the name of a field (`''`, `'query.'`).
 */
export function taggingIssues(body: Record<string, unknown>, prefix: string): ErrorDetail[] {
  const issues: ErrorDetail[] = BACKEND_ONLY_KEYS.filter((key) => Object.hasOwn(body, key)).map((key) => ({ field: `${prefix}${key}`, issue: 'unknown' }));
  const filters = Object.hasOwn(body, 'filters') ? body['filters'] : undefined;
  if (!isRecord(filters)) {
    return issues;
  }
  if (Object.hasOwn(filters, 'tags')) {
    issues.push(...tagFilterIssues(filters['tags'], prefix));
  }
  if (Object.hasOwn(filters, 'segmentId') && (typeof filters['segmentId'] !== 'string' || !CUSTOMER_ID.test(filters['segmentId']))) {
    issues.push({ field: `${prefix}filters.segmentId`, issue: typeof filters['segmentId'] === 'string' ? 'format' : 'type' });
  }
  if (Object.hasOwn(filters, 'segment') && typeof filters['segment'] !== 'string') {
    issues.push({ field: `${prefix}filters.segment`, issue: 'notAllowed' });
  }
  return issues;
}

/** The body of a request to the CRM, as far as the backend looks at it: a JSON object whose keys are untouched (the statistics service validates the whole request by allowlist, the search term and the cursor included). */
export type CrmQueryBody = StatsQueryBody;

/** The body of an export of the CRM: `{ format: 'csv' | 'xlsx' | 'pdf', query }`. */
export type CrmExportBody = StatsExportBody;

/** Whether a value is a JSON object (not an array, not `null`). */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The problems of the `customerId` of a body found under `prefix`: `required` when it is demanded and absent, `format` for anything but 24 lowercase hexadecimal characters. The value is never part of a problem. */
function customerIssues(body: Record<string, unknown>, prefix: string, required: boolean): ErrorDetail[] {
  const id = Object.hasOwn(body, 'customerId') ? body['customerId'] : undefined;
  if (id === undefined) {
    return required ? [{ field: `${prefix}customerId`, issue: 'required' }] : [];
  }
  return typeof id === 'string' && CUSTOMER_ID.test(id) ? [] : [{ field: `${prefix}customerId`, issue: 'format' }];
}

/**
 * Middleware that checks the minimum form of the body of a request to the CRM and stores it for the controller (`inputOf(res, 'body')`): a JSON object, the `places` (1 to 1000 distinct ids of 24 lowercase hexadecimal characters, when present) and the
 * `filters.customers` as the statistics check them and, for the card of a customer, a `customerId` that is 24 lowercase hexadecimal characters. Everything else (the search term, the cursor, the limit, the days, the segment) is left to the statistics service,
 * which validates it by allowlist. A problem names its field and never carries a value.
 *
 * @param customerRequired `true` for the card of a customer, which cannot be asked without the id.
 * @throws {AppError} `VALIDATION_ERROR` with `(body)` (`required`, `type`), `places`, `filters.customers` and `customerId`.
 */
export function validateCrmBody(customerRequired = false): RequestHandler {
  return (req, res, next) => {
    const body = req.body as unknown;
    if (body === undefined || !isRecord(body)) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: '(body)', issue: body === undefined ? 'required' : 'type' }] });
    }
    const issues = [...bodyIssues(body, 'single', ''), ...customerIssues(body, '', customerRequired), ...taggingIssues(body, '')];
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
    res.locals.input = { ...res.locals.input, body };
    next();
  };
}

/**
 * Middleware that checks the minimum form of the body of an export of the CRM and stores it: exactly `format` (`csv`, `xlsx` or `pdf`) and `query`, an object checked as {@link validateCrmBody} checks a body (under `query.`). There is no `report`: the layout of the files is fixed.
 *
 * @throws {AppError} `VALIDATION_ERROR` with `(body)` (`required`, `type`), a key other than `format` and `query` (`unknown`), `format` (`required`, `unknown`), `query` (`required`, `type`) and the problems of the query.
 */
export function validateCrmExportBody(): RequestHandler {
  return (req, res, next) => {
    const body = req.body as unknown;
    if (body === undefined || !isRecord(body)) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: '(body)', issue: body === undefined ? 'required' : 'type' }] });
    }
    const issues: ErrorDetail[] = Object.keys(body)
      .filter((key) => key !== 'format' && key !== 'query')
      .map((key) => ({ field: key, issue: 'unknown' }));
    if (body['format'] === undefined) {
      issues.push({ field: 'format', issue: 'required' });
    } else if (!CRM_EXPORT_FORMATS.includes(body['format'] as string)) {
      issues.push({ field: 'format', issue: 'unknown' });
    }
    const query = body['query'];
    if (query === undefined) {
      issues.push({ field: 'query', issue: 'required' });
    } else if (!isRecord(query)) {
      issues.push({ field: 'query', issue: 'type' });
    } else {
      issues.push(...bodyIssues(query, 'single', 'query.'), ...customerIssues(query, 'query.', false), ...taggingIssues(query, 'query.'));
    }
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
    res.locals.input = { ...res.locals.input, body };
    next();
  };
}
