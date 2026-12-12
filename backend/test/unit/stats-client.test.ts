import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey } from 'node:crypto';
import { AppError } from '../../src/shared/http/errors.ts';
import { createStatsClient, STATS_EXPORT_CONTENT_TYPES, STATS_EXPORT_STREAM_PATH, STATS_MAX_RESPONSE_BYTES, STATS_QUERY_STREAM_PATH, STATS_STREAM_MAX_BYTES, STATS_EXPORT_STREAM_MAX_BYTES, STATS_FILE_CHUNK_MAX_LINE, STATS_ASSEMBLED_FILE_MAX_BYTES, STATS_GUIDES_PATH, statsStreamPath } from '../../src/modules/stats/stats-client.ts';
import type { StatsClient, StatsExportFormat, StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import { createStatsTokenSigner } from '../../src/modules/stats/stats-token.ts';
import type { StatsTokenContext } from '../../src/modules/stats/stats-token.ts';
import { memoryLogger } from '../helpers/app.ts';
import { startFakeStats } from '../helpers/fake-stats.ts';
import type { FakeStats } from '../helpers/fake-stats.ts';

let fake: FakeStats;
const ID = (n: number): string => n.toString(16).padStart(24, '0');
const context: StatsTokenContext = { groupId: ID(1), cluster: 'cluster0', actor: { kind: 'user', id: ID(2), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' };
const BODY = { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'q', measures: ['revenue'] }] };

before(async () => {
  fake = await startFakeStats();
});
after(async () => {
  await fake.close();
});

const clientOf = (overrides: { timeoutMs?: number; fetch?: typeof fetch; baseUrl?: string } = {}) => {
  const logs = memoryLogger();
  const client = createStatsClient({
    baseUrl: overrides.baseUrl ?? fake.url,
    timeoutMs: overrides.timeoutMs ?? 5000,
    signer: createStatsTokenSigner({ privateKey: createPrivateKey(fake.privateKeyPem), keyId: fake.keyId, now: Date.now }),
    logger: logs.logger,
    ...(overrides.fetch === undefined ? {} : { fetch: overrides.fetch }),
  });
  return { client, logs };
};
const ask = (client: StatsClient, signal: AbortSignal = new AbortController().signal) => client.query({ context, body: BODY, signal });
const failure = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof AppError, String(error));
    return error;
  }
  return assert.fail('expected an AppError');
};

describe('the client of the statistics service', () => {
  it('sends the query with a token the real verifier accepts, bound to the exact body, and returns the data', async () => {
    fake.seen.length = 0;
    fake.reply({ json: { data: { results: [1, 2] } } });
    const { client } = clientOf();
    assert.deepEqual(await ask(client), { results: [1, 2] });
    const request = fake.seen[0]!;
    assert.equal(request.rejected, null);
    assert.deepEqual([request.method, request.target, request.headers['content-type']], ['POST', STATS_QUERY_STREAM_PATH, 'application/json']);
    assert.match(request.headers.authorization ?? '', /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.equal(request.rawBody, JSON.stringify(BODY));
    assert.deepEqual(request.context, { ...context, crm: null });
  });

  it('passes on the closed set of errors of the service, with its message and details and never its headers', async () => {
    const details = [{ field: 'queries.0.measures', issue: 'unknown' }, { field: 'x'.repeat(300), issue: 'y'.repeat(300) }, { field: 1, issue: 'bad' }, 'junk'];
    const cases: Array<[number, unknown, string, number]> = [
      [422, { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details } }, 'VALIDATION_ERROR', 422],
      [404, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } }, 'NOT_FOUND', 404],
      [404, { error: { code: 'GROUP_NOT_FOUND', message: 'Group not found' } }, 'NOT_FOUND', 404],
      [503, { error: { code: 'STATS_TOO_HEAVY', message: 'Reduce the period' } }, 'STATS_TOO_HEAVY', 503],
      [503, { error: { code: 'BUSY', message: 'Busy' } }, 'BUSY', 503],
      [503, { error: { code: 'CLUSTER_UNAVAILABLE', message: 'Not reachable' } }, 'STATS_UNAVAILABLE', 503],
      [504, { error: { code: 'TIMEOUT', message: 'Too long' } }, 'STATS_TIMEOUT', 504],
    ];
    for (const [status, json, code, expected] of cases) {
      fake.reply({ status, json });
      const error = await failure(ask(clientOf().client));
      assert.deepEqual([error.code, error.status], [code, expected], code);
      if (code === 'NOT_FOUND') {
        // a 404 never carries the service's text: it says nothing of what was not found
        assert.equal(error.message, new AppError('NOT_FOUND').message);
      }
      assert.equal(error.headers['x-internal-secret'], undefined);
    }
    fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details } } });
    const validation = await failure(ask(clientOf().client));
    assert.equal(validation.message, 'The request is not valid');
    assert.deepEqual(validation.details, [{ field: 'queries.0.measures', issue: 'unknown' }, { field: 'x'.repeat(200), issue: 'y'.repeat(200) }]);
    // A busy service is retried shortly, with a header the backend writes itself.
    fake.reply({ status: 503, json: { error: { code: 'BUSY', message: 'Busy' } }, headers: { 'retry-after': '99' } });
    assert.deepEqual((await failure(ask(clientOf().client))).headers, { 'Retry-After': '1' });
    // The details of a validation error are never invented, and a message that is not text falls back to the generic one.
    fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 5, details: 'nope' } } });
    const bare = await failure(ask(clientOf().client));
    assert.deepEqual([bare.message, bare.details], ['Invalid request', undefined]);
  });

  it('turns everything else into a bare 502 and logs the kind, never the text of the service', async () => {
    const cases: Array<[number, string | undefined, unknown]> = [
      [401, undefined, { error: { code: 'UNAUTHORIZED', message: 'Authentication required SECRET-DETAIL' } }],
      [500, undefined, { error: { code: 'INTERNAL_ERROR', message: 'SECRET-DETAIL' } }],
      [404, undefined, { error: { code: 'NOT_FOUND', message: 'SECRET-DETAIL' } }],
      [422, undefined, { error: { code: 'PLACE_NOT_FOUND', message: 'SECRET-DETAIL' } }],
      [400, undefined, { nothing: 'SECRET-DETAIL' }],
      [500, undefined, []],
      [200, undefined, { notData: 'SECRET-DETAIL' }],
      [200, undefined, []],
      [200, 'SECRET-DETAIL is not json', undefined],
    ];
    for (const [status, text, json] of cases) {
      fake.reply({ status, ...(text === undefined ? { json } : { text }) });
      const { client, logs } = clientOf();
      const error = await failure(ask(client));
      assert.deepEqual([error.code, error.status, error.message], ['PROVIDER_ERROR', 502, 'The provider could not complete the request'], `${String(status)} ${JSON.stringify(json)}`);
      assert.equal(logs.events.length, 1);
      assert.equal(logs.events[0]!['msg'], 'the statistics service failed');
      assert.equal(logs.lines.join('').includes('SECRET-DETAIL'), false);
      assert.equal(logs.lines.join('').includes('Bearer'), false);
    }
  });

  it('answers 504 when the service takes longer than the time limit, 502 when it is unreachable and when the client leaves, and does not follow a redirect', async () => {
    fake.reply({ hang: true });
    const slow = clientOf({ timeoutMs: 100 });
    const timeout = await failure(ask(slow.client));
    assert.deepEqual([timeout.code, timeout.status], ['STATS_TIMEOUT', 504]);
    assert.equal(slow.logs.events[0]!['msg'], 'the statistics service did not answer in time');

    const unreachable = clientOf({ baseUrl: 'http://127.0.0.1:1' });
    const refused = await failure(ask(unreachable.client));
    assert.deepEqual([refused.code, refused.status], ['PROVIDER_ERROR', 502]);
    assert.equal(unreachable.logs.events[0]!['reason'], 'the service is unreachable');

    fake.reply({ hang: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const before = fake.aborted();
    const leaving = new AbortController();
    const gone = clientOf();
    const pending = failure(ask(gone.client, leaving.signal));
    setTimeout(() => leaving.abort(), 50);
    assert.equal((await pending).code, 'PROVIDER_ERROR');
    assert.equal(gone.logs.events[0]!['reason'], 'the client closed the connection');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(fake.aborted(), before + 1, 'the service saw the connection closed');

    fake.reply({ redirectTo: 'http://127.0.0.1:1/elsewhere' });
    fake.seen.length = 0;
    assert.equal((await failure(ask(clientOf().client))).code, 'PROVIDER_ERROR');
    assert.equal(fake.seen.length, 1, 'the redirect was not followed');
  });

  it('reads at most the cap of an answer, and an answer with no body is not data', async () => {
    const huge = new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new Uint8Array(STATS_MAX_RESPONSE_BYTES)); controller.enqueue(new Uint8Array(1)); controller.close(); } }), { status: 500, headers: { 'content-type': 'application/json' } });
    const big = clientOf({ fetch: () => Promise.resolve(huge) });
    assert.equal((await failure(ask(big.client))).code, 'PROVIDER_ERROR');
    assert.equal(big.logs.events[0]!['reason'], 'the answer is too large');
    const empty = clientOf({ fetch: () => Promise.resolve(new Response(null, { status: 204 })) });
    assert.equal((await failure(ask(empty.client))).code, 'PROVIDER_ERROR');
    assert.equal(empty.logs.events[0]!['reason'], 'the answer is not JSON');
  });
});

