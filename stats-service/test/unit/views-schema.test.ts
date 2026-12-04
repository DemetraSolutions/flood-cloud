import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { ABC_VIEW } from '../../src/views/abc.ts';
import { enumParams } from '../../src/views/params.ts';
import type { ViewDefinition } from '../../src/views/registry-types.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { ComparedViewRequest, OnePeriodViewRequest } from '../../src/views/schema.ts';
import { WATERFALLS_VIEW } from '../../src/views/waterfall.ts';

const PLACE = '1'.repeat(24);
const OTHER = '2'.repeat(24);
const USER = 'd1'.repeat(12);

/** The problems of a refused body. */
function issuesOf(body: Record<string, unknown>, registry?: readonly ViewDefinition[]): ErrorDetail[] {
  try {
    parseViewRequest(body, registry);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return [...(error.details ?? [])];
  }
  assert.fail('the body was accepted');
}

const one = (body: Record<string, unknown>): OnePeriodViewRequest => parseViewRequest(body) as OnePeriodViewRequest;
const two = (body: Record<string, unknown>): ComparedViewRequest => parseViewRequest(body) as ComparedViewRequest;

test('the view is read first: missing or unknown, it is the only problem reported', () => {
  assert.deepEqual(issuesOf({ from: 'bad' }), [{ field: 'view', issue: 'required' }]);
  assert.deepEqual(issuesOf({ view: 'nope', queries: [] }), [{ field: 'view', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: { $ne: null } }), [{ field: 'view', issue: 'unknown' }]);
  // an inherited name is not a view
  assert.deepEqual(issuesOf({ view: 'constructor' }), [{ field: 'view', issue: 'unknown' }]);
});

test('a view of one period: the perimeter of the client, the queries and the filters of the view', () => {
  const request = one({ view: 'abc', from: '2026-05-04', to: '2026-05-05', fromTime: '10:00', places: [PLACE] });
  assert.equal(request.sides, 'one');
  assert.equal(request.view, ABC_VIEW);
  assert.deepEqual(request.params, { measure: 'revenue' });
  assert.equal(request.tables, false);
  assert.deepEqual(request.request.filters, { categories: undefined, operators: undefined, sentBy: undefined, freeProduct: 'exclude' });
  assert.deepEqual(request.request.places, [PLACE]);
  assert.equal(request.request.fromTime, '10:00');
  assert.deepEqual(
    request.request.queries.map((query) => query.measures),
    [['lineRevenue']],
  );
  assert.deepEqual(one({ view: 'abc', period: 'today', params: { measure: 'margin' } }).params, { measure: 'margin' });
  assert.deepEqual(one({ view: 'margins', period: 'today', params: {} }).params, {});
});

test('the client never gives queries, dimensions, measures or filters to a view of one period, nor sides', () => {
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', queries: [{ id: 'x', measures: ['revenue'], dimensions: ['customer'] }] }), [{ field: 'queries', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'margins', period: 'today', filters: { customers: [USER] } }), [{ field: 'filters', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', filters: { freeProduct: 'only' } }), [{ field: 'filters', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', dimensions: ['customer'], measures: ['revenue'] }), [
    { field: 'dimensions', issue: 'unknown' },
    { field: 'measures', issue: 'unknown' },
  ]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', tables: true }), [{ field: 'tables', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', reference: 'previous' }), [{ field: 'reference', issue: 'unknown' }]);
  // sides beside a perimeter: the sides are unknown and the places beside them forbidden
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', places: [PLACE], a: {}, b: {} }), [
    { field: 'places', issue: 'forbidden' },
    { field: 'a', issue: 'unknown' },
    { field: 'b', issue: 'unknown' },
  ]);
});

