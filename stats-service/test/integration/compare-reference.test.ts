import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { COMPARE_EXPORT_PATH, COMPARE_PATH, COMPARE_STREAM_PATH } from '../../src/compare/compare.route.ts';
import { executeCompare, prepareCompare } from '../../src/compare/compare.execute.ts';
import type { CompareResponse } from '../../src/compare/compare.execute.ts';
import { parseCompareRequest as parseCompareRequestWith } from '../../src/compare/compare.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseCompareRequest = (body: Record<string, unknown>): ReturnType<typeof parseCompareRequestWith> => parseCompareRequestWith(body, 'full');
import type { CompareResult } from '../../src/compare/compare.merge.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, callBytes, postStream } from '../helpers/harness.ts';
import type { BytesResult } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
const clock = { now: Date.parse('2026-05-05T20:00:00Z') };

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

const post = (path: string, body: string, ctx: Record<string, unknown> = {}): Promise<BytesResult> => callBytes({ base, clock }, path, { body, token: { target: path, body, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } } });
const compare = async (body: Record<string, unknown>, now = clock.now): Promise<CompareResponse> => {
  const previous = clock.now;
  clock.now = now;
  try {
    return (JSON.parse((await post(COMPARE_PATH, JSON.stringify(body))).body.toString()) as { data: CompareResponse }).data;
  } finally {
    clock.now = previous;
  }
};
const both = [IDS.place1, IDS.place2];
const TOTAL = [{ id: 'total', measures: ['revenue', 'salesCount'] }];
const revenueOf = (response: CompareResponse, side: 'a' | 'b', id = 'total'): number => (response.results[id] as CompareResult).totals['revenue']?.[side] as number;
const plainRevenue = async (body: Record<string, unknown>): Promise<number> => (await run(stats.databases, { ...body, queries: TOTAL }, context())).results['total']?.totals['revenue'] as number;

// The clock is 2026-05-05T20:00Z: Rome 22:00 on May 5 (accounting day from 03:00Z, 17 hours ago), New York 16:00 on May 5 (accounting day from 07:00Z, 13 hours ago).
// Both places therefore read the day before B (May 4) up to 2026-05-04T20:00Z. Sales of May 4 in Rome (03:00Z 2, 10:00Z 24, 18:00Z 10, 23:30Z 12.6) and of New York (05:00Z of May 5: 4).

test('A by reference: the day before B read only up to the same moment of its day, in every place on its own clock', async () => {
  const response = await compare({ a: { reference: 'previous', places: both }, b: { from: '2026-05-05', to: '2026-05-05', places: both }, queries: [...TOTAL, { id: 'byPlace', measures: ['revenue'], dimensions: ['place'] }] });
  // the same as the plain query of May 4 up to 22:00 local in Rome (the end of 21:59 included); New York has nothing before its 16:00 of May 4
  assert.equal(revenueOf(response, 'a'), 36);
  assert.equal(await plainRevenue({ from: '2026-05-04', to: '2026-05-04', toTime: '21:59', places: [IDS.place1] }), 36);
  assert.equal(await plainRevenue({ from: '2026-05-04', to: '2026-05-04', places: both }), 52.6, 'the whole day would have been 52.6 (Rome 48.6 and New York 4)');
  assert.equal(revenueOf(response, 'b'), await plainRevenue({ from: '2026-05-05', to: '2026-05-05', places: both }));
  assert.deepEqual((response.results['byPlace'] as CompareResult).rows.map((row) => [row['place'], row.presence, row.values['revenue']?.a]), [[IDS.place1, 'both', 36], [IDS.place2, 'b', 0]]);
  // what the meta says
  assert.deepEqual(response.meta.a.period, { from: '2026-05-04', to: '2026-05-04' });
  assert.equal(response.meta.a.reference, 'previous');
  assert.equal(response.meta.a.cut, '2026-05-04T20:00:00.000Z');
  assert.deepEqual(response.meta.a.range, { start: '2026-05-04T03:00:00.000Z', end: '2026-05-04T20:00:00.000Z' });
  assert.ok(!('reference' in response.meta.b) && !('cut' in response.meta.b));
  assert.deepEqual(response.meta.b.range, { start: '2026-05-05T03:00:00.000Z', end: '2026-05-06T07:00:00.000Z' });
});

