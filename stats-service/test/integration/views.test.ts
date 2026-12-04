import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import type { CompareResponse } from '../../src/compare/compare.execute.ts';
import { createRouter } from '../../src/http/router.ts';
import { SYSTEM_GROUP_ID, createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { ProcessBudget } from '../../src/semantic/merge.ts';
import type { QueryResponse } from '../../src/semantic/execute.ts';
import { abcOf } from '../../src/views/abc.ts';
import type { AbcResult } from '../../src/views/abc.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import { growthOf } from '../../src/views/growth.ts';
import type { GrowthResult } from '../../src/views/growth.ts';
import { marginsOf } from '../../src/views/margins.ts';
import type { MarginsResult } from '../../src/views/margins.ts';
import { VIEWS_PATH, VIEWS_STREAM_PATH, createViewRoutes } from '../../src/views/route.ts';
import { COMPARE_QUERIES, waterfallsOf } from '../../src/views/waterfall.ts';
import type { WaterfallsResult } from '../../src/views/waterfall.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, postStream } from '../helpers/harness.ts';
import type { CallResult } from '../helpers/harness.ts';
import { signToken } from '../helpers/keys.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
// 2026-05-06 22:00 in Rome: May 4 and May 5 are over in both places
const clock = { now: Date.parse('2026-05-06T20:00:00Z') };

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  stats = await openStats(prefix);
  server = createStatsServer({
    router: createRouter(createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now)),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${String(await server.listen(0, '127.0.0.1'))}`;
});
after(async () => {
  await server.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const CTX = { groupId: IDS.groupA, places: 'all' };
const post = (path: string, body: Record<string, unknown>, ctx: Record<string, unknown> = {}): Promise<CallResult> => {
  const text = JSON.stringify(body);
  return call({ base, clock }, path, { body: text, token: { target: path, body: text, ctx: { ...CTX, ...ctx } } });
};
const dataOf = <T>(answer: CallResult): T => {
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return (answer.json as { data: T }).data;
};
const view = async (body: Record<string, unknown>, ctx: Record<string, unknown> = {}): Promise<ViewResponse> => dataOf<ViewResponse>(await post(VIEWS_PATH, body, ctx));
const query = async (body: Record<string, unknown>): Promise<QueryResponse> => dataOf<QueryResponse>(await post('/internal/v1/query', body));
const compare = async (body: Record<string, unknown>): Promise<CompareResponse> => dataOf<CompareResponse>(await post('/internal/v1/compare', body));

const DAYS = { from: '2026-05-04', to: '2026-05-05' };
const FREE = { freeProduct: 'exclude' };
const ABC_QUERY = {
  revenue: { id: 'abc', measures: ['lineRevenue'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } },
  quantity: { id: 'abc', measures: ['quantity'], dimensions: ['product'], limit: 1000, sort: { measure: 'quantity', direction: 'desc' } },
  margin: { id: 'abc', measures: ['marginAverage', 'lineNet', 'lineNetWithAverageCost', 'lineRevenue'], dimensions: ['product'], limit: 1000, sort: { measure: 'marginAverage', direction: 'desc' } },
} as const;

/** The texts a view must never carry: the customers of the fixture (names and ids) and the secrets of its documents. */
const FORBIDDEN = ['Acme', 'Mario', 'Rossi', IDS.customerAcme, IDS.customerMario, IDS.customerHidden, 'SECRET', 'customer'];
const assertClean = (value: unknown): void => {
  const text = JSON.stringify(value);
  for (const word of FORBIDDEN) {
    assert.ok(!text.includes(word), word);
  }
};

test('abc: the three measures give what the page computed from the answer of the same query, on the same perimeter', async () => {
  for (const measure of ['revenue', 'quantity', 'margin'] as const) {
    const data = await view({ view: 'abc', ...DAYS, params: { measure } });
    const plain = await query({ ...DAYS, filters: FREE, queries: [ABC_QUERY[measure]] });
    assert.deepEqual(data.result, abcOf(plain.results['abc'] as QueryResponse['results'][string], measure), measure);
    assert.deepEqual(data.params, { measure });
    assert.equal(data.view, 'abc');
    // the meta of the query without the modality of the token
    const { um, ...meta } = plain.meta;
    assert.equal(um, false);
    assert.deepEqual(data.meta, meta);
    assert.ok(!('um' in data.meta));
    assertClean(data);
  }
  const revenue = (await view({ view: 'abc', ...DAYS })).result as AbcResult;
  // the pizza and the beer: the free products (covers, tip, service) are left out by the view
  assert.deepEqual(
    revenue.lines.map((line) => [line.key['product'], line.value, line.class]),
    [
      [IDS.pizza, 117.18, 'A'],
      [IDS.beer, 20.42, 'B'],
    ],
  );
  assert.deepEqual(revenue.lines[0]?.key, { product: IDS.pizza, productLabel: 'PIZ - Pizza', productCode: 'PIZ', productName: 'Pizza' });
  // the margin: only the pizza has an average cost, the beer is excluded with its share of the sold
  const margin = (await view({ view: 'abc', ...DAYS, params: { measure: 'margin' } })).result as AbcResult;
  assert.deepEqual(
    margin.lines.map((line) => line.key['product']),
    [IDS.pizza],
  );
  assert.equal(margin.excluded?.count, 1);
  // nothing sold: nothing to class
  assert.equal((await view({ view: 'abc', from: '2026-04-01', to: '2026-04-01' })).result, null);
});

test('margins: the points, the medians and the orders of the page, on the same perimeter', async () => {
  const data = await view({ view: 'margins', ...DAYS, places: [IDS.place1] });
  const plain = await query({ ...DAYS, places: [IDS.place1], filters: FREE, queries: [{ id: 'margins', measures: ['lineRevenue', 'lineNet', 'marginAverage', 'lineNetWithAverageCost'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }] });
  assert.deepEqual(data.result, marginsOf(plain.results['margins'] as QueryResponse['results'][string]));
  const margins = data.result as MarginsResult;
  assert.deepEqual(
    margins.points.map((point) => point.key['product']),
    [IDS.pizza],
  );
  assert.equal(margins.excludedCount, 1);
  assert.deepEqual(margins.byMargin, [0]);
  assert.deepEqual(margins.toReview, [0]);
  assert.ok(!('um' in data.meta));
  assertClean(data);
});

test('growth: against the reference period, the comparison the page asked for', async () => {
  for (const reference of ['previous', 'previousYear'] as const) {
    const data = await view({ view: 'growth', from: '2026-05-05', to: '2026-05-05', reference });
    const plain = await compare({
      a: { reference, filters: FREE },
      b: { from: '2026-05-05', to: '2026-05-05', filters: FREE },
      queries: [{ id: 'growth', measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }],
    });
    assert.deepEqual(data.result, growthOf(plain.results['growth'] as CompareResponse['results'][string]));
    const meta = data.meta as { a: Record<string, unknown>; b: Record<string, unknown> };
    assert.equal(meta.a['reference'], reference);
    assert.ok(!('um' in meta.a) && !('um' in meta.b));
    assertClean(data);
  }
  // from May 4 to May 5 in Rome: the pizza grew, the beer fell
  const growth = (await view({ view: 'growth', from: '2026-05-05', to: '2026-05-05', reference: 'previous', places: [IDS.place1] })).result as GrowthResult;
  assert.deepEqual(
    growth.growth.map((row) => [row['product'], row.values['lineRevenue']?.diff, row.presence]),
    [[IDS.pizza, 29.18, 'both']],
  );
  assert.deepEqual(
    growth.decline.map((row) => [row['product'], row.values['lineRevenue']?.diff]),
    [[IDS.beer, -0.78]],
  );
  assert.deepEqual(Object.keys(growth.growth[0] ?? {}), ['product', 'productLabel', 'productName', 'productCode', 'values', 'presence', 'others']);
});

test('compareWaterfalls: two sides, the same numbers with and without the tables, the tables equal to the comparison of the page', async () => {
  const a = { from: '2026-05-04', to: '2026-05-04' };
  const b = { from: '2026-05-05', to: '2026-05-05', filters: { operators: [IDS.user2] } };
  const plain = await compare({ a, b, queries: COMPARE_QUERIES });
  const without = await view({ view: 'compareWaterfalls', a, b });
  const withTables = await view({ view: 'compareWaterfalls', a, b, tables: true });
  assert.deepEqual(without.result, waterfallsOf(plain.results));
  assert.deepEqual(withTables.result, without.result);
  assert.ok(!('tables' in without));
  assert.deepEqual(withTables.tables, plain.results);
  assert.deepEqual(
    Object.keys(withTables.tables ?? {}),
    ['total', 'byDay', 'products', 'categories', 'departments', 'companies', 'places', 'operators'],
  );
  const result = without.result as WaterfallsResult;
  assert.deepEqual(
    result.ticket?.steps.map((step) => step.kind),
    ['start', 'volume', 'ticket', 'end'],
  );
  assert.equal(result.ticket?.steps[0]?.value, (plain.results['total']?.totals['revenue']?.a as number));
  assert.ok(result.places?.steps.filter((step) => step.kind === 'row').every((step) => Object.keys(step.key ?? {}).every((field) => field === 'place' || field === 'placeLabel')));
  assert.ok(result.categories?.steps.filter((step) => step.kind === 'row').every((step) => Object.keys(step.key ?? {}).every((field) => field === 'category' || field === 'categoryLabel')));
  // side A by reference
  const reference = await view({ view: 'compareWaterfalls', a: { reference: 'previous' }, b: { from: '2026-05-05', to: '2026-05-05' } });
  assert.equal((reference.meta as { a: { reference: string } }).a.reference, 'previous');
  assert.deepEqual(reference.result, waterfallsOf((await compare({ a: { reference: 'previous' }, b: { from: '2026-05-05', to: '2026-05-05' }, queries: COMPARE_QUERIES })).results));
  // nothing on either side: every waterfall is null
  assert.deepEqual((await view({ view: 'compareWaterfalls', a: { from: '2026-04-01', to: '2026-04-01' }, b: { from: '2026-04-02', to: '2026-04-02' } })).result, { ticket: null, categories: null, places: null });
  // the stores of the comparison are read with the limit of the page (200), the categories with 1000
  assert.equal(COMPARE_QUERIES.find((one) => one['id'] === 'places')?.['limit'], 200);
  for (const data of [without, withTables, reference]) {
    const meta = data.meta as { a: Record<string, unknown>; b: Record<string, unknown> };
    assert.ok(!('um' in meta.a) && !('um' in meta.b));
    assertClean(data);
  }
});

test('the stream: progress from done 0, then one result line with the same data as the plain route', async () => {
  const body = { view: 'compareWaterfalls', a: { from: '2026-05-04', to: '2026-05-04' }, b: { from: '2026-05-05', to: '2026-05-05' }, tables: true };
  const text = JSON.stringify(body);
  const response = await postStream({ base, clock }, VIEWS_STREAM_PATH, text, { target: VIEWS_STREAM_PATH, body: text, ctx: CTX });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const lines = await allLines(response);
  assert.deepEqual(lines[0], { type: 'progress', done: 0, total: 2 });
  assert.equal(lines.at(-1)?.['type'], 'result');
  assert.deepEqual(lines.at(-1)?.['data'], await view(body));
  const one = JSON.stringify({ view: 'abc', ...DAYS });
  const abc = await allLines(await postStream({ base, clock }, VIEWS_STREAM_PATH, one, { target: VIEWS_STREAM_PATH, body: one, ctx: CTX }));
  assert.deepEqual(abc.at(-1)?.['data'], await view({ view: 'abc', ...DAYS }));
  // a refusal before the first slice is a plain answer
  const bad = JSON.stringify({ view: 'nope' });
  const refused = await postStream({ base, clock }, VIEWS_STREAM_PATH, bad, { target: VIEWS_STREAM_PATH, body: bad, ctx: CTX });
  assert.equal(refused.status, 422);
  assert.equal(refused.headers.get('content-type'), 'application/json; charset=utf-8');
});

test('the stream: a view that fails after the stream opened ends with one error line made of the closed code only, nothing of the service', async () => {
  // A process memory of one unit: the stream opens (the perimeter is fine), then the first slice does not fit and the request is too heavy.
  const tiny = createStatsServer({
    router: createRouter(createViewRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now, new ProcessBudget(1))),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  const heavy = `http://127.0.0.1:${String(await tiny.listen(0, '127.0.0.1'))}`;
  try {
    for (const body of [{ view: 'abc', ...DAYS }, { view: 'compareWaterfalls', a: { from: '2026-05-04', to: '2026-05-04' }, b: { from: '2026-05-05', to: '2026-05-05' }, tables: true }]) {
      const text = JSON.stringify(body);
      const response = await postStream({ base: heavy, clock }, VIEWS_STREAM_PATH, text, { target: VIEWS_STREAM_PATH, body: text, ctx: CTX });
      assert.equal(response.status, 200);
      const lines = await allLines(response);
      const last = lines.at(-1)!;
      assert.equal(last['type'], 'error');
      assert.deepEqual(Object.keys(last), ['type', 'error']);
      const error = last['error'] as Record<string, unknown>;
      assert.equal(error['code'], 'STATS_TOO_HEAVY');
      assert.deepEqual(Object.keys(error), ['code', 'message']);
      // the closed text of the refusal, written by the service for the client: no value, no path, nothing of the data
      assert.equal(error['message'], 'Too many rows: reduce the period or the filters');
      // no result line before it, no stack, no value of the data
      assert.ok(lines.slice(0, -1).every((line) => line['type'] === 'progress'));
      const text2 = JSON.stringify(lines);
      assert.ok(!/stack|\bat |node_modules|\.ts:/.test(text2));
      assertClean(lines);
    }
  } finally {
    await tiny.close(1000);
  }
});

