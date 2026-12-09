import type { CompareRequest } from '../compare/compare.schema.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { parseQueryRequest } from '../semantic/query.schema.ts';
import type { QueryRequest, RequestFilters } from '../semantic/query.schema.ts';
import { REFERENCES } from '../semantic/reference-period.ts';
import type { ReferenceName } from '../semantic/reference-period.ts';
import { VIEWS, viewOf } from './registry.ts';
import type { ComparedView, ComputedView, OnePeriodView, TodayView, ViewDefinition, ViewParams, ViewQuery } from './registry-types.ts';

/** The validated body of a view of one period, without a reference. */
export interface OnePeriodViewRequest {
  readonly sides: 'one';
  readonly compared: false;
  /** A view made of queries, or a {@link ComputedView} (which has its own executor). */
  readonly view: OnePeriodView | ComputedView;
  readonly params: ViewParams;
  /** Whether the raw results of the queries of the page are asked for beside the view (only a view that offers them). */
  readonly tables: boolean;
  readonly request: QueryRequest;
}

/** The validated body of a view of one period asked with a reference: the period is side B and its reference side A, each derived on its own. */
export interface ReferencedViewRequest {
  readonly sides: 'one';
  readonly compared: true;
  readonly view: OnePeriodView;
  readonly params: ViewParams;
  /** Whether the comparison of the queries of the page is asked for beside the view (only a view that offers it). */
  readonly tables: boolean;
  readonly request: CompareRequest;
}

/** The validated body of a view of two sides. */
export interface ComparedViewRequest {
  readonly sides: 'reference' | 'two';
  readonly view: ComparedView;
  readonly params: ViewParams;
  /** Whether the raw results of the queries are asked for beside the view. */
  readonly tables: boolean;
  readonly request: CompareRequest;
}

/** One fixed read of a view of the day in progress, validated: the days it reads and its queries. */
export interface TodayReadRequest {
  readonly id: string;
  readonly reference: ReferenceName;
  readonly weeksBack: number;
  readonly whole: boolean;
  /** Side A by reference (no days of its own: the executor derives them from `request` of the view). */
  readonly request: QueryRequest;
}

/** The validated body of a view whose days the server fixes: only the places and the parameters come from the client. */
export interface TodayViewRequest {
  readonly sides: 'today';
  readonly view: TodayView;
  readonly params: ViewParams;
  /** Always `false`: such a view has no raw results to show. */
  readonly tables: false;
  /** The period of the view (`today`, or the last twelve months) and its queries. */
  readonly request: QueryRequest;
  /** The reads of the days before today, in the order of the view. */
  readonly reads: readonly TodayReadRequest[];
}

/** The validated body of `POST /internal/v1/views`. */
export type ViewRequest = OnePeriodViewRequest | ReferencedViewRequest | ComparedViewRequest | TodayViewRequest;

/** The keys of a perimeter: period, hours, places. */
const PERIMETER_KEYS = ['from', 'to', 'period', 'fromTime', 'toTime', 'places'] as const;
/** The keys of a side of a view of two free sides: the perimeter and its filters. */
const SIDE_KEYS = [...PERIMETER_KEYS, 'filters'];
/** What side A of a view by reference keeps of the perimeter of B: everything but the days. */
const REFERENCE_KEYS = ['fromTime', 'toTime', 'places'];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The keys of an object that are in a list (an explicit copy). */
function pick(object: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(object, key)).map((key) => [key, object[key]]));
}

/** Reports a problem once. */
function reporter(issues: ErrorDetail[]): (detail: ErrorDetail) => void {
  return (detail) => {
    if (!issues.some((issue) => issue.field === detail.field && issue.issue === detail.issue)) {
      issues.push(detail);
    }
  };
}

/**
 * Validates one perimeter with the generic query schema and the queries of the view. A problem of the queries, or of the filters the server fixed, is a defect
 * of the registry, never of the request: it is thrown as a plain error (`500`), so no internal name ever reaches the client as a `422`.
 */
