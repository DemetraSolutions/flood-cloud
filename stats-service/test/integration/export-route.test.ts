import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { createExportRoutes, EXPORT_PATH, EXPORT_STREAM_PATH } from '../../src/export/export.route.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, callBytes, createGate, lines as streamLines, postStream, receiveFile } from '../helpers/harness.ts';
import type { BytesResult } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';
import { unzip } from '../helpers/unzip.ts';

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
    ...createExportRoutes(stats.databases, {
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

const section = {
  query: 'byPlace',
  title: 'Per punto vendita',
  columns: [{ key: 'place', label: 'Punto vendita' }, { key: 'revenue', label: 'Venduto' }, { key: 'salesCount', label: 'Scontrini' }],
  chart: { kind: 'bar', measures: ['revenue'] },
};
const payload = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    format: 'csv',
    query: { from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'] }] },
    report: { title: 'Vendite', sections: [section] },
    ...overrides,
  });
const send = (url: string, body: string, ctx: Record<string, unknown> = {}): Promise<BytesResult> =>
  callBytes({ base: url, clock }, EXPORT_PATH, { body, token: { target: EXPORT_PATH, body, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } } });
const errorOf = (result: BytesResult): { code: string; message: string; details?: unknown } => (JSON.parse(result.body.toString()) as { error: { code: string; message: string; details?: unknown } }).error;

test('POST /internal/v1/export in CSV: the server recomputes the numbers and answers the file', async () => {
  const answer = await send(base, payload());
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(answer.headers.get('content-length'), String(answer.body.length));
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(answer.headers.get('content-disposition'), null);
  assert.equal(
    answer.body.toString('utf8'),
    `﻿${['"Vendite"', '"Periodo";"04/05/26–05/05/26"', '"Punti vendita";"Tutti (2)"', '"Fuso orario";"Europe/Rome"', '"Generato il 06/05/26, 12:00"', '', '"Per punto vendita"', '"Punto vendita";"Venduto";"Scontrini"', '"Roma";128,60;10', '"New York";16,00;3', '"Totale";144,60;13', ''].join('\r\n')}`,
  );
});

test('the scope, UM and the language come from the token: another scope, English', async () => {
  const scoped = await send(base, payload(), { places: [IDS.place2], lang: 'en' });
  assert.equal(scoped.status, 200);
  const text = scoped.body.toString('utf8');
  assert.match(text, /"Generated on 5\/6\/26, 6:00\sAM"\r\n/);
  assert.ok(text.includes('"New York";16.00;3\r\n"Total";16.00;3\r\n'));
  assert.ok(!text.includes('Roma'));
  const outside = await send(base, payload({ query: { places: [IDS.place1], from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'byPlace', measures: ['revenue'], dimensions: ['place'] }] }, report: { title: 'T', sections: [{ ...section, columns: [{ key: 'place', label: 'P' }], chart: undefined }] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  assert.equal(errorOf(outside).code, 'PLACE_NOT_FOUND');
});

test('the XLSX file: numeric cells, styles, the sheet name', async () => {
  const answer = await send(base, payload({ format: 'xlsx' }));
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(answer.headers.get('content-length'), String(answer.body.length));
  const parts = unzip(answer.body);
  assert.ok((parts.get('xl/workbook.xml') as Buffer).toString().includes('name="Per punto vendita"'));
  const sheet = (parts.get('xl/worksheets/sheet1.xml') as Buffer).toString();
  assert.ok(sheet.includes('<c r="B8" s="2"><v>128.6</v></c><c r="C8" s="3"><v>10</v></c>'));
  assert.ok(sheet.includes('<c r="B10" s="5"><v>144.6</v></c><c r="C10" s="6"><v>13</v></c>'));
});

test('a body that is not valid is 422 with the problems by field, nothing is read', async () => {
  const refused = await send(base, payload({ format: 'docx', query: { from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'byPlace', measures: ['revenue'], dimensions: ['place'] }], groupId: IDS.groupB }, report: { title: 'T', sections: [{ ...section, query: 'nope' }] } }));
  assert.equal(refused.status, 422);
  assert.deepEqual(errorOf(refused), {
    code: 'VALIDATION_ERROR',
    message: 'The request is not valid',
    details: [
      { field: 'format', issue: 'unknown' },
      { field: 'query.groupId', issue: 'unknown' },
    ],
  });
  const unknownQuery = await send(base, payload({ report: { title: 'T', sections: [{ ...section, query: 'nope' }] } }));
  assert.equal(unknownQuery.status, 422);
  assert.deepEqual(errorOf(unknownQuery).details, [{ field: 'report.sections.0.query', issue: 'unknownQuery' }]);
});

test('a PDF is a whole PDF document, with the chart of a section drawn as vectors', async () => {
  for (const chart of [undefined, section.chart]) {
    const answer = await send(base, payload({ format: 'pdf', report: { title: 'T', sections: [{ ...section, chart }] } }));
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get('content-type'), 'application/pdf');
    assert.equal(answer.body.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.match(answer.body.subarray(-8).toString('latin1'), /%%EOF\s*$/);
  }
});

