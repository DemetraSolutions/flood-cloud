import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, lines as streamLines, postStream } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
const clock = { now: Date.now() };
const lines: Array<Record<string, unknown>> = [];

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  stats = await openStats(prefix);
  server = createStatsServer({
    router: createRouter(createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now)),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'debug', write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>), now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${await server.listen(0, '127.0.0.1')}`;
});
after(async () => {
  await server.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const PATH = '/internal/v1/query';
const body = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({ from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place'] }], ...overrides });

/** Calls the route with a token whose context is the fixture group, whole scope, unless overridden. */
const query = (payload: string, ctx: Record<string, unknown> = {}) => call({ base, clock }, PATH, { body: payload, token: { target: PATH, body: payload, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } } });

test('POST /internal/v1/query answers the queries inside the standard envelope', async () => {
  const answer = await query(body());
  assert.equal(answer.status, 200);
  const { data } = answer.json as { data: { meta: Record<string, unknown>; results: Record<string, { rows: unknown[]; totals: unknown; truncated: boolean }> } };
  assert.equal(data.meta['source'], 'raw');
  assert.deepEqual(data.results['q']?.rows, [
    { place: IDS.place1, placeLabel: 'Roma', revenue: 128.6, salesCount: 10 },
    { place: IDS.place2, placeLabel: 'New York', revenue: 16, salesCount: 3 },
  ]);
  assert.deepEqual(data.results['q']?.totals, { revenue: 144.6, salesCount: 13 });
  assert.ok(!JSON.stringify(answer.json).includes('SECRET'));
});

test('the scope, the cluster, UM and the language come from the token, never from the body', async () => {
  const scoped = await query(body(), { places: [IDS.place2] });
  assert.deepEqual(((scoped.json as { data: { results: { q: { rows: unknown[] } } } }).data.results.q.rows), [{ place: IDS.place2, placeLabel: 'New York', revenue: 16, salesCount: 3 }]);
  const outside = await query(body({ places: [IDS.place1] }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  assert.deepEqual(outside.json, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } });
  const um = await query(body({ queries: [{ id: 'q', measures: ['revenue'] }] }), { um: true, places: [IDS.place1] });
  assert.equal((um.json as { data: { results: { q: { totals: { revenue: number } } } } }).data.results.q.totals.revenue, 138.6);
  const missingGroup = await query(body(), { groupId: '7'.repeat(24) });
  assert.equal(missingGroup.status, 404);
  assert.equal((missingGroup.json as { error: { code: string } }).error.code, 'GROUP_NOT_FOUND');
  const unconfigured = await query(body(), { cluster: 'nowhere' });
  assert.equal(unconfigured.status, 401);
  // a body that tries to name the group or the scope is refused, not obeyed
  const forged = await query(body({ groupId: IDS.groupB, scope: 'all' }));
  assert.equal(forged.status, 422);
});

test('an invalid body is 422 with the problems by field', async () => {
  const refused = await query(JSON.stringify({ from: '2026-05-04', to: '2026-05-03', queries: [{ id: 'q', measures: ['revenue', 'nope'], pipeline: [] }] }));
  assert.equal(refused.status, 422);
  assert.deepEqual(refused.json, {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'The request is not valid',
      details: [
        { field: 'to', issue: 'beforeFrom' },
        { field: 'queries.0.pipeline', issue: 'unknown' },
        { field: 'queries.0.measures.1', issue: 'unknown' },
      ],
    },
  });
  const operators = await query(JSON.stringify({ from: '2026-05-04', to: '2026-05-04', queries: [{ id: 'q', measures: ['revenue'], dimensions: [{ $where: '1' }] }] }));
  assert.equal(operators.status, 422);
});

test('only POST with a signed token reaches the route', async () => {
  assert.equal((await call({ base, clock }, PATH, { method: 'GET', token: false })).status, 405);
  assert.equal((await call({ base, clock }, PATH, { body: body(), token: false })).status, 401);
});

test('a relative period is resolved at the clock of the server: the answer says which days it covered', async () => {
  // the clock of the test is set to 2026-05-06 12:00 in Rome, a Wednesday (the tokens are signed with the same clock)
  const realNow = clock.now;
  clock.now = Date.parse('2026-05-06T10:00:00Z');
  try {
    const answer = await query(JSON.stringify({ period: 'thisWeek', queries: [{ id: 'q', measures: ['revenue', 'salesCount'] }] }));
    assert.equal(answer.status, 200);
    const { data } = answer.json as { data: { meta: { period: unknown }; results: { q: { totals: { revenue: number; salesCount: number } } } } };
    assert.deepEqual(data.meta.period, { from: '2026-05-04', to: '2026-05-10' });
    const explicit = await query(body({ to: '2026-05-10', queries: [{ id: 'q', measures: ['revenue', 'salesCount'] }] }));
    assert.deepEqual(data.results.q.totals, (explicit.json as { data: typeof data }).data.results.q.totals);
    // days and period together are a conflict
    const both = await query(body({ period: 'today' }));
    assert.equal(both.status, 422);
    assert.deepEqual((both.json as { error: { details: unknown } }).error.details, [{ field: 'period', issue: 'conflict' }]);
    // credit notes come in the same envelope
    const notes = await query(JSON.stringify({ from: '2026-05-10', to: '2026-05-10', queries: [{ id: 'd', measures: ['creditNotesAmount', 'deferredInvoicesCount'], dimensions: ['place'] }] }));
    assert.equal(notes.status, 200);
    assert.deepEqual((notes.json as { data: { results: { d: { totals: unknown } } } }).data.results.d.totals, { creditNotesAmount: 27.5, deferredInvoicesCount: 2 });
  } finally {
    clock.now = realNow;
  }
});

const STREAM = '/internal/v1/query/stream';
const open = (payload: string, ctx: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> =>
  postStream({ base, clock }, STREAM, payload, { target: STREAM, body: payload, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } }, signal);

test('POST /internal/v1/query/stream: NDJSON, progress from done 0, then one result line with the same data as /query', async () => {
  const payload = body({ from: '2026-05-01', to: '2026-06-20' });
  const response = await open(payload);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const all = await allLines(response);
  const last = all.at(-1) as { type: string; data: unknown };
  const progress = all.slice(0, -1);
  assert.equal(last.type, 'result');
  // 51 days: the first slice is 7 days (ceil(51 / 7) = 8 slices estimated at the start); the estimate follows the speed, `done` only grows
  assert.deepEqual(progress[0], { type: 'progress', done: 0, total: 8 });
  const done = progress.map((line) => line['done'] as number);
  assert.deepEqual(done, Array.from({ length: done.length }, (_, index) => index));
  assert.deepEqual(progress.at(-1), { type: 'progress', done: done.length - 1, total: done.length - 1 });
  const plain = await query(payload);
  assert.deepEqual(last.data, (plain.json as { data: unknown }).data);
  assert.ok(!JSON.stringify(all).includes('SECRET'));
});

test('the stream route refuses before the stream starts: 422, 404 of the group and of the places, 401 are plain JSON answers', async () => {
  const invalid = await open(JSON.stringify({ from: '2026-05-04', to: '2026-05-03', queries: [{ id: 'q', measures: ['nope'] }] }));
  assert.equal(invalid.status, 422);
  assert.equal(invalid.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(((await invalid.json()) as { error: { code: string } }).error.code, 'VALIDATION_ERROR');
  const group = await open(body(), { groupId: '7'.repeat(24) });
  assert.equal(group.status, 404);
  assert.equal(((await group.json()) as { error: { code: string } }).error.code, 'GROUP_NOT_FOUND');
  const places = await open(body({ places: [IDS.place1] }), { places: [IDS.place2] });
  assert.equal(places.status, 404);
  assert.equal(((await places.json()) as { error: { code: string } }).error.code, 'PLACE_NOT_FOUND');
  const unsigned = await call({ base, clock }, STREAM, { body: body(), token: false });
  assert.equal(unsigned.status, 401);
});

test('a period with no place streams 0 of 0 and an empty result', async () => {
  const empty = await allLines(await open(JSON.stringify({ from: '2026-05-04', to: '2026-05-04', places: [IDS.place1], fromTime: '10:00', toTime: '09:00', queries: [{ id: 'q', measures: ['revenue'] }] })));
  assert.deepEqual(empty.map((line) => line['type']), ['progress', 'result']);
  assert.deepEqual(empty[0], { type: 'progress', done: 0, total: 0 });
});

test('a client that leaves in the middle of the stream stops the reads', async () => {
  const controller = new AbortController();
  const response = await open(body({ from: '2025-01-01', to: '2025-12-31', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'] }] }), {}, controller.signal);
  const iterator = streamLines(response);
  assert.deepEqual((await iterator.next()).value, { type: 'progress', done: 0, total: 53 });
  controller.abort();
  await assert.rejects(iterator.next());
  // the server is fine afterwards
  assert.equal((await query(body())).status, 200);
});
