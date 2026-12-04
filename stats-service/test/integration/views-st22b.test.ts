import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import { VIEWS_PATH, VIEWS_STREAM_PATH } from '../../src/views/route.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { defaultCtx } from '../helpers/keys.ts';
import { allLines, call, postStream } from '../helpers/harness.ts';
import type { CallResult } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';
import { S9, seedSt9Fixture } from '../helpers/st9-fixture.ts';
import { S10, seedSt10Fixture } from '../helpers/st10-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
const clock = { now: Date.parse('2026-05-12T20:00:00Z') };

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  await seedSt9Fixture(fixture, prefix);
  await seedSt10Fixture(fixture, prefix);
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

const GROUP_A = { groupId: IDS.groupA, places: 'all' };
const post = (path: string, body: Record<string, unknown>, ctx: Record<string, unknown> = GROUP_A): Promise<CallResult> => {
  const text = JSON.stringify(body);
  return call({ base, clock }, path, { body: text, token: { target: path, body: text, ctx } });
};
const dataOf = <T>(answer: CallResult): T => {
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return (answer.json as { data: T }).data;
};
const view = async (body: Record<string, unknown>, ctx: Record<string, unknown> = GROUP_A): Promise<ViewResponse> => dataOf<ViewResponse>(await post(VIEWS_PATH, body, ctx));
const DAYS = { from: '2026-05-04', to: '2026-05-05' };
const DATA_KEYS = new Set(['view', 'params', 'meta', 'result', 'referenceResult', 'tables']);

/** Every key of the value, at any depth. */
const keysOf = (value: unknown, found: Set<string> = new Set()): Set<string> => {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, found);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      keysOf(item, found);
    }
  }
  return found;
};

/** What a view must never carry: customers of the fixtures, secrets of the logs, ids of the hidden operator. */
const FORBIDDEN = ['Acme', 'Mario Rossi', 'Anna', 'Bruno', 'Bianchi', 'SECRET', 'customer', S10.hidden, IDS.customerAcme, IDS.customerMario, IDS.customerHidden, S9.acme, S9.mario, S9.hidden, 'NaN', 'Infinity'];
const assertClean = (value: unknown, allowed: string[] = []): void => {
  const text = JSON.stringify(value);
  for (const word of FORBIDDEN.filter((one) => !allowed.includes(one))) {
    assert.ok(!text.includes(word), word);
  }
};

const PLAIN_ONLY = [
  { view: 'weekdayHourHeat', ...DAYS },
  { view: 'operatorAttention', ...DAYS },
] as const;
const ONE_PERIOD = [
  { view: 'placeHours', ...DAYS },
  { view: 'shareSeries', ...DAYS },
  { view: 'shareSeries', ...DAYS, params: { mix: 'orderChannels', grain: 'week' } },
  { view: 'salesByDay', ...DAYS },
] as const;

test('the new views: the plain answer has only the declared keys, no um, no sides, no customers', async () => {
  for (const body of [...PLAIN_ONLY, ...ONE_PERIOD]) {
    const data = await view({ ...body });
    assert.ok([...Object.keys(data)].every((key) => DATA_KEYS.has(key)), body.view);
    assert.ok(!('referenceResult' in data) && !('tables' in data));
    assert.ok(!('um' in data.meta));
    assert.ok(!keysOf(data).has('sides') && !keysOf(data).has('um'));
    assertClean(data);
  }
});

test('reference: the same view on the reference period, both sides inside the token, meta a and b', async () => {
  for (const body of ONE_PERIOD) {
    const data = await view({ ...body, reference: 'previous' });
    assert.ok(Object.keys(data).every((key) => DATA_KEYS.has(key)));
    assert.ok('referenceResult' in data, body.view);
    const meta = data.meta as unknown as { a: Record<string, unknown>; b: Record<string, unknown> };
    assert.equal(meta.a['reference'], 'previous');
    assert.ok(!('um' in meta.a) && !('um' in meta.b));
    assert.ok(!keysOf(data).has('sides'));
    assertClean(data);
    // the result of the current period is the plain one
    const plain = await view({ ...body });
    assert.deepEqual(data.result, plain.result, body.view);
  }
});

