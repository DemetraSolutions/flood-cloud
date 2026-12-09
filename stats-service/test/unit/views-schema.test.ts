import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { ABC_VIEW } from '../../src/views/abc.ts';
import { enumParams } from '../../src/views/params.ts';
import type { ViewDefinition } from '../../src/views/registry-types.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { ComparedViewRequest, OnePeriodViewRequest, ReferencedViewRequest } from '../../src/views/schema.ts';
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

const OPTIONAL = ['placeHours', 'shareSeries', 'salesByDay', 'gamesBalance', 'tgmTrend', 'placesProfile'] as const;
const NO_REFERENCE = ['operatorAttention', 'weekdayHourHeat', 'abc', 'margins'] as const;
const REFERENCED = (request: ReturnType<typeof parseViewRequest>): ReferencedViewRequest => request as ReferencedViewRequest;

test('a view of one period that admits a reference: without the key one period, with it side B is the perimeter and side A the same one with the reference', () => {
  for (const id of OPTIONAL) {
    const plain = one({ view: id, from: '2026-05-04', to: '2026-05-05', places: [PLACE] });
    assert.deepEqual([plain.sides, plain.compared], ['one', false], id);
    const compared = REFERENCED(parseViewRequest({ view: id, from: '2026-05-04', to: '2026-05-05', fromTime: '10:00', toTime: '20:00', places: [PLACE], reference: 'previousYear' }));
    assert.deepEqual([compared.sides, compared.compared, compared.tables], ['one', true, false], id);
    assert.equal(compared.request.b.from, '2026-05-04', id);
    assert.deepEqual([compared.request.a.reference, compared.request.a.from, compared.request.a.fromTime, compared.request.a.toTime, compared.request.a.places], ['previousYear', undefined, '10:00', '20:00', [PLACE]], id);
    assert.deepEqual(compared.request.a.queries, compared.request.b.queries, id);
    // the filters fixed by the view are on both sides, the client gives none
    assert.deepEqual(compared.request.a.filters, compared.request.b.filters, id);
    assert.equal(compared.request.b.filters?.tgm, id === 'gamesBalance' || id === 'tgmTrend' ? true : undefined, id);
    assert.equal(compared.request.a.filters?.tgm, compared.request.b.filters?.tgm, id);
  }
});

test('the key reference is always validated as a reference when it is there, never ignored: null, empty, unknown values, numbers, lists and objects are refused', () => {
  for (const id of OPTIONAL) {
    for (const reference of [null, '', 'previousWeek', 'PREVIOUS', 'constructor', 1, true, ['previous'], { name: 'previous' }]) {
      assert.deepEqual(issuesOf({ view: id, period: 'today', reference }), [{ field: 'reference', issue: 'unknown' }], `${id} ${JSON.stringify(reference)}`);
    }
    assert.ok(!JSON.stringify(issuesOf({ view: id, period: 'today', reference: 'secret-value' })).includes('secret-value'));
  }
  for (const id of NO_REFERENCE) {
    for (const reference of ['previous', 'previousYear', null, '', 'x']) {
      assert.deepEqual(issuesOf({ view: id, period: 'today', reference }), [{ field: 'reference', issue: 'unknown' }], `${id} ${JSON.stringify(reference)}`);
    }
  }
});

test('a view of one period never takes the two sides: a and b are unknown, the places beside them forbidden, with or without a reference', () => {
  for (const id of [...OPTIONAL, ...NO_REFERENCE]) {
    assert.deepEqual(issuesOf({ view: id, period: 'today', a: { period: 'today' }, b: { period: 'today' } }), [{ field: 'a', issue: 'unknown' }, { field: 'b', issue: 'unknown' }], id);
    assert.deepEqual(issuesOf({ view: id, period: 'today', places: [PLACE], a: {}, b: {} }), [{ field: 'places', issue: 'forbidden' }, { field: 'a', issue: 'unknown' }, { field: 'b', issue: 'unknown' }], id);
  }
  assert.deepEqual(issuesOf({ view: 'placeHours', period: 'today', reference: 'previous', a: {} }), [{ field: 'a', issue: 'unknown' }]);
});

test('the raw results of the page (tables): accepted only by the views that read them, as a boolean, and then they are the queries of the page', () => {
  for (const id of ['placeHours', 'shareSeries', 'salesByDay', 'placesProfile'] as const) {
    assert.equal(one({ view: id, period: 'today' }).tables, false, id);
    assert.equal(one({ view: id, period: 'today', tables: false }).tables, false, id);
    const on = one({ view: id, period: 'today', tables: true });
    assert.equal(on.tables, true, id);
    assert.deepEqual(on.request.queries.length, id === 'placeHours' || id === 'placesProfile' ? 3 : id === 'shareSeries' ? 8 : 1, id);
    assert.equal(REFERENCED(parseViewRequest({ view: id, period: 'today', reference: 'previous', tables: true })).tables, true, id);
    assert.deepEqual(issuesOf({ view: id, period: 'today', tables: 'yes' }), [{ field: 'tables', issue: 'type' }], id);
    assert.deepEqual(issuesOf({ view: id, period: 'today', tables: 1 }), [{ field: 'tables', issue: 'type' }], id);
  }
  assert.equal(one({ view: 'shareSeries', period: 'today', tables: true, params: { mix: 'orderChannels' } }).request.queries.length, 3);
  assert.equal(one({ view: 'shareSeries', period: 'today', tables: true, params: { mix: 'documentTypes' } }).request.queries.length, 1);
  assert.deepEqual(one({ view: 'placesProfile', period: 'today', tables: true }).request.queries.map((query) => query.id), ['places', 'creditNotes', 'byLine']);
  assert.deepEqual(one({ view: 'placesProfile', period: 'today' }).request.queries.map((query) => query.id), ['bySale', 'byLine']);
  // present at all (even false) it is unknown for the views that keep their results to themselves
  for (const id of ['operatorAttention', 'weekdayHourHeat', 'gamesBalance', 'tgmTrend', 'abc', 'margins']) {
    for (const tables of [true, false, 'x', null]) {
      assert.deepEqual(issuesOf({ view: id, period: 'today', tables }), [{ field: 'tables', issue: 'unknown' }], `${id} ${String(tables)}`);
      assert.deepEqual(issuesOf({ view: id, period: 'today', reference: 'previous', tables }).filter((issue) => issue.field === 'tables'), [{ field: 'tables', issue: 'unknown' }], id);
    }
  }
});