test('the hours of A combine with the cut: the earlier end wins and the start is kept', async () => {
  const sideB = { from: '2026-05-05', to: '2026-05-05', places: [IDS.place1] };
  const early = await compare({ a: { reference: 'previous', places: [IDS.place1], toTime: '10:00' }, b: sideB, queries: TOTAL });
  assert.equal(revenueOf(early, 'a'), await plainRevenue({ from: '2026-05-04', to: '2026-05-04', toTime: '10:00', places: [IDS.place1] }));
  assert.equal(revenueOf(early, 'a'), 2);
  assert.equal(early.meta.a.cut, '2026-05-04T20:00:00.000Z');
  const from = await compare({ a: { reference: 'previous', places: [IDS.place1], fromTime: '12:00' }, b: sideB, queries: TOTAL });
  assert.equal(revenueOf(from, 'a'), 34);
  assert.equal(from.meta.a.range?.start, '2026-05-04T10:00:00.000Z');
  // a window that begins after the cut leaves nothing to read: no range, nothing counted, the cut still told
  const late = await compare({ a: { reference: 'previous', places: [IDS.place1], fromTime: '23:30' }, b: sideB, queries: TOTAL });
  assert.equal(revenueOf(late, 'a'), 0);
  assert.equal(late.meta.a.range, null);
  assert.equal(late.meta.a.cut, '2026-05-04T20:00:00.000Z');
});

test('no cut while the last day of B is over: the whole day of A is read', async () => {
  // the same request a day later: B (May 5) is over
  const response = await compare({ a: { reference: 'previous', places: both }, b: { from: '2026-05-05', to: '2026-05-05', places: both }, queries: TOTAL }, Date.parse('2026-05-06T20:00:00Z'));
  assert.equal(revenueOf(response, 'a'), 52.6);
  assert.ok(!('cut' in response.meta.a));
  assert.equal(response.meta.a.reference, 'previous');
  // a relative B in the past is the same: last week of 2026-05-06 is April 27 to May 3, A the seven days before it
  const relative = await compare({ a: { reference: 'previous', places: both }, b: { period: 'lastWeek', places: both }, queries: TOTAL }, Date.parse('2026-05-06T20:00:00Z'));
  assert.deepEqual(relative.meta.a.period, { from: '2026-04-20', to: '2026-04-26' });
  assert.ok(!('cut' in relative.meta.a));
  // this week reaches only the day in progress: Tuesday May 12 is the second day, so A is Monday and Tuesday of the week before, the Tuesday read up to the same moment
  const week = await compare({ a: { reference: 'previous', places: [IDS.place1] }, b: { period: 'thisWeek', places: [IDS.place1] }, queries: TOTAL }, Date.parse('2026-05-12T12:00:00Z'));
  assert.deepEqual(week.meta.a.period, { from: '2026-05-04', to: '2026-05-05' });
  assert.equal(week.meta.a.cut, '2026-05-05T12:00:00.000Z');
  assert.equal(revenueOf(week, 'a'), await plainRevenue({ from: '2026-05-04', to: '2026-05-05', toTime: '13:59', places: [IDS.place1] }));
  // B itself is read whole
  assert.deepEqual(week.meta.b.period, { from: '2026-05-11', to: '2026-05-17' });
});

test('B relative to the day in progress: A is the day a week before, cut at the same moment, per place', async () => {
  // today 2026-05-12 (Tuesday) 12:00Z is 14:00 in Rome: the day began at 03:00Z, 9 hours ago; 2026-05-05 is read up to 12:00Z
  const now = Date.parse('2026-05-12T12:00:00Z');
  const response = await compare({ a: { reference: 'previous', places: [IDS.place1] }, b: { period: 'today', places: [IDS.place1] }, queries: TOTAL }, now);
  assert.deepEqual(response.meta.a.period, { from: '2026-05-05', to: '2026-05-05' });
  assert.equal(response.meta.a.cut, '2026-05-05T12:00:00.000Z');
  assert.equal(revenueOf(response, 'a'), await plainRevenue({ from: '2026-05-05', to: '2026-05-05', toTime: '13:59', places: [IDS.place1] }));
  assert.equal(revenueOf(response, 'b'), 0);
});

test('a period of days: only the last day is cut, the slices of any size give the same numbers as the plain query', async () => {
  // B ends on the day in progress (2026-05-20, 14:00 in Rome, 9 hours into the day): A is the ten days before 2026-05-11, the last one (May 10) read up to 12:00Z
  const now = Date.parse('2026-05-20T12:00:00Z');
  const body = { a: { reference: 'previous', places: [IDS.place1] }, b: { from: '2026-05-11', to: '2026-05-20', places: [IDS.place1] }, queries: [...TOTAL, { id: 'days', measures: ['revenue'], dimensions: ['day'] }] };
  const request = parseCompareRequest(body);
  const input = { databases: stats.databases, context: context(), request, maxTimeMs: 60_000, signal: new AbortController().signal, now: () => now };
  const single = await executeCompare({ ...input, sliceDays: 100 });
  assert.deepEqual(single.meta.a.period, { from: '2026-05-01', to: '2026-05-10' });
  assert.equal(single.meta.a.cut, '2026-05-10T12:00:00.000Z');
  assert.equal(revenueOf(single, 'a'), await plainRevenue({ from: '2026-05-01', to: '2026-05-10', toTime: '13:59', places: [IDS.place1] }));
  assert.ok(revenueOf(single, 'a') < (await plainRevenue({ from: '2026-05-01', to: '2026-05-10', places: [IDS.place1] })));
  for (const sliceDays of [1, 2, 3, 7]) {
    assert.deepEqual(await (await prepareCompare({ ...input, sliceDays })).run(), single, `slices of ${String(sliceDays)} days`);
  }
  // and the adaptive slices
  assert.deepEqual(await executeCompare(input), single);
});