const REPORT = { title: 'T', sections: [] };
const EXPORT_BODY = { format: 'csv', query: BODY, report: REPORT };
const askExport = (client: StatsClient, format: StatsExportFormat = 'csv', signal: AbortSignal = new AbortController().signal) => client.exportFile({ context, body: { ...EXPORT_BODY, format }, signal, format });

describe('the export of the statistics service', () => {
  it('sends the request to the export path with a token the real verifier accepts and returns the bytes with the content type of each format', async () => {
    for (const format of ['csv', 'xlsx', 'pdf'] as const) {
      fake.seen.length = 0;
      const bytes = Buffer.from([0, 1, 2, 255, 254, 80, 75]);
      fake.reply({ binary: bytes, contentType: STATS_EXPORT_CONTENT_TYPES[format] });
      const file = await askExport(clientOf().client, format);
      assert.equal(file.contentType, STATS_EXPORT_CONTENT_TYPES[format]);
      assert.deepEqual(file.body, bytes);
      const request = fake.seen[0]!;
      assert.equal(request.rejected, null);
      assert.deepEqual([request.method, request.target, request.headers['content-type'], request.headers.accept], ['POST', STATS_EXPORT_STREAM_PATH, 'application/json', 'application/x-ndjson']);
      assert.equal(request.rawBody, JSON.stringify({ ...EXPORT_BODY, format }));
      assert.deepEqual(request.context, { ...context, crm: null });
    }
  });

  it('refuses a 200 whose content type is not exactly the one of the format, without logging what it carried', async () => {
    const cases: Array<[StatsExportFormat, string]> = [
      ['csv', 'application/pdf'],
      ['pdf', 'text/csv; charset=utf-8'],
      ['csv', 'text/csv'],
      ['xlsx', 'application/octet-stream'],
      ['csv', 'application/json'],
    ];
    for (const [format, contentType] of cases) {
      fake.reply({ binary: Buffer.from('SECRET-DETAIL'), contentType });
      const { client, logs } = clientOf();
      const error = await failure(askExport(client, format));
      assert.deepEqual([error.code, error.status], ['PROVIDER_ERROR', 502], contentType);
      assert.equal(logs.events[0]!['reason'], 'the stream has a line that is not allowed');
      assert.equal(logs.lines.join('').includes('SECRET-DETAIL'), false);
    }
  });

  it('handles every failure of the service exactly as the query does', async () => {
    const details = [{ field: 'report.sections.0.columns.2.key', issue: 'notInQuery' }];
    const cases: Array<[number, unknown, string, number]> = [
      [422, { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details } }, 'VALIDATION_ERROR', 422],
      [404, { error: { code: 'PLACE_NOT_FOUND', message: 'SECRET-DETAIL' } }, 'NOT_FOUND', 404],
      [404, { error: { code: 'GROUP_NOT_FOUND', message: 'SECRET-DETAIL' } }, 'NOT_FOUND', 404],
      [503, { error: { code: 'STATS_TOO_HEAVY', message: 'Reduce the period' } }, 'STATS_TOO_HEAVY', 503],
      [503, { error: { code: 'BUSY', message: 'Busy' } }, 'BUSY', 503],
      [503, { error: { code: 'CLUSTER_UNAVAILABLE', message: 'Not reachable' } }, 'STATS_UNAVAILABLE', 503],
      [504, { error: { code: 'TIMEOUT', message: 'Too long' } }, 'STATS_TIMEOUT', 504],
      [401, { error: { code: 'UNAUTHORIZED', message: 'SECRET-DETAIL' } }, 'PROVIDER_ERROR', 502],
      [500, { error: { code: 'INTERNAL_ERROR', message: 'SECRET-DETAIL' } }, 'PROVIDER_ERROR', 502],
    ];
    for (const [status, json, code, expected] of cases) {
      fake.reply({ status, json });
      const error = await failure(askExport(clientOf().client));
      assert.deepEqual([error.code, error.status], [code, expected], code);
      assert.equal(error.headers['x-internal-secret'], undefined);
      assert.equal(JSON.stringify(error.message).includes('SECRET-DETAIL'), false);
      if (code === 'VALIDATION_ERROR') {
        assert.deepEqual(error.details, details);
      }
      if (code === 'BUSY') {
        assert.deepEqual(error.headers, { 'Retry-After': '1' });
      }
    }
    // An error that is not JSON, even with a file content type.
    fake.reply({ status: 500, text: 'SECRET-DETAIL not json' });
    const { client, logs } = clientOf();
    assert.equal((await failure(askExport(client))).code, 'PROVIDER_ERROR');
    assert.equal(logs.events[0]!['reason'], 'the answer is not JSON');
    assert.equal(logs.lines.join('').includes('SECRET-DETAIL'), false);
  });

  it('times out, does not follow a redirect, stops when the client leaves and reads no more than the cap', async () => {
    fake.reply({ hang: true });
    const slow = clientOf({ timeoutMs: 100 });
    assert.deepEqual([(await failure(askExport(slow.client))).code, slow.logs.events[0]!['msg']], ['STATS_TIMEOUT', 'the statistics service did not answer in time']);
    const leaving = new AbortController();
    const gone = clientOf();
    const pending = failure(askExport(gone.client, 'pdf', leaving.signal));
    setTimeout(() => leaving.abort(), 50);
    assert.equal((await pending).code, 'PROVIDER_ERROR');
    assert.equal(gone.logs.events[0]!['reason'], 'the client closed the connection');
    fake.reply({ redirectTo: 'http://127.0.0.1:1/elsewhere' });
    fake.seen.length = 0;
    assert.equal((await failure(askExport(clientOf().client))).code, 'PROVIDER_ERROR');
    assert.equal(fake.seen.length, 1);
    const huge = new Response(new ReadableStream({ start: (controller) => { controller.enqueue(new Uint8Array(STATS_MAX_RESPONSE_BYTES)); controller.enqueue(new Uint8Array(1)); controller.close(); } }), { status: 503, headers: { 'content-type': 'application/json' } });
    const big = clientOf({ fetch: () => Promise.resolve(huge) });
    assert.equal((await failure(askExport(big.client, 'pdf'))).code, 'PROVIDER_ERROR');
    assert.equal(big.logs.events[0]!['reason'], 'the answer is too large');
  });
});