test('tables: query results for the page, only where the view offers them, and only to /v1', async () => {
  for (const body of ONE_PERIOD) {
    const data = await view({ ...body, tables: true });
    assert.ok(data.tables !== undefined && Object.keys(data.tables).length > 0, body.view);
    assertClean(data);
    const withReference = await view({ ...body, tables: true, reference: 'previous' });
    for (const one of Object.values(withReference.tables ?? {})) {
      assert.ok('totals' in one && 'rows' in one);
    }
    assert.ok(Object.values(withReference.tables ?? {}).every((one) => 'rows' in one && Object.keys(one).includes('totals')));
  }
  for (const body of [...PLAIN_ONLY, { view: 'gamesBalance', ...DAYS }, { view: 'tgmTrend', ...DAYS }]) {
    for (const tables of [true, false]) {
      const answer = await post(VIEWS_PATH, { ...body, tables });
      assert.equal(answer.status, 422);
      assert.deepEqual((answer.json as { error: { details: unknown } }).error.details, [{ field: 'tables', issue: 'unknown' }]);
    }
  }
});

test('/compare and /compare/stream never carry the sides', async () => {
  const body = { a: { from: '2026-05-04', to: '2026-05-04' }, b: { from: '2026-05-05', to: '2026-05-05' }, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'] }] };
  const plain = dataOf<Record<string, unknown>>(await post('/internal/v1/compare', body));
  assert.deepEqual(Object.keys(plain).sort(), ['meta', 'results']);
  assert.ok(!keysOf(plain).has('sides'));
  const text = JSON.stringify(body);
  const lines = await allLines(await postStream({ base, clock }, '/internal/v1/compare/stream', text, { target: '/internal/v1/compare/stream', body: text, ctx: GROUP_A }));
  const result = lines.at(-1) as { type: string; data: Record<string, unknown> };
  assert.equal(result.type, 'result');
  assert.deepEqual(Object.keys(result.data).sort(), ['meta', 'results']);
  assert.ok(!keysOf(lines).has('sides'));
});

test('the perimeter: a place outside the token is a 404 before any slice, on the plain and the reference route', async () => {
  const scoped = { groupId: IDS.groupA, places: [IDS.place1] };
  for (const path of [VIEWS_PATH, VIEWS_STREAM_PATH]) {
    for (const body of [{ view: 'placeHours', ...DAYS, reference: 'previous', places: [IDS.place2] }, { view: 'salesByDay', ...DAYS, places: [IDS.place2], tables: true }, { view: 'shareSeries', ...DAYS, places: [IDS.place3] }]) {
      const answer = await post(path, body, scoped);
      assert.equal(answer.status, 404, `${path} ${JSON.stringify(body)}`);
      assert.deepEqual(answer.json, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } });
    }
  }
  // without places, both sides stay inside the token
  const data = await view({ view: 'salesByDay', ...DAYS, reference: 'previous' }, scoped);
  const meta = data.meta as unknown as { a: { places: Array<{ id: string }> }; b: { places: Array<{ id: string }> } };
  assert.deepEqual(meta.a.places.map((place) => place.id), [IDS.place1]);
  assert.deepEqual(meta.b.places.map((place) => place.id), [IDS.place1]);
});

test('the reference is validated on every one-period view: null, empty and unknown values are 422', async () => {
  for (const reference of [null, '', 'last', 5, {}, []]) {
    const answer = await post(VIEWS_PATH, { view: 'salesByDay', ...DAYS, reference });
    assert.equal(answer.status, 422, JSON.stringify(reference));
    assert.ok(!JSON.stringify(answer.json).includes('last'));
  }
  // the views that do not offer a reference refuse it
  for (const body of PLAIN_ONLY) {
    const answer = await post(VIEWS_PATH, { ...body, reference: 'previous' });
    assert.equal(answer.status, 422);
    assert.deepEqual((answer.json as { error: { details: unknown } }).error.details, [{ field: 'reference', issue: 'unknown' }]);
  }
});

test('the operator attention: no customer, no hidden id, the hidden operator is a placeholder', async () => {
  const ctx = { groupId: S10.group, places: 'all' };
  const data = await view({ view: 'operatorAttention', ...DAYS }, ctx);
  assert.ok(Object.keys(data).every((key) => DATA_KEYS.has(key)));
  assertClean(data);
  assert.ok(!JSON.stringify(data).includes('Hidden'));
});

test('the games balance and the trend: the TGM perimeter only, no customer, with and without the reference', async () => {
  const ctx = { groupId: S9.group, places: 'all' };
  const period = { from: '2026-05-01', to: '2026-05-12' };
  for (const body of [{ view: 'gamesBalance', ...period }, { view: 'tgmTrend', ...period }, { view: 'tgmTrend', ...period, params: { grain: 'week' } }]) {
    const data = await view(body, ctx);
    assert.ok(Object.keys(data).every((key) => DATA_KEYS.has(key)));
    assert.notEqual(data.result, undefined);
    assertClean(data);
    const withReference = await view({ ...body, reference: 'previousYear' }, ctx);
    assert.ok('referenceResult' in withReference);
    assertClean(withReference);
  }
  const balance = (await view({ view: 'gamesBalance', ...period }, ctx)).result as { lines: unknown[] } | null;
  assert.ok(balance === null || balance.lines.length > 0);
});