/** Sends a body with a token the test builds. */
const send = async (path: string, body: string, token: string): Promise<number> => (await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body })).status;
const sign = (target: string, body: string, ctx: Record<string, unknown> = {}): string => signToken(TEST_KEYS, { nowSeconds: Math.floor(clock.now / 1000), target, body, ctx: { ...CTX, ...ctx } }).token;

test('the token: bound to the route, the body and one use, of the statistics family, never of the system context', async () => {
  const body = JSON.stringify({ view: 'abc', ...DAYS });
  // a token for the query stream does not open the view stream
  assert.equal(await send(VIEWS_STREAM_PATH, body, sign('/internal/v1/query/stream', body)), 401);
  assert.equal(await send(VIEWS_PATH, body, sign(VIEWS_STREAM_PATH, body)), 401);
  // another body
  assert.equal(await send(VIEWS_PATH, JSON.stringify({ view: 'abc', ...DAYS, places: [IDS.place1] }), sign(VIEWS_PATH, body)), 401);
  // one use
  const once = sign(VIEWS_PATH, body);
  assert.equal(await send(VIEWS_PATH, body, once), 200);
  assert.equal(await send(VIEWS_PATH, body, once), 401);
  for (const path of [VIEWS_PATH, VIEWS_STREAM_PATH]) {
    // the family of the customers
    assert.equal(await send(path, body, sign(path, body, { family: 'crm', crm: { contactData: false, margin: false, profilingMonths: 12 } })), 401);
    // the system context opens only the catalog and the guides
    assert.equal(await send(path, body, sign(path, body, { groupId: SYSTEM_GROUP_ID })), 401);
  }
});