const collect = async (stream: AsyncIterable<StatsStreamLine>): Promise<StatsStreamLine[]> => {
  const lines: StatsStreamLine[] = [];
  for await (const line of stream) {
    lines.push(line);
  }
  return lines;
};
const openQuery = (client: StatsClient, signal: AbortSignal = new AbortController().signal) => client.queryStream({ context, body: BODY, signal });
const openExport = (client: StatsClient, format: StatsExportFormat = 'csv', signal: AbortSignal = new AbortController().signal) => client.exportStream({ context, body: { ...EXPORT_BODY, format }, signal, format });
/** The code of the error of the last line, `null` when it is not an error. */
const lastError = (lines: StatsStreamLine[]): AppError | null => {
  const last = lines.at(-1)!;
  return last.type === 'error' ? last.error : null;
};
const ndjson = (text: string, status = 200, type = 'application/x-ndjson; charset=utf-8'): typeof fetch => () => Promise.resolve(new Response(text, { status, headers: { 'content-type': type } }));

describe('the streams of the statistics service', () => {
  it('opens the stream with a token the real verifier accepts and gives progress and the final line as they arrive, even cut in pieces, keeping only the allowed members', async () => {
    fake.seen.length = 0;
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2, secret: 'x' }, { type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: [1] } }, { type: 'progress', done: 2, total: 2 }], chunkSize: 3 } });
    const lines = await collect(await openQuery(clientOf().client));
    assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }, { type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: [1] }, raw: Buffer.from('{"type":"result","data":{"results":[1]}}') }]);
    const request = fake.seen[0]!;
    assert.equal(request.rejected, null);
    assert.deepEqual([request.method, request.target, request.headers.accept, request.rawBody], ['POST', STATS_QUERY_STREAM_PATH, 'application/x-ndjson', JSON.stringify(BODY)]);
    assert.deepEqual(request.context, { ...context, crm: null });
  });

  it('relays the lines of a file as the bytes they came in: the start for the content type of its format only, the chunks unparsed, the end with the size of the chunks, to the export stream path', async () => {
    fake.seen.length = 0;
    const pdf = STATS_EXPORT_CONTENT_TYPES.pdf;
    const bytes = [Buffer.from([0, 1, 2, 255]), Buffer.from('abc'), Buffer.alloc(0)];
    const start = { type: 'fileStart', contentType: pdf };
    const chunks = bytes.map((chunk) => ({ type: 'fileChunk', base64: chunk.toString('base64') }));
    const end = { type: 'fileEnd', bytes: 7 };
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, start, chunks[0], { type: 'progress', done: 1, total: 1 }, chunks[1], chunks[2], end], chunkSize: 5 } });
    assert.deepEqual(await collect(await openExport(clientOf().client, 'pdf')), [
      { type: 'progress', done: 0, total: 1 },
      { type: 'fileStart', contentType: pdf, raw: Buffer.from(JSON.stringify(start)) },
      { type: 'fileChunk', base64: Buffer.from(chunks[0]!.base64), bytes: 4, raw: Buffer.from(JSON.stringify(chunks[0])) },
      { type: 'progress', done: 1, total: 1 },
      { type: 'fileChunk', base64: Buffer.from(chunks[1]!.base64), bytes: 3, raw: Buffer.from(JSON.stringify(chunks[1])) },
      { type: 'fileChunk', base64: Buffer.alloc(0), bytes: 0, raw: Buffer.from(JSON.stringify(chunks[2])) },
      { type: 'fileEnd', bytes: 7, raw: Buffer.from(JSON.stringify(end)) },
    ]);
    assert.deepEqual([fake.seen[0]!.target, fake.seen[0]!.rawBody], [STATS_EXPORT_STREAM_PATH, JSON.stringify({ ...EXPORT_BODY, format: 'pdf' })]);
    const head = '{"type":"fileChunk","base64":"';
    const good = (text: string): string => `${head}${text}"}`;
    const lineErrors: Array<[unknown[], string]> = [
      [[{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }], 'the stream has a line that is not allowed'],
      [[{ type: 'fileStart', contentType: pdf, extra: 1 }], 'the stream has a line that is not allowed'],
      [[{ type: 'fileStart' }], 'the stream has a line that is not allowed'],
      [[start, { type: 'fileEnd', bytes: -1 }], 'the stream has a line that is not allowed'],
      [[start, { type: 'fileEnd', bytes: 1.5 }], 'the stream has a line that is not allowed'],
      [[start, { type: 'fileEnd', bytes: '0' }], 'the stream has a line that is not allowed'],
      [[start, { type: 'fileEnd', bytes: 0, extra: 1 }], 'the stream has a line that is not allowed'],
      [[start, JSON.stringify({ type: 'fileChunk', base64: 5 })], 'the stream has a line that is not allowed'],
      [[start, JSON.stringify({ base64: '', type: 'fileChunk' })], 'the stream has a line that is not allowed'],
      [[start, `${head}AAAA", "x":1}`], 'the stream has a line that is not allowed'],
      [[start, `${head}AAAA`], 'the stream has a line that is not allowed'],
      [[start, good('not base64!')], 'the stream has a line that is not allowed'],
      [[start, good('AAA')], 'the stream has a line that is not allowed'],
      [[start, good('AA=A')], 'the stream has a line that is not allowed'],
      [[start, good('A===')], 'the stream has a line that is not allowed'],
      [[start, good('=AAA')], 'the stream has a line that is not allowed'],
      [[start, good('AA\\u0041A')], 'the stream has a line that is not allowed'],
      [[{ type: 'file', contentType: pdf, base64: '' }], 'the stream has a line that is not allowed'],
      [[{ type: 'result', data: 1 }], 'the stream has a line that is not allowed'],
      [[chunks[0]], 'the stream has file lines out of order'],
      [[end], 'the stream has file lines out of order'],
      [[start, start], 'the stream starts a file twice'],
      [[start, chunks[0], { type: 'fileEnd', bytes: 3 }], 'the file does not have the size it says'],
      [[start, chunks[0], { type: 'fileEnd', bytes: 5 }], 'the file does not have the size it says'],
      [[start, chunks[0]], 'the stream ended without its final line'],
    ];
    for (const [lines, reason] of lineErrors) {
      fake.reply({ stream: { lines } });
      const { client, logs } = clientOf();
      assert.equal(lastError(await collect(await openExport(client, 'pdf')))?.code, 'PROVIDER_ERROR', JSON.stringify(lines));
      assert.equal(logs.events[0]!['reason'], reason, JSON.stringify(lines));
    }
    // Canonical base64 of every padding is a chunk of the size of its bytes.
    for (const content of [Buffer.alloc(0), Buffer.from('a'), Buffer.from('ab'), Buffer.from('abc'), Buffer.from('+/+/\xff\xfe')]) {
      fake.reply({ stream: { lines: [start, good(content.toString('base64')), { type: 'fileEnd', bytes: content.byteLength }] } });
      const lines = await collect(await openExport(clientOf().client, 'pdf'));
      assert.deepEqual(lines.map((entry) => entry.type), ['fileStart', 'fileChunk', 'fileEnd'], content.toString('base64'));
    }
    // A query has no file.
    for (const line of [start, { type: 'fileEnd', bytes: 0 }, { type: 'fileChunk', base64: '' }]) {
      fake.reply({ stream: { lines: [line] } });
      assert.equal(lastError(await collect(await openQuery(clientOf().client)))!.code, 'PROVIDER_ERROR');
    }
  });

  it('allows a stream of an export of 280 MB and a line of 2 MB, and no more, where the other streams keep 24 MB', async () => {
    assert.equal(STATS_EXPORT_STREAM_MAX_BYTES, 280 * 1024 * 1024);
    assert.equal(STATS_FILE_CHUNK_MAX_LINE, 2 * 1024 * 1024);
    const head = '{"type":"fileChunk","base64":"';
    const lineOf = (base64Length: number): string => `${head}${'A'.repeat(base64Length)}"}\n`;
    // A chunk of a megabyte of file (about 1.4 MB of line) goes through, and so does the biggest line allowed.
    const full = STATS_FILE_CHUNK_MAX_LINE - head.length - 3;
    const fits = full - (full % 4);
    const ok = `{"type":"fileStart","contentType":"${STATS_EXPORT_CONTENT_TYPES.csv}"}\n${lineOf(fits)}{"type":"fileEnd","bytes":${String((fits / 4) * 3)}}\n`;
    assert.deepEqual((await collect(await openExport(clientOf({ fetch: ndjson(ok) }).client))).map((entry) => entry.type), ['fileStart', 'fileChunk', 'fileEnd']);
    // Two groups of four more are too long, whether the newline is seen or not.
    const long = `{"type":"fileStart","contentType":"${STATS_EXPORT_CONTENT_TYPES.csv}"}\n${lineOf(fits + 8)}`;
    const refused = clientOf({ fetch: ndjson(long) });
    assert.equal(lastError(await collect(await openExport(refused.client)))!.code, 'PROVIDER_ERROR');
    assert.equal(refused.logs.events[0]!['reason'], 'the stream has a line that is too long');
    const endless = clientOf({ fetch: ndjson(`${'x'.repeat(STATS_FILE_CHUNK_MAX_LINE + 1)}`) });
    assert.equal(lastError(await collect(await openExport(endless.client)))!.code, 'PROVIDER_ERROR');
    assert.equal(endless.logs.events[0]!['reason'], 'the stream has a line that is too long');
    // The stream may be long as a whole: many chunks past 24 MB are read, and only the cap of an export stops it.
    const chunk = lineOf(1_398_100 - (1_398_100 % 4));
    const body = (count: number): ReadableStream<Uint8Array> => {
      let sent = -1;
      return new ReadableStream({
        pull: (controller) => {
          sent += 1;
          controller.enqueue(Buffer.from(sent === 0 ? `{"type":"fileStart","contentType":"${STATS_EXPORT_CONTENT_TYPES.csv}"}\n` : sent <= count ? chunk : ''));
          if (sent > count) {
            controller.close();
          }
        },
      });
    };
    const response = (count: number) => (): Promise<Response> => Promise.resolve(new Response(body(count), { status: 200, headers: { 'content-type': 'application/x-ndjson' } }));
    const perChunk = chunk.length;
    const many = Math.ceil((STATS_STREAM_MAX_BYTES * 2) / perChunk);
    let seen = 0;
    for await (const line of await openExport(clientOf({ fetch: response(many) }).client)) {
      seen += 1;
      if (line.type === 'error') {
        assert.fail('a stream longer than 24 MB is allowed for an export');
      }
      if (seen > many) {
        break;
      }
    }
    assert.equal(seen, many + 1);
    const tooMany = Math.ceil(STATS_EXPORT_STREAM_MAX_BYTES / perChunk) + 1;
    const { client, logs } = clientOf({ fetch: response(tooMany) });
    const received = await collect(await openExport(client));
    assert.equal(lastError(received)!.code, 'PROVIDER_ERROR');
    assert.equal(logs.events[0]!['reason'], 'the stream is too large');
  });

  it('assembles the file of a non-streamed export from the chunks, up to 15 MB, and is STATS_TOO_HEAVY beyond, without reading the rest', async () => {
    assert.equal(STATS_ASSEMBLED_FILE_MAX_BYTES, 15 * 1024 * 1024);
    const start = `{"type":"fileStart","contentType":"${STATS_EXPORT_CONTENT_TYPES.csv}"}\n`;
    const megabyte = `{"type":"fileChunk","base64":"${Buffer.alloc(1024 * 1024).toString('base64')}"}\n`;
    const lines = (count: number): string => `${start}${megabyte.repeat(count)}{"type":"fileEnd","bytes":${String(count * 1024 * 1024)}}\n`;
    const exact = await clientOf({ fetch: ndjson(lines(15)) }).client.exportFile({ context, body: EXPORT_BODY, signal: new AbortController().signal, format: 'csv' });
    assert.equal(exact.body.byteLength, 15 * 1024 * 1024);
    const heavy = clientOf({ fetch: ndjson(lines(16)) });
    const error = await failure(heavy.client.exportFile({ context, body: EXPORT_BODY, signal: new AbortController().signal, format: 'csv' }));
    assert.deepEqual([error.code, error.status], ['STATS_TOO_HEAVY', 503]);
    assert.equal(heavy.logs.events.length, 1);
    // A stream whose chunks do not add up, or that never ends, is not a file; a client that leaves is a failure.
    fake.reply({ stream: { lines: [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }, { type: 'fileEnd', bytes: 1 }] } });
    assert.equal((await failure(askExport(clientOf().client))).code, 'PROVIDER_ERROR');
    fake.reply({ stream: { lines: [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }], hangAfter: true } });
    const leaving = new AbortController();
    const pending = failure(askExport(clientOf().client, 'csv', leaving.signal));
    setTimeout(() => leaving.abort(), 80);
    assert.equal((await pending).code, 'PROVIDER_ERROR');
  });

  it('answers a non-streamed query and export on the stream of the service, whatever the progress, with the data and the bytes of the file', async () => {
    fake.seen.length = 0;
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, { type: 'progress', done: 1, total: 2 }, { type: 'result', data: { rows: [1] } }] } });
    assert.deepEqual(await ask(clientOf().client), { rows: [1] });
    const bytes = Buffer.from([0, 1, 2, 255, 254, 80, 75, 10]);
    const half = bytes.byteLength / 2;
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.xlsx }, { type: 'fileChunk', base64: bytes.subarray(0, half).toString('base64') }, { type: 'progress', done: 1, total: 1 }, { type: 'fileChunk', base64: bytes.subarray(half).toString('base64') }, { type: 'fileEnd', bytes: bytes.byteLength }] } });
    assert.deepEqual(await askExport(clientOf().client, 'xlsx'), { contentType: STATS_EXPORT_CONTENT_TYPES.xlsx, body: bytes });
    // The last two: under load the request the previous test aborted can reach the fake service only now.
    assert.deepEqual(fake.seen.slice(-2).map((request) => request.target), [STATS_QUERY_STREAM_PATH, STATS_EXPORT_STREAM_PATH]);
    // The error line is the error, as an answer of the service is; a stream with no final line, an export that answers a result and a query that answers a file are failures.
    fake.reply({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'x' } }] } });
    assert.equal((await failure(ask(clientOf().client))).code, 'STATS_TOO_HEAVY');
    assert.equal((await failure(askExport(clientOf().client))).code, 'STATS_TOO_HEAVY');
    fake.reply({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }] } });
    assert.equal((await failure(ask(clientOf().client))).code, 'PROVIDER_ERROR');
    fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
    assert.equal((await failure(askExport(clientOf().client))).code, 'PROVIDER_ERROR');
    fake.reply({ stream: { lines: [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }] } });
    assert.equal((await failure(ask(clientOf().client))).code, 'PROVIDER_ERROR');
    // Heartbeats keep a long extraction alive: the call lasts well beyond a quiet one.
    fake.reply({ stream: { lines: [...Array.from({ length: 6 }, (_, done) => ({ type: 'progress', done, total: 7 })), { type: 'result', data: 'late' }], lineDelayMs: 50 } });
    assert.equal(await ask(clientOf({ timeoutMs: 2000 }).client), 'late');
    // The client that leaves before the end is a failure; an export (or query) the service cannot reach is too.
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }], hangAfter: true } });
    const leaving = new AbortController();
    const pending = failure(ask(clientOf().client, leaving.signal));
    setTimeout(() => leaving.abort(), 80);
    assert.equal((await pending).code, 'PROVIDER_ERROR');
    fake.reply({ stream: { lines: [] } });
    assert.equal((await failure(ask(clientOf().client))).code, 'PROVIDER_ERROR');
  });

  it('turns an error line into the error of the backend exactly as it does for an answer of the service', async () => {
    const details = [{ field: 'queries.0.measures', issue: 'unknown' }];
    const cases: Array<[unknown, string, number]> = [
      [{ code: 'VALIDATION_ERROR', message: 'The request is not valid', details }, 'VALIDATION_ERROR', 422],
      [{ code: 'PLACE_NOT_FOUND', message: 'SECRET-DETAIL' }, 'NOT_FOUND', 404],
      [{ code: 'GROUP_NOT_FOUND', message: 'SECRET-DETAIL' }, 'NOT_FOUND', 404],
      [{ code: 'STATS_TOO_HEAVY', message: 'Reduce the period' }, 'STATS_TOO_HEAVY', 503],
      [{ code: 'BUSY', message: 'Busy' }, 'BUSY', 503],
      [{ code: 'CLUSTER_UNAVAILABLE', message: 'Not reachable' }, 'STATS_UNAVAILABLE', 503],
      [{ code: 'TIMEOUT', message: 'Too long' }, 'STATS_TIMEOUT', 504],
      [{ code: 'INTERNAL_ERROR', message: 'SECRET-DETAIL' }, 'PROVIDER_ERROR', 502],
      [{ code: 'UNHEARD_OF', message: 'SECRET-DETAIL' }, 'PROVIDER_ERROR', 502],
      [{ message: 'SECRET-DETAIL' }, 'PROVIDER_ERROR', 502],
      ['SECRET-DETAIL', 'PROVIDER_ERROR', 502],
    ];
    for (const [error, expected, status] of cases) {
      fake.reply({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'error', error }] } });
      const { client, logs } = clientOf();
      const lines = await collect(await openQuery(client));
      assert.equal(lines.length, 2);
      const failed = lastError(lines)!;
      assert.deepEqual([failed.code, failed.status], [expected, status], expected);
      assert.equal(failed.message.includes('SECRET-DETAIL'), false);
      assert.equal(logs.lines.join('').includes('SECRET-DETAIL'), false);
      if (expected === 'VALIDATION_ERROR') {
        assert.deepEqual(failed.details, details);
      }
    }
  });

  it('ends with a PROVIDER_ERROR line on a line that is not allowed, and nothing after the final line is read', async () => {
    const bad = ['not json', '[1]', '"x"', 'null', '', '{}', '{"type":"other"}', '{"type":"progress","done":-1,"total":2}', '{"type":"progress","done":1.5,"total":2}', '{"type":"progress","done":"1","total":2}', '{"type":"progress","done":1}', '{"type":"result"}', '{"type":"result","data":1,"extra":1}'];
    for (const line of bad) {
      fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, line, { type: 'result', data: 1 }] } });
      const { client, logs } = clientOf();
      const lines = await collect(await openQuery(client));
      assert.deepEqual([lines.length, lastError(lines)?.code], [2, 'PROVIDER_ERROR'], line);
      assert.equal(logs.events[0]!['reason'], 'the stream has a line that is not allowed');
    }
    fake.reply({ stream: { lines: [{ type: 'result', data: 1 }, 'not json', { type: 'result', data: 2 }] } });
    assert.deepEqual((await collect(await openQuery(clientOf().client))).map((entry) => entry.type), ['result']);
  });

  it('ends with a PROVIDER_ERROR line when the stream stops before its final line, or in the middle of one', async () => {
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }] } });
    const one = clientOf();
    assert.equal(lastError(await collect(await openQuery(one.client)))!.code, 'PROVIDER_ERROR');
    assert.equal(one.logs.events[0]!['reason'], 'the stream ended without its final line');
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, '{"type":"result","da'], noNewlineAtEnd: true } });
    const two = clientOf();
    assert.equal(lastError(await collect(await openQuery(two.client)))!.code, 'PROVIDER_ERROR');
    assert.equal(two.logs.events[0]!['reason'], 'the stream ended inside a line');
    fake.reply({ stream: { lines: [] } });
    assert.equal(lastError(await collect(await openQuery(clientOf().client)))!.code, 'PROVIDER_ERROR');
  });

  it('reads no more than the cap of a stream, in one line or in many', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(97);
    const endless = (withNewlines: boolean) =>
      new Response(
        new ReadableStream({
          pull: (controller) => {
            controller.enqueue(withNewlines ? Buffer.from(`{"type":"progress","done":1,"total":2}\n`) : chunk);
          },
        }),
        { status: 200, headers: { 'content-type': 'application/x-ndjson' } },
      );
    for (const withNewlines of [false, true]) {
      const { client, logs } = clientOf({ fetch: () => Promise.resolve(endless(withNewlines)) });
      const lines = await collect(await openQuery(client));
      assert.equal(lastError(lines)!.code, 'PROVIDER_ERROR');
      assert.equal(logs.events[0]!['reason'], 'the stream is too large');
    }
    assert.equal(STATS_STREAM_MAX_BYTES, 24 * 1024 * 1024);
    // A line that is not a chunk of a file is parsed only up to the cap of an answer: a longer one is refused unread.
    const longResult = `{"type":"result","data":"${'a'.repeat(STATS_MAX_RESPONSE_BYTES)}"}\n`;
    const parsed = clientOf({ fetch: ndjson(longResult) });
    assert.equal(lastError(await collect(await openQuery(parsed.client)))!.code, 'PROVIDER_ERROR');
    assert.equal(parsed.logs.events[0]!['reason'], 'the stream has a line that is not allowed');
  });

  it('refuses before the stream starts as the query does, and a 200 that is not a stream is a bare 502', async () => {
    fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details: [{ field: 'queries', issue: 'required' }] } } });
    const validation = await failure(openQuery(clientOf().client));
    assert.deepEqual([validation.code, validation.details], ['VALIDATION_ERROR', [{ field: 'queries', issue: 'required' }]]);
    fake.reply({ status: 503, json: { error: { code: 'BUSY', message: 'Busy' } } });
    assert.deepEqual((await failure(openExport(clientOf().client))).headers, { 'Retry-After': '1' });
    fake.reply({ status: 404, json: { error: { code: 'PLACE_NOT_FOUND', message: 'SECRET-DETAIL' } } });
    assert.equal((await failure(openQuery(clientOf().client))).code, 'NOT_FOUND');
    fake.reply({ status: 500, text: 'not json' });
    assert.equal((await failure(openQuery(clientOf().client))).code, 'PROVIDER_ERROR');
    for (const type of ['application/json', 'text/plain']) {
      const { client, logs } = clientOf({ fetch: ndjson('{"type":"result","data":1}\n', 200, type) });
      assert.equal((await failure(openQuery(client))).code, 'PROVIDER_ERROR');
      assert.equal(logs.events[0]!['reason'], 'the stream has an unexpected content type');
    }
    // A refusal whose body breaks on the way is a bare 502 too.
    const broken = new Response(new ReadableStream({ start: (controller) => controller.error(new Error('reset')) }), { status: 503, headers: { 'content-type': 'application/json' } });
    assert.equal((await failure(openQuery(clientOf({ fetch: () => Promise.resolve(broken) }).client))).code, 'PROVIDER_ERROR');
    const noBody = clientOf({ fetch: () => Promise.resolve(new Response(null, { status: 200 })) });
    assert.equal((await failure(openQuery(noBody.client))).code, 'PROVIDER_ERROR');
    const noType = clientOf({ fetch: () => Promise.resolve(new Response('x', { status: 200 })) });
    assert.equal((await failure(openQuery(noType.client))).code, 'PROVIDER_ERROR');
    // A service that is not there, a client that already left, a redirect, a time limit before the headers.
    assert.equal((await failure(openQuery(clientOf({ baseUrl: 'http://127.0.0.1:1' }).client))).code, 'PROVIDER_ERROR');
    fake.reply({ redirectTo: 'http://127.0.0.1:1/elsewhere' });
    assert.equal((await failure(openQuery(clientOf().client))).code, 'PROVIDER_ERROR');
    fake.reply({ hang: true });
    assert.equal((await failure(openQuery(clientOf({ timeoutMs: 100 }).client))).code, 'STATS_TIMEOUT');
  });

  it('ends with an STATS_TIMEOUT line when the time limit passes in the middle of the stream, and the limit covers the whole stream, not each line', async () => {
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }], hangAfter: true } });
    const { client, logs } = clientOf({ timeoutMs: 300 });
    const lines = await collect(await openQuery(client));
    assert.deepEqual([lines.length, lastError(lines)!.code], [2, 'STATS_TIMEOUT']);
    assert.equal(logs.events[0]!['msg'], 'the statistics service did not answer in time');
    // Progress that keeps coming does not extend the limit.
    fake.reply({ stream: { lines: Array.from({ length: 40 }, (_, done) => ({ type: 'progress', done, total: 40 })), lineDelayMs: 20 } });
    const slow = await collect(await openQuery(clientOf({ timeoutMs: 300 }).client));
    assert.equal(lastError(slow)!.code, 'STATS_TIMEOUT');
  });

  it('ends quietly, and the service sees the connection closed, when the client leaves in the middle of the stream, or stops reading', async () => {
    fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }], hangAfter: true } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const before = fake.aborted();
    const leaving = new AbortController();
    const lines: StatsStreamLine[] = [];
    for await (const line of await openQuery(clientOf().client, leaving.signal)) {
      lines.push(line);
      leaving.abort();
    }
    assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(fake.aborted(), before + 1);
    // Stopping the iteration cancels the call too.
    for await (const line of await openExport(clientOf().client)) {
      assert.equal(line.type, 'progress');
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(fake.aborted(), before + 2);
  });

  it('ends with a PROVIDER_ERROR line when the connection breaks in the middle of the stream, or has no body', async () => {
    const broken = new Response(new ReadableStream({ start: (controller) => { controller.enqueue(Buffer.from('{"type":"progress","done":0,"total":1}\n')); controller.error(new Error('reset')); } }), { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
    const first = clientOf({ fetch: () => Promise.resolve(broken) });
    const lines = await collect(await openQuery(first.client));
    assert.equal(lastError(lines)!.code, 'PROVIDER_ERROR');
    assert.equal(first.logs.events[0]!['reason'], 'the service is unreachable');
    const none = clientOf({ fetch: () => Promise.resolve(new Response(null, { status: 200, headers: { 'content-type': 'application/x-ndjson' } })) });
    assert.equal(lastError(await collect(await openQuery(none.client)))!.code, 'PROVIDER_ERROR');
  });
});

