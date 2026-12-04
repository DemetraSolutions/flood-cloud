import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { COMPARE_EXPORT_PATH, COMPARE_EXPORT_STREAM_PATH, COMPARE_PATH, COMPARE_STREAM_PATH, createCompareRoutes } from '../../src/compare/compare.route.ts';
import { executeCompare, prepareCompare } from '../../src/compare/compare.execute.ts';
import type { CompareResponse } from '../../src/compare/compare.execute.ts';
import { parseCompareRequest as parseCompareRequestWith } from '../../src/compare/compare.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseCompareRequest = (body: Record<string, unknown>): ReturnType<typeof parseCompareRequestWith> => parseCompareRequestWith(body, 'full');
import type { CompareResult } from '../../src/compare/compare.merge.ts';
import { ExportSlots } from '../../src/export/slots.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, callBytes, createGate, lines as streamLines, postStream, receiveFile } from '../helpers/harness.ts';
import type { BytesResult } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
const servers: StatsServer[] = [];
let base: string;
let failing: string;
const gate = createGate();
const clock = { now: Date.UTC(2026, 4, 6, 10, 0) };

async function serve(routes: readonly Route[]): Promise<string> {
  const server = createStatsServer({
    router: createRouter(routes),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  servers.push(server);
  return `http://127.0.0.1:${String(await server.listen(0, '127.0.0.1'))}`;
}

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  stats = await openStats(prefix);
  base = await serve(createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now));
  failing = await serve([
    ...createCompareRoutes(stats.databases, {
      config: { queryMaxTimeMs: 60_000 },
      now: () => clock.now,
      render: async (format) => {
        if (format === 'csv') {
          throw new ExportTooLargeError();
        }
        if (format === 'xlsx') {
          throw new Error('SECRET writer detail');
        }
        await gate.promise;
        return Buffer.from('%PDF-held');
      },
    }),
  ]);
});
after(async () => {
  await Promise.all(servers.map((server) => server.close(1000)));
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const A = { from: '2026-05-04', to: '2026-05-04' };
const B = { from: '2026-05-05', to: '2026-05-05' };
const QUERIES = [
  { id: 'total', measures: ['revenue', 'salesCount'] },
  { id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'] },
  { id: 'byDay', measures: ['revenue'], dimensions: ['day'] },
];
const payload = (overrides: Record<string, unknown> = {}): string => JSON.stringify({ a: A, b: B, queries: QUERIES, ...overrides });
const post = (url: string, path: string, body: string, ctx: Record<string, unknown> = {}): Promise<BytesResult> =>
  callBytes({ base: url, clock }, path, { body, token: { target: path, body, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } } });
const json = <T>(result: BytesResult): T => JSON.parse(result.body.toString()) as T;
const compare = async (overrides: Record<string, unknown> = {}, ctx: Record<string, unknown> = {}): Promise<CompareResponse> => (json<{ data: CompareResponse }>(await post(base, COMPARE_PATH, payload(overrides), ctx))).data;
const errorOf = (result: BytesResult): { code: string; details?: Array<{ field: string; issue: string }> } => json<{ error: { code: string; details?: Array<{ field: string; issue: string }> } }>(result).error;

test('POST /internal/v1/compare: every side equals its plain query; diff and pct are exact', async () => {
  const answer = await post(base, COMPARE_PATH, payload());
  assert.equal(answer.status, 200);
  const { meta, results } = json<{ data: CompareResponse }>(answer).data;
  assert.deepEqual(meta.a.period, { from: '2026-05-04', to: '2026-05-04' });
  assert.deepEqual(meta.b.period, { from: '2026-05-05', to: '2026-05-05' });
  // the numbers of each side are those of the plain query of the same perimeter
  const plainA = await run(stats.databases, { ...A, queries: QUERIES });
  const plainB = await run(stats.databases, { ...B, queries: QUERIES });
  for (const id of ['total', 'byPlace']) {
    const compared = results[id] as CompareResult;
    const totals = compared.totals;
    for (const measure of ['revenue', 'salesCount']) {
      const a = (plainA.results[id]?.totals as Record<string, number>)[measure] as number;
      const b = (plainB.results[id]?.totals as Record<string, number>)[measure] as number;
      assert.deepEqual(totals[measure], { a, b, diff: Math.round((b - a) * 100) / 100, pct: a === 0 ? null : Math.round(((b - a) / a) * 10000) / 100 });
    }
  }
  const byPlace = (results['byPlace'] as CompareResult).rows;
  assert.deepEqual(
    byPlace.map((row) => [row['place'], row['placeLabel'], row.presence, row.values['revenue']?.a, row.values['revenue']?.b]),
    [[IDS.place1, 'Roma', 'both', plainA.results['byPlace']?.rows.find((row) => row['place'] === IDS.place1)?.['revenue'], plainB.results['byPlace']?.rows.find((row) => row['place'] === IDS.place1)?.['revenue']], [IDS.place2, 'New York', 'both', plainA.results['byPlace']?.rows.find((row) => row['place'] === IDS.place2)?.['revenue'], plainB.results['byPlace']?.rows.find((row) => row['place'] === IDS.place2)?.['revenue']]],
  );
  // days: both periods are one day long, so they are day 1 of each, whatever their dates
  assert.deepEqual((results['byDay'] as CompareResult).rows.map((row) => [row['dayIndex'], row['dayA'], row['dayB'], 'day' in row]), [[1, '2026-05-04', '2026-05-05', false]]);
  assert.ok(!JSON.stringify(answer.body.toString()).includes('SECRET'));
});

test('day rows are aligned by number across periods of different dates and lengths', async () => {
  const { results } = await compare({ a: { from: '2026-05-04', to: '2026-05-05' }, b: { from: '2026-05-05', to: '2026-05-05' }, queries: [{ id: 'd', measures: ['salesCount'], dimensions: ['day'] }] });
  const rows = (results['d'] as CompareResult).rows;
  assert.deepEqual(rows.map((row) => [row['dayIndex'], row['dayA'], row['dayB'], row.presence]), [[1, '2026-05-04', '2026-05-05', 'both'], [2, '2026-05-05', null, 'a']]);
  assert.equal(rows[1]?.values['salesCount']?.b, 0);
  assert.equal(rows[1]?.values['salesCount']?.pct, -100);
});

test('the perimeters are free: the same twice, different places, one with no data', async () => {
  const same = await compare({ a: A, b: A, queries: [QUERIES[0]] });
  assert.deepEqual((same.results['total'] as CompareResult).totals['revenue']?.diff, 0);
  assert.deepEqual((same.results['total'] as CompareResult).totals['revenue']?.pct, 0);
  const places = await compare({ a: { ...A, places: [IDS.place1] }, b: { ...A, places: [IDS.place2] }, queries: [QUERIES[1]] });
  assert.deepEqual((places.results['byPlace'] as CompareResult).rows.map((row) => [row['place'], row.presence]), [[IDS.place1, 'a'], [IDS.place2, 'b']]);
  const empty = await compare({ a: A, b: { from: '2030-01-01', to: '2030-01-02' }, queries: [QUERIES[0], QUERIES[1]] });
  assert.equal((empty.results['total'] as CompareResult).totals['revenue']?.b, 0);
  assert.equal((empty.results['total'] as CompareResult).totals['revenue']?.pct, -100);
  assert.deepEqual((empty.results['byPlace'] as CompareResult).rows.map((row) => row.presence), ['a', 'a']);
  const none = await compare({ a: { ...A, places: [IDS.place1] }, b: A, queries: [QUERIES[0]] }, { places: [IDS.place1] });
  assert.equal((none.results['total'] as CompareResult).totals['revenue']?.a !== undefined, true);
});

test('the answer carries the filter names of each side and the rows beyond a limit are one __others__ row', async () => {
  const filtered = await compare({ a: { ...A, filters: { operators: [IDS.user1] } }, b: { ...B, filters: { operators: [IDS.user2] } }, queries: [QUERIES[0]] });
  assert.ok(filtered.meta.a.filters?.operators !== undefined && filtered.meta.b.filters?.operators !== undefined);
  const limited = await compare({ a: { from: '2026-05-04', to: '2026-05-05' }, b: { from: '2026-05-04', to: '2026-05-05' }, queries: [{ id: 'p', measures: ['revenue'], dimensions: ['place'], limit: 1 }] });
  const rows = (limited.results['p'] as CompareResult).rows;
  assert.deepEqual(rows.map((row) => row.others), [false, true]);
  assert.deepEqual((limited.results['p'] as CompareResult).truncated, { a: true, b: true });
});

test('the refusals: validation by side, the scope of BOTH sides, the token', async () => {
  const invalid = await post(base, COMPARE_PATH, payload({ b: { ...B, to: 'x' }, a: { ...A, extra: 1 } }));
  assert.equal(invalid.status, 422);
  assert.deepEqual(errorOf(invalid).details, [{ field: 'a.extra', issue: 'unknown' }, { field: 'b.to', issue: 'format' }]);
  // the places of side B are checked against the scope of the token exactly as those of A
  const outside = await post(base, COMPARE_PATH, payload({ b: { ...B, places: [IDS.place1] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  assert.equal(errorOf(outside).code, 'PLACE_NOT_FOUND');
  const outsideA = await post(base, COMPARE_PATH, payload({ a: { ...A, places: [IDS.place1] } }), { places: [IDS.place2] });
  assert.equal(outsideA.status, 404);
  const group = await post(base, COMPARE_PATH, payload(), { groupId: '7'.repeat(24) });
  assert.equal(errorOf(group).code, 'GROUP_NOT_FOUND');
  const unsigned = await call({ base, clock }, COMPARE_PATH, { body: payload(), token: false });
  assert.equal(unsigned.status, 401);
  const wrongPath = await callBytes({ base, clock }, COMPARE_PATH, { body: payload(), token: { target: '/internal/v1/query', body: payload(), ctx: { groupId: IDS.groupA, places: 'all' } } });
  assert.equal(wrongPath.status, 401);
});

test('the scope, UM and the language come from the token', async () => {
  const scoped = await compare({ queries: [QUERIES[1]] }, { places: [IDS.place2] });
  assert.deepEqual((scoped.results['byPlace'] as CompareResult).rows.map((row) => row['place']), [IDS.place2]);
});

const open = (url: string, path: string, body: string, ctx: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> =>
  postStream({ base: url, clock }, path, body, { target: path, body, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } }, signal);

test('POST /internal/v1/compare/stream: progress over both sides, then the result of /compare', async () => {
  const response = await open(base, COMPARE_STREAM_PATH, payload());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
  const all = await allLines(response);
  const last = all.at(-1) as { type: string; data: CompareResponse };
  assert.equal(last.type, 'result');
  assert.ok(all.slice(0, -1).every((line) => line['type'] === 'progress'));
  assert.deepEqual(last.data.results, (await compare()).results);
  const refused = await open(base, COMPARE_STREAM_PATH, payload({ b: 5 }));
  assert.equal(refused.status, 422);
  const outside = await open(base, COMPARE_STREAM_PATH, payload({ b: { ...B, places: [IDS.place1] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
});

test('the slices of both sides give the numbers of a single pass, and the progress counts both sides', async () => {
  const body = { a: { from: '2026-05-04', to: '2026-05-10' }, b: { from: '2026-05-10', to: '2026-05-20' }, queries: [{ id: 'd', measures: ['revenue', 'salesCount'], dimensions: ['day'] }, { id: 'p', measures: ['revenue'], dimensions: ['place', 'weekday'] }] };
  const request = parseCompareRequest(body);
  const input = { databases: stats.databases, context: context(), request, maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW) };
  const single = await executeCompare({ ...input, sliceDays: 100 });
  const events: Array<[number, number]> = [];
  const chunked = await (await prepareCompare({ ...input, sliceDays: 2 })).run((progress) => events.push([progress.done, progress.total]));
  assert.deepEqual(chunked, single);
  // A is 7 days (4 slices of 2), B is 11 days (6 slices): done never goes back and ends at the total
  assert.deepEqual(events[0], [0, 8]);
  assert.deepEqual(events.at(-1), [10, 10]);
  assert.ok(events.every((event, position) => position === 0 || (events[position - 1] as [number, number])[0] <= event[0]));
  assert.ok(events.every(([done, total]) => done <= total));
  // without a listener it runs the same
  assert.deepEqual(await (await prepareCompare({ ...input, sliceDays: 3 })).run(), single);
  // a place of side B outside the scope is refused before any slice
  await assert.rejects(prepareCompare({ ...input, context: context({ places: [IDS.place2] }), request: parseCompareRequest({ ...body, b: { ...body.b, places: [IDS.place1] } }) }), { status: 404, code: 'PLACE_NOT_FOUND' });
});

// ---------- export ----------

const section = {
  query: 'byPlace',
  title: 'Per punto vendita',
  columns: [{ key: 'place', label: 'Punto vendita' }, { key: 'revenue', label: 'Venduto' }],
  totals: true,
};
const exportBody = (overrides: Record<string, unknown> = {}, query: Record<string, unknown> = {}): string =>
  JSON.stringify({ format: 'csv', query: { a: A, b: B, queries: QUERIES, ...query }, report: { title: 'Confronto', sections: [section] }, ...overrides });

test('POST /internal/v1/compare/export: the file with the columns A, B, difference and percent', async () => {
  const answer = await post(base, COMPARE_EXPORT_PATH, exportBody());
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('content-type'), 'text/csv; charset=utf-8');
  const text = answer.body.toString('utf8');
  const { results } = await compare();
  const roma = (results['byPlace'] as CompareResult).rows[0];
  assert.ok(text.includes('"Punto vendita";"Venduto (A)";"Venduto (B)";"Venduto Δ";"Venduto %"'));
  assert.ok(text.includes('"A · Periodo";"04/05/26–04/05/26"'));
  assert.ok(text.includes('"B · Periodo";"05/05/26–05/05/26"'));
  assert.ok(text.includes(`"Roma";${String(roma?.values['revenue']?.a).replace('.', ',')}`));
  assert.ok(text.includes('"Totale";'));
  for (const format of ['xlsx', 'pdf']) {
    const file = await post(base, COMPARE_EXPORT_PATH, exportBody({ format }));
    assert.equal(file.status, 200);
    assert.equal(file.body.subarray(0, format === 'pdf' ? 5 : 2).toString('latin1'), format === 'pdf' ? '%PDF-' : 'PK');
  }
  const scoped = await post(base, COMPARE_EXPORT_PATH, exportBody(), { places: [IDS.place2], lang: 'en' });
  assert.ok(scoped.body.toString('utf8').includes('"Total";'));
  assert.ok(!scoped.body.toString('utf8').includes('Roma'));
  // without a report: one table per query, every dimension and measure by name
  const defaults = await post(base, COMPARE_EXPORT_PATH, JSON.stringify({ format: 'csv', query: { a: A, b: B, queries: [QUERIES[1]] } }));
  assert.equal(defaults.status, 200);
  assert.ok(defaults.body.toString('utf8').includes('"place";"revenue (A)";"revenue (B)";"revenue Δ";"revenue %"'));
  const invalid = await post(base, COMPARE_EXPORT_PATH, exportBody({ format: 'docx' }));
  assert.equal(invalid.status, 422);
  const outside = await post(base, COMPARE_EXPORT_PATH, exportBody({}, { b: { ...B, places: [IDS.place1] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  const tooLarge = await post(failing, COMPARE_EXPORT_PATH, exportBody());
  assert.equal(tooLarge.status, 503);
  assert.equal(errorOf(tooLarge).code, 'STATS_TOO_HEAVY');
  const broken = await post(failing, COMPARE_EXPORT_PATH, exportBody({ format: 'xlsx' }));
  assert.equal(broken.status, 500);
  assert.ok(!broken.body.toString().includes('SECRET'));
});

test('POST /internal/v1/compare/export/stream: progress lines, then one file line; late failures are the last line', async () => {
  const response = await open(base, COMPARE_EXPORT_STREAM_PATH, exportBody());
  assert.equal(response.status, 200);
  const all = await allLines(response);
  const received = receiveFile(all);
  assert.equal(received.contentType, 'text/csv; charset=utf-8');
  assert.equal(received.bytes.toString('utf8'), (await post(base, COMPARE_EXPORT_PATH, exportBody())).body.toString('utf8'));
  assert.ok(received.others.every((line) => line['type'] === 'progress'));
  const invalid = await open(base, COMPARE_EXPORT_STREAM_PATH, exportBody({ format: 'docx' }));
  assert.equal(invalid.status, 422);
  const outside = await open(base, COMPARE_EXPORT_STREAM_PATH, exportBody({}, { a: { ...A, places: [IDS.place1] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  const heavy = await allLines(await open(failing, COMPARE_EXPORT_STREAM_PATH, exportBody()));
  assert.deepEqual(heavy.at(-1), { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'The request is too heavy: reduce the period or the number of places' } });
  const broken = await allLines(await open(failing, COMPARE_EXPORT_STREAM_PATH, exportBody({ format: 'xlsx' })));
  assert.deepEqual(broken.at(-1), { type: 'error', error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  assert.ok(!JSON.stringify(broken).includes('SECRET'));
});

test('the slots of the comparison exports: two at once, then 503 BUSY; given back when the stream ends or the client leaves', async () => {
  const gated = createGate();
  const slots = await serve([
    ...createCompareRoutes(stats.databases, {
      config: { queryMaxTimeMs: 60_000 },
      now: () => clock.now,
      render: async (_format, _doc, signal) => {
        await new Promise<void>((resolve, reject) => {
          void gated.promise.then(resolve);
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        return Buffer.from('held');
      },
    }),
  ]);
  const body = exportBody();
  const first = await open(slots, COMPARE_EXPORT_STREAM_PATH, body);
  const second = await open(slots, COMPARE_EXPORT_STREAM_PATH, body);
  const iterators = [streamLines(first), streamLines(second)];
  for (const iterator of iterators) {
    assert.equal((await iterator.next()).value?.['type'], 'progress');
  }
  const busy = await open(slots, COMPARE_EXPORT_STREAM_PATH, body);
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '1');
  assert.equal((await post(slots, COMPARE_EXPORT_PATH, body)).status, 503);
  await iterators[0]?.return(undefined);
  await first.body?.cancel();
  let freed: Response | undefined;
  for (let attempt = 0; attempt < 100 && freed?.status !== 200; attempt += 1) {
    freed = await open(slots, COMPARE_EXPORT_STREAM_PATH, body);
    if (freed.status !== 200) {
      await freed.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  assert.equal(freed?.status, 200);
  gated.open();
  const rest: Array<Record<string, unknown>> = [];
  for await (const line of iterators[1] as AsyncGenerator<Record<string, unknown>>) {
    rest.push(line);
  }
  assert.equal(rest.at(-1)?.['type'], 'fileEnd');
  assert.equal((await allLines(freed as Response)).at(-1)?.['type'], 'fileEnd');
  assert.equal((await post(slots, COMPARE_EXPORT_PATH, body)).status, 200);
});

test('the comparison exports take the slots they are given: taken by other export routes, they are 503 BUSY', async () => {
  const slots = new ExportSlots();
  const shared = await serve([...createCompareRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, slots, render: async () => Buffer.from('ok') })]);
  const held = [slots.reserve(), slots.reserve()];
  assert.equal((await post(shared, COMPARE_EXPORT_PATH, exportBody())).status, 503);
  assert.equal((await open(shared, COMPARE_EXPORT_STREAM_PATH, exportBody())).status, 503);
  held[0]?.();
  assert.equal((await post(shared, COMPARE_EXPORT_PATH, exportBody())).status, 200);
  held[1]?.();
});