test('at most two exports are written at the same time: the third is 503 BUSY with Retry-After, before its query', async () => {
  const held = [send(failing, payload({ format: 'pdf' })), send(failing, payload({ format: 'pdf' }))];
  // the two are inside the writer once a further request is refused
  let third: BytesResult | undefined;
  for (let attempt = 0; attempt < 200 && third?.status !== 503; attempt += 1) {
    third = await send(failing, payload({ format: 'pdf' }));
    if (third.status === 200) {
      assert.fail('the held exports must not be done');
    }
  }
  assert.equal(third?.status, 503);
  assert.equal(third?.headers.get('retry-after'), '1');
  assert.deepEqual(errorOf(third as BytesResult), { code: 'BUSY', message: 'The service is busy, retry shortly' });
  // an invalid body is refused before the slot is looked at
  assert.equal((await send(failing, payload({ format: 'nope' }))).status, 422);
  gate.open();
  assert.deepEqual((await Promise.all(held)).map((answer) => answer.status), [200, 200]);
  assert.equal((await send(failing, payload({ format: 'pdf' }))).status, 200);
});

test('a file that is too large is 503 STATS_TOO_HEAVY; another writer failure is a plain 500 without details', async () => {
  const heavy = await send(failing, payload());
  assert.equal(heavy.status, 503);
  assert.deepEqual(errorOf(heavy), { code: 'STATS_TOO_HEAVY', message: 'The request is too heavy: reduce the period or the number of places' });
  const broken = await send(failing, payload({ format: 'xlsx' }));
  assert.equal(broken.status, 500);
  assert.deepEqual(errorOf(broken), { code: 'INTERNAL_ERROR', message: 'Internal server error' });
  assert.ok(!broken.body.toString().includes('SECRET'));
});

test('an export asks for a relative period like a query: the "Periodo" line shows the days the server resolved', async () => {
  const answer = await send(base, payload({ query: { period: 'lastWeek', queries: [{ id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'] }] } }));
  assert.equal(answer.status, 200);
  const text = answer.body.toString('utf8');
  assert.ok(text.includes('"Periodo";"27/04/26–03/05/26"\r\n'));
  // the days are the ones of the first place; the rows are those of the same days given explicitly
  const explicit = await send(base, payload({ query: { from: '2026-04-27', to: '2026-05-03', queries: [{ id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'] }] } }));
  assert.equal(explicit.body.toString('utf8'), text);
  // a period and days together are refused with the field of the query
  const both = await send(base, payload({ query: { period: 'today', from: '2026-05-04', queries: [{ id: 'byPlace', measures: ['revenue'] }] } }));
  assert.equal(both.status, 422);
  assert.ok(JSON.stringify(errorOf(both).details).includes('"query.period"'));
});

const open = (url: string, body: string, ctx: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> =>
  postStream({ base: url, clock }, EXPORT_STREAM_PATH, body, { target: EXPORT_STREAM_PATH, body, ctx: { groupId: IDS.groupA, places: 'all', ...ctx } }, signal);

test('POST /internal/v1/export/stream: progress lines, then one file line whose bytes are the file of /export', async () => {
  for (const format of ['csv', 'xlsx', 'pdf']) {
    const response = await open(base, payload({ format }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
    const all = await allLines(response);
    const received = receiveFile(all);
    assert.deepEqual(received.others, [{ type: 'progress', done: 0, total: 1 }, { type: 'progress', done: 1, total: 1 }]);
    assert.deepEqual(all.map((line) => line['type']).filter((type) => type !== 'progress').slice(0, 1), ['fileStart']);
    const plain = await send(base, payload({ format }));
    assert.equal(received.contentType, plain.headers.get('content-type'));
    if (format === 'csv') {
      assert.equal(received.bytes.toString('utf8'), plain.body.toString('utf8'));
    } else {
      assert.equal(received.bytes.subarray(0, format === 'pdf' ? 5 : 2).toString('latin1'), plain.body.subarray(0, format === 'pdf' ? 5 : 2).toString('latin1'));
    }
  }
});

test('the export stream refuses before it starts (422, 404, 401) and a late failure is the last line (too large, writer failure)', async () => {
  const invalid = await open(base, payload({ format: 'docx' }));
  assert.equal(invalid.status, 422);
  assert.equal(((await invalid.json()) as { error: { code: string } }).error.code, 'VALIDATION_ERROR');
  const outside = await open(base, payload({ query: { places: [IDS.place1], from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'byPlace', measures: ['revenue', 'salesCount'], dimensions: ['place'] }] } }), { places: [IDS.place2] });
  assert.equal(outside.status, 404);
  const heavy = await allLines(await open(failing, payload()));
  assert.deepEqual(heavy.at(-1), { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'The request is too heavy: reduce the period or the number of places' } });
  const broken = await allLines(await open(failing, payload({ format: 'xlsx' })));
  assert.deepEqual(broken.at(-1), { type: 'error', error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  assert.ok(!JSON.stringify(broken).includes('SECRET'));
});

test('the slot of an export stream is held until the stream ends, shared with /export, and given back when the client leaves', async () => {
  const gated = createGate();
  const slots = await serve([
    ...createExportRoutes(stats.databases, {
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
  const body = payload();
  const first = await open(slots, body);
  const second = await open(slots, body);
  const leaving = new AbortController();
  // two streams run (each past its progress lines): a third export of any kind is 503 BUSY before its query
  const iterators = [streamLines(first), streamLines(second)];
  for (const iterator of iterators) {
    assert.equal((await iterator.next()).value?.['type'], 'progress');
  }
  const busy = await open(slots, body, {}, leaving.signal);
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '1');
  assert.equal(((await busy.json()) as { error: { code: string } }).error.code, 'BUSY');
  assert.equal((await send(slots, body)).status, 503);
  // the first client leaves: its slot is given back
  await iterators[0]?.return(undefined);
  await first.body?.cancel();
  let freed: Response | undefined;
  for (let attempt = 0; attempt < 100 && freed?.status !== 200; attempt += 1) {
    freed = await open(slots, body);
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
  // everything ended: both slots are free again
  assert.equal((await send(slots, body)).status, 200);
});