describe('the resources of the statistics service', () => {
  it('has the path of the stream of each resource, for a query and for an export', () => {
    assert.equal(statsStreamPath('query', false), STATS_QUERY_STREAM_PATH);
    assert.equal(statsStreamPath('query', true), STATS_EXPORT_STREAM_PATH);
    assert.equal(statsStreamPath('advanced-report', false), '/internal/v1/advanced-report/stream');
    assert.equal(statsStreamPath('advanced-report', true), '/internal/v1/advanced-report/export/stream');
    assert.equal(statsStreamPath('compare', false), '/internal/v1/compare/stream');
    assert.equal(statsStreamPath('compare', true), '/internal/v1/compare/export/stream');
    assert.equal(statsStreamPath('views', false), '/internal/v1/views/stream');
  });

  it('calls the path of the resource with a token signed for it, in the four calls of the client', async () => {
    const { client } = clientOf();
    for (const resource of ['advanced-report', 'compare'] as const) {
      fake.seen.length = 0;
      const base = `/internal/v1/${resource}`;
      fake.reply({ stream: { lines: [{ type: 'result', data: { blocks: [] } }] } });
      assert.deepEqual(await client.query({ context, body: BODY, signal: new AbortController().signal, resource }), { blocks: [] });
      fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
      assert.equal((await collect(await client.queryStream({ context, body: BODY, signal: new AbortController().signal, resource })))[0]!.type, 'result');
      const file = [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }, { type: 'fileChunk', base64: Buffer.from('a;b').toString('base64') }, { type: 'fileEnd', bytes: 3 }];
      fake.reply({ stream: { lines: file } });
      assert.equal((await client.exportFile({ context, body: BODY, signal: new AbortController().signal, resource, format: 'csv' })).body.toString(), 'a;b');
      fake.reply({ stream: { lines: file } });
      assert.equal((await collect(await client.exportStream({ context, body: BODY, signal: new AbortController().signal, resource, format: 'csv' })))[0]!.type, 'fileStart');
      assert.deepEqual(fake.seen.map((request) => request.target), [`${base}/stream`, `${base}/stream`, `${base}/export/stream`, `${base}/export/stream`]);
      assert.deepEqual(fake.seen.map((request) => request.rejected), [null, null, null, null], 'the real verifier accepted a token signed for each path');
    }
    fake.reply({});
  });
});