test('the parameters of the new views: closed lists with their defaults, never an array, an object, a name of the prototype or the parameter of another view', () => {
  assert.deepEqual(one({ view: 'shareSeries', period: 'today' }).params, { mix: 'payments', grain: 'day' });
  assert.deepEqual(one({ view: 'shareSeries', period: 'today', params: { mix: 'orderChannels', grain: 'month' } }).params, { mix: 'orderChannels', grain: 'month' });
  assert.deepEqual(one({ view: 'tgmTrend', period: 'today', params: { grain: 'week' } }).params, { grain: 'week' });
  assert.deepEqual(one({ view: 'tgmTrend', period: 'today' }).params, { grain: 'day' });
  assert.deepEqual(one({ view: 'salesByDay', period: 'today' }).params, {});
  const secret = 'secret-value';
  const bad = (view: string, params: unknown): ErrorDetail[] => issuesOf({ view, period: 'today', params });
  for (const value of ['week2', '', 'DAY', ['day'], { $ne: 'day' }, null, 1, PLACE, secret, 'toString', '__proto__']) {
    assert.deepEqual(bad('shareSeries', { grain: value }), [{ field: 'params.grain', issue: 'unknown' }], JSON.stringify(value));
    assert.deepEqual(bad('shareSeries', { mix: value }), [{ field: 'params.mix', issue: 'unknown' }], JSON.stringify(value));
    assert.deepEqual(bad('tgmTrend', { grain: value }), [{ field: 'params.grain', issue: 'unknown' }], JSON.stringify(value));
    assert.ok(!JSON.stringify(bad('tgmTrend', { grain: value })).includes(secret));
  }
  for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.deepEqual(bad('shareSeries', { [name]: 'day' }), [{ field: `params.${name}`, issue: 'unknown' }], name);
  }
  assert.deepEqual(issuesOf({ view: 'shareSeries', period: 'today', params: JSON.parse('{"__proto__":"day"}') }), [{ field: 'params.__proto__', issue: 'unknown' }]);
  // the measure is a parameter of the ABC analysis only
  assert.deepEqual(bad('weekdayHourHeat', { measure: 'revenue' }), [{ field: 'params.measure', issue: 'unknown' }]);
  assert.deepEqual(bad('operatorAttention', { grain: 'day' }), [{ field: 'params.grain', issue: 'unknown' }]);
  assert.deepEqual(bad('salesByDay', { grain: 'week' }), [{ field: 'params.grain', issue: 'unknown' }]);
  assert.deepEqual(bad('placeHours', { place: PLACE }), [{ field: 'params.place', issue: 'unknown' }]);
});

test('the filters of the client never reach a view of one period: not the ones of the views of the tobaccos, games and monopoly, not even an empty object', () => {
  for (const id of [...OPTIONAL, ...NO_REFERENCE]) {
    for (const filters of [{}, { tgm: true }, { operators: [USER] }, { customers: [USER] }, { freeProduct: 'only' }, null, 'x']) {
      assert.deepEqual(issuesOf({ view: id, period: 'today', filters }), [{ field: 'filters', issue: 'unknown' }], `${id} ${JSON.stringify(filters)}`);
    }
  }
  const tgm = one({ view: 'gamesBalance', period: 'today' });
  assert.equal(tgm.request.filters?.tgm, true);
  assert.deepEqual(tgm.request.queries.map((query) => query.id), ['soldTypes', 'sold', 'wins']);
});

test('the queries of the new views are the ones the registry fixes: the client gives no query, dimension or measure to any of them', () => {
  for (const id of [...OPTIONAL, ...NO_REFERENCE]) {
    assert.deepEqual(issuesOf({ view: id, period: 'today', queries: [{ id: 'x', measures: ['revenue'], dimensions: ['customer'] }] }), [{ field: 'queries', issue: 'unknown' }], id);
    assert.deepEqual(issuesOf({ view: id, period: 'today', dimensions: ['customer'], measures: ['revenue'], limit: 5, sort: {} }), [{ field: 'dimensions', issue: 'unknown' }, { field: 'measures', issue: 'unknown' }, { field: 'limit', issue: 'unknown' }, { field: 'sort', issue: 'unknown' }], id);
  }
  assert.deepEqual(one({ view: 'operatorAttention', period: 'today' }).request.queries.map((query) => query.id), ['sales', 'salesByPlace', 'log', 'logByPlace']);
});