function readSide(view: ViewDefinition, raw: Readonly<Record<string, unknown>>, queries: readonly ViewQuery[], prefix: string, reference: boolean, report: (detail: ErrorDetail) => void): QueryRequest | null {
  const fixed: RequestFilters | undefined = view.filters.fixed;
  try {
    return parseQueryRequest({ ...raw, ...(fixed === undefined ? {} : { filters: fixed }), queries }, { reference });
  } catch (error) {
    // the generic schema only ever refuses with `422` and the problems by field
    for (const detail of (error as HttpError).details as readonly ErrorDetail[]) {
      if (detail.field.startsWith('queries') || (fixed !== undefined && detail.field.startsWith('filters'))) {
        throw new Error(`The view ${view.id} reads an invalid query or filter (${detail.field}: ${detail.issue})`);
      }
      report({ field: `${prefix}${detail.field}`, issue: detail.issue });
    }
    return null;
  }
}

/** Validates the two free sides of a view: each its perimeter, the filters the view allows on it, and `reference` on side A only. */
function readSides(view: ComparedView, body: Readonly<Record<string, unknown>>, queries: readonly ViewQuery[], report: (detail: ErrorDetail) => void): CompareRequest | null {
  const parsed: { a?: QueryRequest | null; b?: QueryRequest | null } = {};
  for (const side of ['a', 'b'] as const) {
    const raw = body[side];
    if (!isObject(raw)) {
      report({ field: side, issue: raw === undefined ? 'required' : 'type' });
      continue;
    }
    const keys = side === 'a' ? [...SIDE_KEYS, 'reference'] : SIDE_KEYS;
    for (const key of Object.keys(raw)) {
      if (!keys.includes(key)) {
        report({ field: `${side}.${key.slice(0, 64)}`, issue: 'unknown' });
      }
    }
    const perimeter = pick(raw, keys);
    const filters = raw['filters'];
    if (isObject(filters)) {
      for (const key of Object.keys(filters)) {
        if (!(view.filters.allowed as readonly string[]).includes(key)) {
          report({ field: `${side}.filters.${key.slice(0, 64)}`, issue: 'unknown' });
        }
      }
      perimeter['filters'] = pick(filters, view.filters.allowed);
    }
    parsed[side] = readSide(view, perimeter, queries, `${side}.`, side === 'a', report);
  }
  const { a, b } = parsed;
  return a === undefined || a === null || b === undefined || b === null ? null : { a, b, queries: a.queries };
}

/** Validates a view by reference (or a view of one period asked with one): the perimeter is side B, side A is the same perimeter without its days and with the `reference` asked for. */
function readReference(view: ViewDefinition, body: Readonly<Record<string, unknown>>, queries: readonly ViewQuery[], report: (detail: ErrorDetail) => void): CompareRequest | null {
  const reference = body['reference'];
  const known = typeof reference === 'string' && (REFERENCES as readonly string[]).includes(reference);
  if (!known) {
    report({ field: 'reference', issue: reference === undefined ? 'required' : 'unknown' });
  }
  const b = readSide(view, pick(body, PERIMETER_KEYS), queries, '', false, report);
  // the problems of the hours and the places of A are the ones of B, reported once
  const a = known ? readSide(view, { reference, ...pick(body, REFERENCE_KEYS) }, queries, '', true, report) : null;
  return a === null || b === null ? null : { a, b, queries: b.queries };
}

/** Validates a view whose days the server fixes: today and each fixed read of the days before it, with the places of the client. */
function readToday(view: TodayView, body: Readonly<Record<string, unknown>>, params: ViewParams, queries: readonly ViewQuery[], report: (detail: ErrorDetail) => void, issues: readonly ErrorDetail[]): TodayViewRequest {
  const places = pick(body, ['places']);
  // the period is validated as `today` (a valid one); the view then puts its own, which no client can name (see `INTERNAL_PERIODS`)
  const checked = readSide(view, { period: 'today', ...places }, queries, '', false, report);
  const reads = view.reads(params).map((read) => ({ read, request: readSide(view, { reference: read.reference, ...places }, read.queries, '', true, report) }));
  if (issues.length > 0 || checked === null || reads.some((one) => one.request === null)) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [...issues]);
  }
  return {
    sides: 'today',
    view,
    params,
    tables: false,
    request: { ...checked, period: view.period },
    reads: reads.map(({ read, request: one }) => ({ id: read.id, reference: read.reference, weeksBack: read.weeksBack, whole: read.whole, request: one as QueryRequest })),
  };
}