describe('the named views of the service', () => {
  it('calls the stream of the views with a token signed for that path, for a query and for its stream, and has no export', async () => {
    const { client } = clientOf();
    fake.seen.length = 0;
    fake.reply({ stream: { lines: [{ type: 'result', data: { view: 'abc' } }] } });
    assert.deepEqual(await client.query({ context, body: { view: 'abc' }, signal: new AbortController().signal, resource: 'views' }), { view: 'abc' });
    fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
    assert.equal((await collect(await client.queryStream({ context, body: { view: 'abc' }, signal: new AbortController().signal, resource: 'views' })))[0]!.type, 'result');
    assert.deepEqual(fake.seen.map((request) => [request.target, request.rejected]), [['/internal/v1/views/stream', null], ['/internal/v1/views/stream', null]]);
    fake.reply({});
  });
});

describe('an explicit path of the service (the CRM names its own)', () => {
  it('calls exactly the path it is given in the four calls of the client, with a token signed for it, and ignores the resource', async () => {
    const { client } = clientOf();
    const crm = { ...context, family: 'crm' as const, crm: { contactData: true, margin: true, profilingMonths: 12 } };
    fake.seen.length = 0;
    fake.reply({ stream: { lines: [{ type: 'result', data: { rows: [] } }] } });
    assert.deepEqual(await client.query({ context: crm, body: BODY, signal: new AbortController().signal, resource: 'compare', path: '/internal/v1/crm/customers/stream' }), { rows: [] });
    fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
    assert.equal((await collect(await client.queryStream({ context: crm, body: BODY, signal: new AbortController().signal, path: '/internal/v1/crm/overview/stream' })))[0]!.type, 'result');
    const file = [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }, { type: 'fileChunk', base64: Buffer.from('a;b').toString('base64') }, { type: 'fileEnd', bytes: 3 }];
    fake.reply({ stream: { lines: file } });
    assert.equal((await client.exportFile({ context: crm, body: BODY, signal: new AbortController().signal, format: 'csv', path: '/internal/v1/crm/customers/export/stream' })).body.toString(), 'a;b');
    fake.reply({ stream: { lines: file } });
    assert.equal((await collect(await client.exportStream({ context: crm, body: BODY, signal: new AbortController().signal, format: 'csv', path: '/internal/v1/crm/birthdays/export/stream' })))[0]!.type, 'fileStart');
    assert.deepEqual(fake.seen.map((request) => request.target), ['/internal/v1/crm/customers/stream', '/internal/v1/crm/overview/stream', '/internal/v1/crm/customers/export/stream', '/internal/v1/crm/birthdays/export/stream']);
    assert.deepEqual(fake.seen.map((request) => request.rejected), [null, null, null, null]);
    assert.deepEqual(fake.seen.map((request) => [request.context?.family, request.context?.crm]), Array.from({ length: 4 }, () => ['crm', { contactData: true, margin: true, profilingMonths: 12 }]));
    fake.reply({});
  });
});