test('the body: a view, its parameters and its perimeter only, refused as 422 with the names of the fields', async () => {
  const refused = async (body: Record<string, unknown>): Promise<unknown> => {
    const answer = await post(VIEWS_PATH, body);
    assert.equal(answer.status, 422);
    const error = (answer.json as { error: Record<string, unknown> }).error;
    assert.deepEqual(Object.keys(error), ['code', 'message', 'details']);
    assert.equal(error['code'], 'VALIDATION_ERROR');
    return error['details'];
  };
  assert.deepEqual(await refused({ view: 'nope' }), [{ field: 'view', issue: 'unknown' }]);
  for (const id of ['abc', 'margins']) {
    assert.deepEqual(await refused({ view: id, ...DAYS, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }], filters: { customers: [IDS.customerAcme] }, dimensions: ['customer'] }), [
      { field: 'queries', issue: 'unknown' },
      { field: 'filters', issue: 'unknown' },
      { field: 'dimensions', issue: 'unknown' },
    ]);
    assert.deepEqual(await refused({ view: id, ...DAYS, tables: true }), [{ field: 'tables', issue: 'unknown' }]);
  }
  assert.deepEqual(await refused({ view: 'growth', ...DAYS, reference: 'previous', filters: { customers: [IDS.customerAcme] } }), [{ field: 'filters', issue: 'unknown' }]);
  assert.deepEqual(await refused({ view: 'growth', ...DAYS, reference: 'previous', tables: false }), [{ field: 'tables', issue: 'unknown' }]);
  assert.deepEqual(await refused({ view: 'compareWaterfalls', a: { ...DAYS, filters: { customers: [IDS.customerAcme] } }, b: { ...DAYS, filters: { customers: [IDS.customerAcme], categories: [IDS.catRoot] } } }), [
    { field: 'a.filters.customers', issue: 'unknown' },
    { field: 'b.filters.customers', issue: 'unknown' },
    { field: 'b.filters.categories', issue: 'unknown' },
  ]);
  assert.deepEqual(await refused({ view: 'compareWaterfalls', a: DAYS, b: { ...DAYS, reference: 'previous' } }), [{ field: 'b.reference', issue: 'unknown' }]);
  assert.deepEqual(await refused({ view: 'compareWaterfalls', a: DAYS, b: DAYS, places: [IDS.place1] }), [{ field: 'places', issue: 'forbidden' }]);
  // no value of the body comes back
  assert.ok(!JSON.stringify(await refused({ view: 'abc', ...DAYS, params: { measure: 'secret-value' } })).includes('secret-value'));
});