test('previousYear: a single day goes back 364 days, a period keeps its dates; the weeks and months are aligned by position', async () => {
  const day = await compare({ a: { reference: 'previousYear', places: both }, b: { from: '2026-05-05', to: '2026-05-05', places: both }, queries: TOTAL }, Date.parse('2026-05-06T20:00:00Z'));
  assert.deepEqual(day.meta.a.period, { from: '2025-05-06', to: '2025-05-06' });
  assert.equal(day.meta.a.reference, 'previousYear');
  const month = await compare({ a: { reference: 'previousYear', places: both }, b: { period: 'thisMonth', places: both }, queries: [{ id: 'm', measures: ['revenue'], dimensions: ['month'] }, { id: 'w', measures: ['revenue'], dimensions: ['week'] }] }, Date.parse('2026-05-06T20:00:00Z'));
  // this month reached the 6th: the same dates a year before, the 6th read up to the same moment
  assert.deepEqual(month.meta.a.period, { from: '2025-05-01', to: '2025-05-06' });
  assert.equal(month.meta.a.cut, '2025-05-06T20:00:00.000Z');
  assert.deepEqual(month.meta.b.period, { from: '2026-05-01', to: '2026-05-31' });
  assert.deepEqual((month.results['m'] as CompareResult).rows.map((row) => [row['monthIndex'], row['monthA'], row['monthB'], row.presence]), [[1, null, '2026-05', 'b']]);
  assert.deepEqual((month.results['w'] as CompareResult).rows.map((row) => [row['weekIndex'], row['weekA'], row['weekB']]), [[1, null, '2026-04-27'], [2, null, '2026-05-04']]);
  // the weeks of two periods that exist on both sides
  const weeks = await compare({ a: { from: '2026-05-04', to: '2026-05-17' }, b: { from: '2026-05-04', to: '2026-06-16' }, queries: [{ id: 'w', measures: ['revenue'], dimensions: ['week'] }] });
  assert.deepEqual((weeks.results['w'] as CompareResult).rows.map((row) => [row['weekIndex'], row['weekA'], row['weekB'], row.presence]), [[1, '2026-05-04', '2026-05-04', 'both'], [7, null, '2026-06-15', 'b']]);
});

test('the contract over HTTP: the stream, the export, the refusals', async () => {
  const body = JSON.stringify({ a: { reference: 'previous', places: both }, b: { from: '2026-05-05', to: '2026-05-05', places: both }, queries: [...TOTAL, { id: 'w', measures: ['revenue'], dimensions: ['week'] }] });
  const streamed = await allLines(await postStream({ base, clock }, COMPARE_STREAM_PATH, body, { target: COMPARE_STREAM_PATH, body, ctx: { groupId: IDS.groupA, places: 'all' } }));
  const last = streamed.at(-1) as { type: string; data: CompareResponse };
  assert.equal(last.type, 'result');
  assert.equal(last.data.meta.a.cut, '2026-05-04T20:00:00.000Z');
  assert.deepEqual(last.data.results, (await compare(JSON.parse(body) as Record<string, unknown>)).results);
  const file = await post(COMPARE_EXPORT_PATH, JSON.stringify({ format: 'csv', query: JSON.parse(body) as Record<string, unknown> }));
  assert.equal(file.status, 200);
  const text = file.body.toString('utf8');
  assert.ok(text.includes('"week";"weekA";"weekB";"revenue (A)"'));
  assert.ok(text.includes('"A · Periodo";"04/05/26–04/05/26"'));
  const refusal = async (a: Record<string, unknown>, b: Record<string, unknown> = { period: 'today' }): Promise<{ status: number; details: unknown }> => {
    const answer = await post(COMPARE_PATH, JSON.stringify({ a, b, queries: TOTAL }));
    return { status: answer.status, details: (JSON.parse(answer.body.toString()) as { error: { details: unknown } }).error.details };
  };
  assert.deepEqual(await refusal({ reference: 'previous', period: 'today' }), { status: 422, details: [{ field: 'a.reference', issue: 'conflict' }] });
  assert.deepEqual(await refusal({ reference: 'yesterday' }), { status: 422, details: [{ field: 'a.reference', issue: 'unknown' }] });
  assert.deepEqual(await refusal({ reference: 'previous' }, { period: 'today', reference: 'previous' }), { status: 422, details: [{ field: 'b.reference', issue: 'unknown' }] });
  // the places of A are checked against the scope of the token as ever
  const outside = await post(COMPARE_PATH, JSON.stringify({ a: { reference: 'previous', places: [IDS.place1] }, b: { period: 'today' }, queries: TOTAL }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
});