describe('the rows of an export file', () => {
  const file = (end: unknown) => [{ type: 'fileStart', contentType: STATS_EXPORT_CONTENT_TYPES.csv }, { type: 'fileChunk', base64: Buffer.from('a;b').toString('base64') }, end];

  it('takes the rows the end line says (a safe non-negative integer), in the file and in the stream, and has none when it says nothing', async () => {
    const { client } = clientOf();
    fake.reply({ stream: { lines: file({ type: 'fileEnd', bytes: 3, rows: 7 }) } });
    assert.equal((await askExport(client)).rows, 7);
    fake.reply({ stream: { lines: file({ type: 'fileEnd', bytes: 3, rows: 0 }) } });
    assert.equal((await askExport(client)).rows, 0);
    fake.reply({ stream: { lines: file({ type: 'fileEnd', bytes: 3, rows: 7 }) } });
    assert.equal(((await collect(await openExport(client))).at(-1) as { rows?: number }).rows, 7);
    fake.reply({ stream: { lines: file({ type: 'fileEnd', bytes: 3 }) } });
    assert.equal('rows' in (await askExport(client)), false);
  });

  it('refuses an end line whose rows are not a safe non-negative integer, or that has another member', async () => {
    const { client } = clientOf();
    for (const end of [{ type: 'fileEnd', bytes: 3, rows: -1 }, { type: 'fileEnd', bytes: 3, rows: 1.5 }, { type: 'fileEnd', bytes: 3, rows: '7' }, { type: 'fileEnd', bytes: 3, rows: 2 ** 60 }, { type: 'fileEnd', bytes: 3, extra: 1 }, { type: 'fileEnd', bytes: 3, rows: 1, extra: 1 }]) {
      fake.reply({ stream: { lines: file(end) } });
      assert.equal((await failure(askExport(client))).code, 'PROVIDER_ERROR', JSON.stringify(end));
    }
    fake.reply({});
  });

  it('maps CUSTOMER_NOT_FOUND to a bare NOT_FOUND and FORBIDDEN to FORBIDDEN, with no text of the service, plain or as an error line', async () => {
    const { client } = clientOf();
    for (const [status, code, mapped] of [[404, 'CUSTOMER_NOT_FOUND', 'NOT_FOUND'], [403, 'FORBIDDEN', 'FORBIDDEN']] as const) {
      fake.reply({ status, json: { error: { code, message: 'internal text' } } });
      const plain = await failure(ask(client));
      assert.deepEqual([plain.code, plain.message === 'internal text'], [mapped, false]);
      fake.reply({ stream: { lines: [{ type: 'error', error: { code, message: 'internal text' } }] } });
      const lines = await collect(await openQuery(client));
      assert.deepEqual([lastError(lines)!.code, lastError(lines)!.message === 'internal text'], [mapped, false]);
    }
    fake.reply({});
  });
});