test('the parameters: closed lists only, never an id, an operator object or a key with a dollar', () => {
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: { measure: 'nope' } }), [{ field: 'params.measure', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: { measure: PLACE } }), [{ field: 'params.measure', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: { measure: { $ne: 'x' } } }), [{ field: 'params.measure', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: { $where: '1', place: PLACE } }), [
    { field: 'params.$where', issue: 'unknown' },
    { field: 'params.place', issue: 'unknown' },
  ]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: ['margin'] }), [{ field: 'params', issue: 'type' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', params: null }), [{ field: 'params', issue: 'type' }]);
  assert.deepEqual(issuesOf({ view: 'margins', period: 'today', params: { measure: 'margin' } }), [{ field: 'params.measure', issue: 'unknown' }]);
  // a long key is cut in the problem, and a value is never repeated
  const long = 'k'.repeat(100);
  assert.deepEqual(issuesOf({ view: 'margins', period: 'today', params: { [long]: 'secret-value' } }), [{ field: `params.${'k'.repeat(64)}`, issue: 'unknown' }]);
  assert.ok(!JSON.stringify(issuesOf({ view: 'abc', period: 'today', params: { measure: 'secret-value' } })).includes('secret-value'));
});

test('the problems of the perimeter keep their names', () => {
  assert.deepEqual(issuesOf({ view: 'abc', from: '2026-05-04', to: '2026-05-03', places: [PLACE, PLACE] }), [
    { field: 'to', issue: 'beforeFrom' },
    { field: 'places.1', issue: 'duplicate' },
  ]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'today', from: '2026-05-04', to: '2026-05-05' }), [{ field: 'period', issue: 'conflict' }]);
  assert.deepEqual(issuesOf({ view: 'abc' }), [
    { field: 'from', issue: 'format' },
    { field: 'to', issue: 'format' },
  ]);
});

test('a view by reference: side B is the perimeter, side A the same without its days and with the reference', () => {
  const request = two({ view: 'growth', from: '2026-05-04', to: '2026-05-05', fromTime: '10:00', toTime: '20:00', places: [PLACE], reference: 'previousYear' });
  assert.equal(request.sides, 'reference');
  assert.equal(request.tables, false);
  assert.deepEqual(request.request.a, { from: undefined, to: undefined, period: undefined, reference: 'previousYear', fromTime: '10:00', toTime: '20:00', places: [PLACE], filters: request.request.b.filters, queries: request.request.queries });
  assert.equal(request.request.b.from, '2026-05-04');
  assert.equal(request.request.b.filters?.freeProduct, 'exclude');
  assert.deepEqual(
    request.request.queries.map((query) => query.id),
    ['growth'],
  );
  assert.deepEqual(issuesOf({ view: 'growth', period: 'today' }), [{ field: 'reference', issue: 'required' }]);
  assert.deepEqual(issuesOf({ view: 'growth', period: 'today', reference: 'yesterday' }), [{ field: 'reference', issue: 'unknown' }]);
  // the places are checked once
  assert.deepEqual(issuesOf({ view: 'growth', period: 'today', reference: 'previous', places: ['bad'] }), [{ field: 'places.0', issue: 'format' }]);
  assert.deepEqual(issuesOf({ view: 'growth', period: 'today', reference: 'previous', filters: { customers: [USER] }, queries: [] }), [
    { field: 'filters', issue: 'unknown' },
    { field: 'queries', issue: 'unknown' },
  ]);
  assert.deepEqual(issuesOf({ view: 'growth', reference: 'previous', a: { period: 'today' }, b: { period: 'today' } }), [
    { field: 'a', issue: 'unknown' },
    { field: 'b', issue: 'unknown' },
    { field: 'from', issue: 'format' },
    { field: 'to', issue: 'format' },
  ]);
});

test('a view of two sides: each side its perimeter and its operators, A may refer to B, the raw results on request', () => {
  const request = two({ view: 'compareWaterfalls', a: { reference: 'previous', places: [PLACE], filters: { operators: [USER] } }, b: { period: 'today', places: [OTHER] } });
  assert.equal(request.sides, 'two');
  assert.equal(request.view, WATERFALLS_VIEW);
  assert.equal(request.tables, false);
  assert.equal(request.request.a.reference, 'previous');
  assert.deepEqual(request.request.a.filters?.operators, [USER]);
  assert.equal(request.request.b.filters, undefined);
  assert.deepEqual(
    request.request.queries.map((query) => query.id),
    ['total', 'categories', 'places'],
  );
  const tables = two({ view: 'compareWaterfalls', a: { period: 'yesterday' }, b: { period: 'today', filters: {} }, tables: true });
  assert.equal(tables.tables, true);
  assert.equal(tables.request.queries.length, 8);
  assert.equal(two({ view: 'compareWaterfalls', a: { period: 'yesterday' }, b: { period: 'today' }, tables: false }).request.queries.length, 3);
});

