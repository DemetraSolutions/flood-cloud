import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { object } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { pinSchema } from '../users/user-fields.schemas.ts';
import type { StatsExportFormat, StatsResource } from './stats-client.ts';
import { STATS_TOKEN_MAX_PLACES } from './stats-token.ts';

/** Body limit of a statistics query. */
export const STATS_BODY_LIMIT = '64kb';

/** The id of a place or of a customer: 24 lowercase hexadecimal characters. */
const ID_24_HEX = /^[0-9a-f]{24}$/;

/**
 * The body of `POST /v1/groups/{groupId}/stats/query`, as far as the backend looks at it: a JSON object with its keys untouched. The catalog of measures, dimensions and filters is the statistics service's: the backend does not repeat it,
 * and forwards the body as it is. The one member it reads is `places`, the places asked for, which it checks against the perimeter of the caller.
 */
export type StatsQueryBody = Readonly<Record<string, unknown>> & { readonly places?: readonly string[] };

/** Body of the middleware's `(body)` problems: `required` when there is no body, `type` when it is not an object. */
function objectBody(req: { body?: unknown }): object {
  const body = req.body as unknown;
  if (body === undefined) {
    throw new AppError('VALIDATION_ERROR', { details: [{ field: '(body)', issue: 'required' }] });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', { details: [{ field: '(body)', issue: 'type' }] });
  }
  return body;
}