test('the perimeter: every place of every side within the token, of the group of the token', async () => {
  const notFound = async (body: Record<string, unknown>, ctx: Record<string, unknown> = {}): Promise<void> => {
    for (const path of [VIEWS_PATH, VIEWS_STREAM_PATH]) {
      const answer = await post(path, body, ctx);
      assert.equal(answer.status, 404, `${path} ${JSON.stringify(body)}`);
      assert.deepEqual(answer.json, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } });
    }
  };
  const scoped = { places: [IDS.place1] };
  // only in B
  await notFound({ view: 'compareWaterfalls', a: { ...DAYS, places: [IDS.place1] }, b: { ...DAYS, places: [IDS.place2] } }, scoped);
  // only in A, by reference
  await notFound({ view: 'compareWaterfalls', a: { reference: 'previous', places: [IDS.place2] }, b: { ...DAYS, places: [IDS.place1] } }, scoped);
  await notFound({ view: 'growth', ...DAYS, reference: 'previous', places: [IDS.place2] }, scoped);
  await notFound({ view: 'abc', ...DAYS, places: [IDS.place2] }, scoped);
  // a place of another group, with the whole group in scope
  await notFound({ view: 'margins', ...DAYS, places: [IDS.place3] });
  await notFound({ view: 'compareWaterfalls', a: DAYS, b: { ...DAYS, places: [IDS.place3] } });
  // without places, the scope of the token: only Rome
  const rome = await view({ view: 'abc', ...DAYS }, scoped);
  assert.deepEqual(
    (rome.meta as unknown as { places: Array<{ id: string }> }).places.map((place) => place.id),
    [IDS.place1],
  );
});