/**
 * Validates the body of a view by allowlist. `view` is read first (an unknown one is the only problem reported); then the keys the kind of the view admits:
 *
 * - one period (`abc`, `margins`, ...): `{ view, params?, from?, to?, period?, fromTime?, toTime?, places?, tables? }`; a view that admits a reference
 *   (`reference: 'optional'`) also takes `reference` (`previous` or `previousYear`): the key, whatever its value, is validated as a reference (never ignored);
 * - by reference (`growth`): the same and `reference`, required;
 * - the days the server fixes (`todayPace`, `yearSeasonality`): `{ view, params?, places? }` only; the days, the hours and the references are fixed by the view;
 * - two free sides (`compareWaterfalls`): `{ view, params?, a, b, tables? }`, each side a perimeter with `filters.operators` only, `reference` on side A only.
 *
 * The client never gives queries, dimensions, measures or filters other than the operators of a side: `queries`, `filters` and any other key are `unknown`.
 * `places` beside `a` or `b` (or on a view of two sides) is `forbidden`. `tables` is accepted only by a view that offers it.
 *
 * @param body The parsed JSON body.
 * @param registry The views (the registry by default).
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with one entry per field (names only, never a value).
 * @throws {Error} When a query or a fixed filter of the view is invalid (a defect of the registry: `500`).
 */
export function parseViewRequest(body: Readonly<Record<string, unknown>>, registry: readonly ViewDefinition[] = VIEWS): ViewRequest {
  const view = viewOf(body['view'], registry);
  if (view === undefined) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: 'view', issue: body['view'] === undefined ? 'required' : 'unknown' }]);
  }
  const issues: ErrorDetail[] = [];
  const report = reporter(issues);
  const sided = Object.hasOwn(body, 'a') || Object.hasOwn(body, 'b');
  const perimeter: readonly string[] = view.sides === 'two' ? ['a', 'b'] : view.sides === 'today' ? ['places'] : PERIMETER_KEYS;
  const allowed: readonly string[] = ['view', 'params', ...(view.tables ? ['tables'] : []), ...perimeter, ...(view.sides === 'reference' || (view.sides === 'one' && view.reference === 'optional') ? ['reference'] : [])];
  for (const key of Object.keys(body)) {
    if (key === 'places' && view.sides !== 'today' && (sided || view.sides === 'two')) {
      report({ field: 'places', issue: 'forbidden' });
    } else if (!allowed.includes(key)) {
      report({ field: key.slice(0, 64), issue: 'unknown' });
    }
  }
  const params = view.params.parse(body['params'], issues);
  const rawTables = body['tables'];
  if (view.tables && rawTables !== undefined && typeof rawTables !== 'boolean') {
    report({ field: 'tables', issue: 'type' });
  }
  const tables = view.tables && rawTables === true;
  const queries = view.queries(params, tables);
  const invalid = (): HttpError => new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  if (view.sides === 'today') {
    return readToday(view, body, params, queries, report, issues);
  }
  if (view.sides === 'one') {
    if (view.reference === 'optional' && Object.hasOwn(body, 'reference')) {
      const compared = readReference(view, body, queries, report);
      if (issues.length > 0 || compared === null) {
        throw invalid();
      }
      return { sides: view.sides, compared: true, view, params, tables, request: compared };
    }
    const request = readSide(view, pick(body, PERIMETER_KEYS), queries, '', false, report);
    if (issues.length > 0 || request === null) {
      throw invalid();
    }
    return { sides: view.sides, compared: false, view, params, tables, request };
  }
  const request = view.sides === 'two' ? readSides(view, body, queries, report) : readReference(view, body, queries, report);
  if (issues.length > 0 || request === null) {
    throw invalid();
  }
  return { sides: view.sides, view, params, tables, request };
}