describe('the description of the semantic layer', () => {
  it('sends an empty body to the catalog path with a token the real verifier accepts, and returns the data as it is', async () => {
    fake.seen.length = 0;
    fake.reply({ json: { data: { lang: 'it', schemas: { query: {} } } } });
    const { client } = clientOf();
    assert.deepEqual(await client.catalog({ context, signal: new AbortController().signal }), { lang: 'it', schemas: { query: {} } });
    const request = fake.seen[0]!;
    assert.equal(request.rejected, null);
    assert.deepEqual([request.method, request.target, request.headers['accept'], request.rawBody], ['POST', '/internal/v1/catalog', 'application/json', '{}']);
    assert.deepEqual(request.context, { ...context, crm: null });
  });

  it('turns a refusal into the closed set of errors, and an answer without data or that is not JSON into a bare 502', async () => {
    const { client, logs } = clientOf();
    fake.reply({ status: 503, json: { error: { code: 'BUSY', message: 'later' } } });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'BUSY');
    fake.reply({ status: 500, json: { error: { code: 'SECRET', message: 'internal text' } } });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'PROVIDER_ERROR');
    fake.reply({ json: { nothing: true } });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'PROVIDER_ERROR');
    fake.reply({ json: [1] as never });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'PROVIDER_ERROR');
    fake.reply({ text: 'not json' });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'PROVIDER_ERROR');
    assert.equal(logs.lines.join('').includes('internal text'), false);
    fake.reply({});
  });

  it('answers 504 when the service takes longer than the time limit', async () => {
    const { client } = clientOf({ timeoutMs: 50 });
    fake.reply({ hang: true });
    assert.equal((await failure(client.catalog({ context, signal: new AbortController().signal }))).code, 'STATS_TIMEOUT');
    fake.reply({});
  });
});