/** Whether a value is a JSON object (not an array, not `null`). */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The member `name` of an object, `undefined` when it has no own member of that name (never a prototype's). */
const memberOf = (object: object, name: string): unknown => (Object.hasOwn(object, name) ? (object as Record<string, unknown>)[name] : undefined);

/** The problems of a list of ids found at `field`: `type` when it is not a list, `required` when empty, `tooMany` beyond `max`, and `format` (at `field.<position>`) for an entry that is not 24 lowercase hexadecimal characters or is repeated. */
function idListIssues(list: unknown, field: string, max: number): ErrorDetail[] {
  if (!Array.isArray(list)) {
    return [{ field, issue: 'type' }];
  }
  if (list.length === 0) {
    return [{ field, issue: 'required' }];
  }
  if (list.length > max) {
    return [{ field, issue: 'tooMany' }];
  }
  const issues: ErrorDetail[] = [];
  (list as unknown[]).forEach((id, position) => {
    if (typeof id !== 'string' || !ID_24_HEX.test(id) || list.indexOf(id) !== position) {
      issues.push({ field: `${field}.${String(position)}`, issue: 'format' });
    }
  });
  return issues;
}

/** The problems of the `places` of a query found under `prefix` (`places` for a query, `query.places` for an export): none when the member is absent. */
function placesIssues(query: object, prefix: string): ErrorDetail[] {
  const places = memberOf(query, 'places');
  return places === undefined ? [] : idListIssues(places, prefix, STATS_TOKEN_MAX_PLACES);
}

/** Most customers a query may filter by. */
export const STATS_MAX_CUSTOMERS = 50;

/**
 * The problems of `filters.customers` of a query, `<prefix>filters.customers`: none when `filters` or `customers` is absent (a `filters` that is not an object is left to the statistics service, which validates the whole filter by allowlist).
 * The ids are 1 to {@link STATS_MAX_CUSTOMERS} distinct ones of 24 lowercase hexadecimal characters.
 */
function customersIssues(query: object, prefix: string): ErrorDetail[] {
  const filters = memberOf(query, 'filters');
  const customers = typeof filters === 'object' && filters !== null && !Array.isArray(filters) ? memberOf(filters, 'customers') : undefined;
  return customers === undefined ? [] : idListIssues(customers, `${prefix}filters.customers`, STATS_MAX_CUSTOMERS);
}

/** The problems of a query-like body found under `prefix` (`''`, `'query.'`, `'a.'`...): its `places` and its `filters.customers`. */
const queryIssues = (query: object, prefix: string): ErrorDetail[] => [...placesIssues(query, `${prefix}places`), ...customersIssues(query, prefix)];

/**
 * The shape of the body of a route: a query (`query`, `advanced-report`), the comparison of two (`compare`: `{ a, b, queries }`, with `a` and `b` each a query without its own `queries`) or a named view (`view`: the perimeter at the top level, or in `a` and `b`, and
 * the `params` of the view).
 */
export type StatsBodyShape = 'single' | 'compare' | 'view';

/** The shape of the body of each resource of the statistics service: exhaustive, so a new resource cannot be added without saying how its places are read. */
const SHAPE_OF = { query: 'single', 'advanced-report': 'single', compare: 'compare', views: 'view' } as const satisfies Record<StatsResource, StatsBodyShape>;

/**
 * The shape of the body of a resource.
 *
 * @param resource The resource, `undefined` for the generic query.
 * @returns The shape.
 */
export const statsShapeOf = (resource: StatsResource | undefined): StatsBodyShape => (resource === undefined ? 'single' : SHAPE_OF[resource]);

/** Whether a body of a view names its two sides (`a` or `b` is there), and so is read as the two perimeters. */
const hasSides = (body: object): boolean => Object.hasOwn(body, 'a') || Object.hasOwn(body, 'b');

/** The members of a view that no one but the server may give: the queries (at any level) and the customers of a filter. */
function forbiddenIssues(query: object, prefix: string): ErrorDetail[] {
  const filters = memberOf(query, 'filters');
  const customers = isRecord(filters) && Object.hasOwn(filters, 'customers');
  return [...(Object.hasOwn(query, 'queries') ? [{ field: `${prefix}queries`, issue: 'forbidden' }] : []), ...(customers ? [{ field: `${prefix}filters.customers`, issue: 'forbidden' }] : [])];
}

/** The problems of the `params` of a view: an object of plain values (no key that starts with `$`, no object or list as a value: a parameter is a word or a number). */
function paramsIssues(body: object, prefix: string): ErrorDetail[] {
  const params = memberOf(body, 'params');
  if (params === undefined) {
    return [];
  }
  if (!isRecord(params)) {
    return [{ field: `${prefix}params`, issue: 'type' }];
  }
  return Object.entries(params).flatMap(([key, value]) => {
    const field = `${prefix}params.${key.slice(0, 64)}`;
    return key.startsWith('$') ? [{ field, issue: 'forbidden' }] : typeof value === 'object' && value !== null ? [{ field, issue: 'type' }] : [];
  });
}

/** The problems of the body of a named view: the structure (a perimeter at the top level, or both sides and no `places` at the top), `tables` a boolean, plain `params`, no `queries` and no customers at any level, and the `places` of every perimeter. */
function viewIssues(body: object, prefix: string): ErrorDetail[] {
  const issues: ErrorDetail[] = [...paramsIssues(body, prefix), ...forbiddenIssues(body, prefix)];
  const tables = memberOf(body, 'tables');
  if (tables !== undefined && typeof tables !== 'boolean') {
    issues.push({ field: `${prefix}tables`, issue: 'type' });
  }
  if (!hasSides(body)) {
    return [...issues, ...placesIssues(body, `${prefix}places`)];
  }
  if (Object.hasOwn(body, 'places')) {
    issues.push({ field: `${prefix}places`, issue: 'forbidden' });
  }
  for (const side of ['a', 'b']) {
    const query = memberOf(body, side);
    if (query === undefined) {
      issues.push({ field: `${prefix}${side}`, issue: 'required' });
    } else if (!isRecord(query)) {
      issues.push({ field: `${prefix}${side}`, issue: 'type' });
    } else {
      issues.push(...forbiddenIssues(query, `${prefix}${side}.`), ...placesIssues(query, `${prefix}${side}.places`));
    }
  }
  return issues;
}

/**
 * The problems of the part of a body that is a query, or two of them: `a` and `b` are required objects for a comparison, and every query found is checked as `queryIssues` says (the `places` and the `filters.customers`, the only members the backend reads;
 * the statistics service validates the rest by allowlist). Shared by the middleware of the routes and by the arguments of the tools of the MCP server, so both refuse exactly the same bodies.
 *
 * A named view (`view`) is stricter: the customers (`filters.customers`) and the `queries` are `forbidden` at every level, whatever the view, and the `params` are plain values; the body has the perimeter at its top level, or both `a` and `b` (never one, and then `places` at the
 * top level is `forbidden`).
 *
 * @param body The body, an object.
 * @param shape `single` for a query and an advanced report, `compare` for a comparison, `view` for a named view.
 * @param prefix What goes before the name of a field in the problems (`''`, `'query.'`).
 * @returns The problems, none when the body is fine.
 */
export function bodyIssues(body: object, shape: StatsBodyShape, prefix: string): ErrorDetail[] {
  if (shape === 'single') {
    return queryIssues(body, prefix);
  }
  if (shape === 'view') {
    return viewIssues(body, prefix);
  }
  const issues: ErrorDetail[] = [];
  for (const side of ['a', 'b']) {
    const query = memberOf(body, side);
    if (query === undefined) {
      issues.push({ field: `${prefix}${side}`, issue: 'required' });
    } else if (!isRecord(query)) {
      issues.push({ field: `${prefix}${side}`, issue: 'type' });
    } else {
      issues.push(...queryIssues(query, `${prefix}${side}.`));
    }
  }
  return issues;
}

/** The places a body asks for: the ones it names, and whether some part of it names none (and so asks for the whole perimeter of the caller). */
export interface StatsPlacesAsked {
  /** The places named, without repeats: those of the query, or of both sides of a comparison. */
  readonly named: readonly string[];
  /** `true` when the query, or one side of a comparison, names no place: the token must then carry the whole perimeter. */
  readonly open: boolean;
  /** The members of the body the problem is reported on when the places in play are too many: `places`, or `a.places` and `b.places` for a comparison. */
  readonly fields: readonly string[];
}

/**
 * The places a body asks for, as the perimeter check needs them: for a query its `places`; for a comparison the union of the places of `a` and of `b`, with `open` set when either of them has none (that side reads the whole perimeter, while the named ones are checked all the same).
 * A named view is read as a query, or as a comparison when it has its two sides. The body is the one a middleware of this module has checked.
 *
 * @param shape The shape of the body.
 * @param query The query, or the comparison.
 */
export function statsPlacesOf(shape: StatsBodyShape, query: StatsQueryBody): StatsPlacesAsked {
  const sided = shape === 'compare' || (shape === 'view' && hasSides(query));
  const sides = sided ? [(query as { a: StatsQueryBody }).a, (query as { b: StatsQueryBody }).b] : [query];
  const lists = sides.flatMap((side) => (side.places === undefined ? [] : [side.places]));
  return { named: [...new Set(lists.flat())], open: lists.length < sides.length, fields: sided ? ['a.places', 'b.places'] : ['places'] };
}

/**
 * Middleware that checks the minimum form of the body of a statistics query and stores it for the controller (`inputOf(res, 'body')`): a JSON object and, when it has `places`, a list of 1 to 1000 distinct ids of 24 lowercase hexadecimal
 * characters; when it has `filters.customers`, 1 to 50 of them. For a comparison (`shape` `compare`) the body must have `a` and `b`, objects checked the same way (under `a.` and `b.`). Everything else is left to the statistics service, which validates the whole query by allowlist.
 *
 * @param shape `single` (default) for a query and an advanced report, `compare` for a comparison.
 * @throws {AppError} `VALIDATION_ERROR` with `(body)` (`required` when there is no body, `type` when it is not an object), `places` and `filters.customers` (`type`, `tooMany`, `required` for an empty list, `format` and a repeated entry as `format` too), `a` and `b` (`required`, `type`).
 */
export function validateStatsBody(shape: StatsBodyShape = 'single'): RequestHandler {
  return (req, res, next) => {
    const body = objectBody(req);
    const issues = bodyIssues(body, shape, '');
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
    res.locals.input = { ...res.locals.input, body };
    next();
  };
}

/** The formats of an export, as the client of the service knows them. */
export const STATS_EXPORT_FORMATS: readonly StatsExportFormat[] = ['csv', 'xlsx', 'pdf'];

/**
 * The body of `POST /v1/groups/{groupId}/stats/export`, as far as the backend looks at it: the format, the query (the very body of the query route) and the description of the report, which only the statistics service validates.
 */
export type StatsExportBody = Readonly<Record<string, unknown>> & {
  readonly format: StatsExportFormat;
  readonly query: StatsQueryBody;
  /** The description of the report: required by the generic export, optional for the advanced report and the comparison. */
  readonly report?: Readonly<Record<string, unknown>>;
};

/**
 * Middleware that checks the minimum form of the body of a statistics export and stores it (`inputOf(res, 'body')`): a JSON object with exactly `format`, `query` and `report`; `format` one of `csv`, `xlsx`, `pdf`; `query` and `report` objects;
 * and the `places` and `filters.customers` of the query checked exactly as in a query (under `query.`; for a comparison `query.a.` and `query.b.`). The rest of the query and of the report is validated by the statistics service.
 *
 * @param shape `single` (default) for a query and an advanced report, `compare` for a comparison (a named view has no export).
 * @param reportRequired Whether `report` must be there (the generic export); the advanced report and the comparison have a fixed layout, so for them `report` is optional (an object when present).
 * @throws {AppError} `VALIDATION_ERROR` with `(body)` (`required`, `type`), a top-level key (`unknown`), `format` (`required`, `unknown`), `query` and `report` (`required`, `type`) and the problems of the query as {@link validateStatsBody} says.
 */
export function validateStatsExportBody(shape: Exclude<StatsBodyShape, 'view'> = 'single', reportRequired = true): RequestHandler {
  return (req, res, next) => {
    const body = objectBody(req) as Record<string, unknown>;
    const issues: ErrorDetail[] = [];
    for (const key of Object.keys(body)) {
      if (!['format', 'query', 'report'].includes(key)) {
        issues.push({ field: key, issue: 'unknown' });
      }
    }
    if (body['format'] === undefined) {
      issues.push({ field: 'format', issue: 'required' });
    } else if (!(STATS_EXPORT_FORMATS as readonly unknown[]).includes(body['format'])) {
      issues.push({ field: 'format', issue: 'unknown' });
    }
    for (const member of ['query', 'report']) {
      if (body[member] === undefined) {
        if (member === 'query' || reportRequired) {
          issues.push({ field: member, issue: 'required' });
        }
      } else if (!isRecord(body[member])) {
        issues.push({ field: member, issue: 'type' });
      }
    }
    if (isRecord(body['query'])) {
      issues.push(...bodyIssues(body['query'], shape, 'query.'));
    }
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
    res.locals.input = { ...res.locals.input, body };
    next();
  };
}

/** Body of `PUT /v1/me/stats-um`: the PIN of the user, 3 to 6 digits, and nothing else. */
export const statsUmBody = object({ pin: pinSchema() });

/** Validated body of `PUT /v1/me/stats-um`. */
export type StatsUmBody = Infer<typeof statsUmBody>;