test('a view of two sides refuses every filter but the operators, the reference on B, the places beside the sides and the perimeter at the top', () => {
  const sides = { a: { period: 'yesterday' }, b: { period: 'today' } };
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: { period: 'today', filters: { customers: [USER], categories: [USER], operators: [USER] } }, b: { period: 'today', filters: { customers: [USER] } } }), [
    { field: 'a.filters.customers', issue: 'unknown' },
    { field: 'a.filters.categories', issue: 'unknown' },
    { field: 'b.filters.customers', issue: 'unknown' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: { period: 'today', filters: { freeProduct: 'only', tgm: true, sentBy: [USER] } }, b: { period: 'today' } }), [
    { field: 'a.filters.freeProduct', issue: 'unknown' },
    { field: 'a.filters.tgm', issue: 'unknown' },
    { field: 'a.filters.sentBy', issue: 'unknown' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: { period: 'today' }, b: { period: 'today', reference: 'previous' } }), [{ field: 'b.reference', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', ...sides, places: [PLACE] }), [{ field: 'places', issue: 'forbidden' }]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', places: [PLACE], period: 'today' }), [
    { field: 'places', issue: 'forbidden' },
    { field: 'period', issue: 'unknown' },
    { field: 'a', issue: 'required' },
    { field: 'b', issue: 'required' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: [], b: 'x' }), [
    { field: 'a', issue: 'type' },
    { field: 'b', issue: 'type' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: { period: 'today', queries: [], dimensions: [] }, b: { period: 'today', filters: 'x' }, queries: [] }), [
    { field: 'queries', issue: 'unknown' },
    { field: 'a.queries', issue: 'unknown' },
    { field: 'a.dimensions', issue: 'unknown' },
    { field: 'b.filters', issue: 'type' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', a: { reference: 'previous', period: 'today', filters: { operators: ['bad'] } }, b: { from: '2026-05-05', to: '2026-05-04' } }), [
    { field: 'a.reference', issue: 'conflict' },
    { field: 'a.filters.operators.0', issue: 'format' },
    { field: 'b.to', issue: 'beforeFrom' },
  ]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', ...sides, tables: 'yes' }), [{ field: 'tables', issue: 'type' }]);
  assert.deepEqual(issuesOf({ view: 'compareWaterfalls', ...sides, params: { x: 1 } }), [{ field: 'params.x', issue: 'unknown' }]);
});

/** A view of the registry with something of its own replaced. */
const broken = (view: ViewDefinition, overrides: Partial<ViewDefinition>): ViewDefinition => ({ ...view, ...overrides }) as ViewDefinition;

test('an invalid query or fixed filter of a view is a defect of the server (a plain error, 500), never a 422 with internal names', () => {
  const badQuery = broken(ABC_VIEW, { queries: () => [{ id: 'abc', measures: ['nope'] }] });
  assert.throws(() => parseViewRequest({ view: 'abc', period: 'today' }, [badQuery]), (error: unknown) => error instanceof Error && !(error instanceof HttpError) && /abc/.test(error.message));
  const badFilter = broken(ABC_VIEW, { filters: { fixed: { freeProduct: 'exclude', tgm: true }, allowed: [] }, queries: () => [{ id: 'abc', measures: ['revenue'] }] });
  assert.throws(() => parseViewRequest({ view: 'abc', period: 'today' }, [badFilter]), (error: unknown) => error instanceof Error && !(error instanceof HttpError));
  const badSides = broken(WATERFALLS_VIEW, { queries: () => [{ id: 'x', measures: ['revenue'], dimensions: ['product'] }] });
  assert.throws(() => parseViewRequest({ view: 'compareWaterfalls', a: { period: 'today' }, b: { period: 'today' } }, [badSides]), (error: unknown) => error instanceof Error && !(error instanceof HttpError));
  // the problems of the client are still 422 with a sound view of another registry
  const sound = broken(ABC_VIEW, { params: enumParams({}), queries: () => [{ id: 'abc', measures: ['lineRevenue'] }] });
  assert.deepEqual(issuesOf({ view: 'abc', period: 'nope' }, [sound]), [{ field: 'period', issue: 'unknown' }]);
});