test('the stream carries the same data as the plain route for the new views, reference and tables included', async () => {
  for (const body of [{ view: 'placeHours', ...DAYS, reference: 'previous', tables: true }, { view: 'shareSeries', ...DAYS, tables: true }]) {
    const text = JSON.stringify(body);
    const lines = await allLines(await postStream({ base, clock }, VIEWS_STREAM_PATH, text, { target: VIEWS_STREAM_PATH, body: text, ctx: GROUP_A }));
    assert.equal(lines.at(-1)?.['type'], 'result');
    assert.deepEqual(lines.at(-1)?.['data'], await view(body));
  }
});

test('the user labels: the full claim names an operator with surname and name, the userName claim with the user name only', async () => {
  const labelsOf = async (userLabels: string): Promise<string[]> => {
    const data = await view({ view: 'operatorAttention', ...DAYS }, { groupId: S10.group, places: 'all', userLabels });
    const rows = (data.result as { rows: Array<{ operator: { operator: string; operatorLabel?: string } }> }).rows;
    return rows.map((row) => row.operator.operatorLabel ?? row.operator.operator).sort();
  };
  const full = await labelsOf('full');
  const short = await labelsOf('userName');
  assert.ok(full.some((label) => label.includes('Rossi')), JSON.stringify(full));
  assert.ok(short.length > 0 && short.every((label) => !/Rossi|Verdi|Neri/.test(label)), JSON.stringify(short));
  assert.ok(short.includes('mario'), JSON.stringify(short));
  // the hidden operator never shows its id or its name, whichever the claim
  for (const userLabels of ['full', 'userName']) {
    const text = JSON.stringify(await view({ view: 'operatorAttention', ...DAYS }, { groupId: S10.group, places: 'all', userLabels }));
    assert.ok(!text.includes(S10.hidden) && !text.includes('Hidden'));
  }
});

test('the operator attention: the row of the hidden operators is there, as a placeholder with no id', async () => {
  const data = await view({ view: 'operatorAttention', ...DAYS }, { groupId: S10.group, places: 'all' });
  const rows = (data.result as { rows: Array<{ operator: Record<string, unknown>; place: { place: string } }> }).rows;
  const hidden = rows.filter((row) => row.operator['operator'] === '__hidden__');
  assert.ok(hidden.length >= 1, JSON.stringify(rows.map((row) => row.operator)));
  assert.ok(hidden.every((row) => Object.keys(row.operator).join() === 'operator'), 'only the placeholder, no label and no id');
  // the sale of the hidden user is in the third store
  assert.ok(hidden.some((row) => row.place.place === S10.p3));
  assert.ok(!rows.some((row) => row.operator['operator'] === S10.hidden));
});

test('a view with the tables and a reference leaves nothing of the customers or of the hidden ones out of the clean answer', async () => {
  for (const body of ONE_PERIOD) {
    const data = await view({ ...body, tables: true, reference: 'previous' });
    assert.ok('tables' in data && 'referenceResult' in data, body.view);
    assert.ok(!keysOf(data).has('sides') && !keysOf(data).has('um'));
    assertClean(data);
  }
});

test('a token signed without the way the users are named is a 401, on the plain route and on the stream', async () => {
  const ctx: Record<string, unknown> = { ...defaultCtx(), groupId: IDS.groupA, places: 'all' };
  delete ctx['userLabels'];
  const text = JSON.stringify({ view: 'salesByDay', ...DAYS });
  for (const path of [VIEWS_PATH, VIEWS_STREAM_PATH]) {
    const answer = await call({ base, clock }, path, { body: text, token: { target: path, body: text, payload: { ctx } } });
    assert.equal(answer.status, 401, path);
    assert.ok(!JSON.stringify(answer.json).includes('userLabels'));
  }
});

test('a store of another group is a 404 with a reference too, and nothing of it is read', async () => {
  const other = { groupId: S10.group, places: 'all' };
  for (const path of [VIEWS_PATH, VIEWS_STREAM_PATH]) {
    for (const body of [{ view: 'placeHours', ...DAYS, reference: 'previous', places: [IDS.place1] }, { view: 'salesByDay', ...DAYS, reference: 'previousYear', places: [IDS.place1], tables: true }]) {
      const answer = await post(path, body, other);
      assert.equal(answer.status, 404, `${path} ${JSON.stringify(body)}`);
      assert.deepEqual(answer.json, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } });
    }
  }
});