describe('the guides of the statistics', () => {
  it('sends an empty body to the guides path with a token the real verifier accepts, and returns the data as it is', async () => {
    fake.seen.length = 0;
    fake.reply({ json: { data: { lang: 'it', guides: [{ id: 'glossary.revenue' }] } } });
    const { client } = clientOf();
    assert.deepEqual(await client.guides({ context, signal: new AbortController().signal }), { lang: 'it', guides: [{ id: 'glossary.revenue' }] });
    const request = fake.seen[0]!;
    assert.equal(request.rejected, null);
    assert.deepEqual([request.method, request.target, request.headers['accept'], request.rawBody], ['POST', STATS_GUIDES_PATH, 'application/json', '{}']);
    assert.deepEqual(request.context, { ...context, crm: null });
  });

  it('turns a refusal into the closed set of errors and an answer without data into a bare 502', async () => {
    const { client } = clientOf();
    fake.reply({ status: 503, json: { error: { code: 'BUSY', message: 'later' } } });
    assert.equal((await failure(client.guides({ context, signal: new AbortController().signal }))).code, 'BUSY');
    fake.reply({ json: { nothing: true } });
    assert.equal((await failure(client.guides({ context, signal: new AbortController().signal }))).code, 'PROVIDER_ERROR');
    fake.reply({});
  });
});
