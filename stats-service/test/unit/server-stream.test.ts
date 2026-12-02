import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { HEARTBEAT_MS } from '../../src/http/server.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, lines, openStream, rawRequest, startHarness } from '../helpers/harness.ts';
import type { Harness } from '../helpers/harness.ts';
import { signToken } from '../helpers/keys.ts';

const opened: Harness[] = [];
async function open(overrides: Parameters<typeof startHarness>[0] = {}): Promise<Harness> {
  const harness = await startHarness(overrides);
  opened.push(harness);
  return harness;
}
after(async () => {
  await Promise.all(opened.map((harness) => harness.server.close(100)));
});

test('a stream answers 200 at once with NDJSON headers; every line reaches the client as it is written, before the work ends', async () => {
  const h = await open();
  assert.equal(HEARTBEAT_MS, 15_000);
  const response = await openStream(h, '/internal/v1/stream');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-length'), null);
  assert.match(response.headers.get('x-request-id') ?? '', /^[A-Za-z0-9-]{8,64}$/);
  const iterator = lines(response);
  // the first line arrives while the handler still waits for the gate
  assert.deepEqual((await iterator.next()).value, { type: 'progress', done: 0, total: 2 });
  h.gate.open();
  const rest: unknown[] = [];
  for await (const line of iterator) {
    rest.push(line);
  }
  assert.deepEqual(rest, [{ type: 'progress', done: 2, total: 2 }, { type: 'result', data: { ok: true } }]);
});

test('a refusal found before the stream starts is a plain JSON answer with its status', async () => {
  const h = await open();
  const early = await call(h, '/internal/v1/stream-early');
  assert.equal(early.status, 404);
  assert.equal(early.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(early.json, { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } });
  assert.equal((await call(h, '/internal/v1/stream', { token: false })).status, 401);
  assert.equal((await call(h, '/internal/v1/stream', { body: '[]' })).status, 400);
});

test('a failure after the start is the last line: the code of an HttpError, CLUSTER_UNAVAILABLE, INTERNAL_ERROR without details', async () => {
  const h = await open();
  const read = async (path: string): Promise<Array<Record<string, unknown>>> => {
    const response = await openStream(h, path);
    assert.equal(response.status, 200);
    return allLines(response);
  };
  assert.deepEqual(await read('/internal/v1/stream-http'), [{ type: 'progress', done: 0, total: 1 }, { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'The request is too heavy' } }]);
  assert.deepEqual(await read('/internal/v1/stream-details'), [{ type: 'error', error: { code: 'VALIDATION_ERROR', message: 'Invalid body', details: [{ field: 'queries.0.id', issue: 'format' }] } }]);
  assert.deepEqual(await read('/internal/v1/stream-cluster'), [{ type: 'error', error: { code: 'CLUSTER_UNAVAILABLE', message: 'The data of the group is temporarily unavailable' } }]);
  const boom = await read('/internal/v1/stream-boom');
  assert.deepEqual(boom, [{ type: 'error', error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }]);
  assert.ok(!JSON.stringify(boom).includes('SECRET'));
  assert.ok(h.lines.some((entry) => entry['message'] === 'unhandled error'));
  assert.ok(h.lines.some((entry) => entry['message'] === 'cluster unavailable'));
});

test('the whole request time includes the stream: when it runs out the last line is TIMEOUT and the work is aborted', async () => {
  const h = await open({ requestTimeoutMs: 80 });
  const response = await openStream(h, '/internal/v1/stream-hang');
  assert.equal(response.status, 200);
  assert.deepEqual(await allLines(response), [{ type: 'progress', done: 0, total: 9 }, { type: 'error', error: { code: 'TIMEOUT', message: 'The request took too long' } }]);
});

test('a client that leaves ends the work (the signal aborts) and frees its place', async () => {
  const h = await open({ maxConcurrentRequests: 1 });
  const controller = new AbortController();
  const response = await openStream(h, '/internal/v1/stream-watch', controller.signal);
  await h.started.promise;
  assert.deepEqual((await lines(response).next()).value, { type: 'progress', done: 0, total: 9 });
  controller.abort();
  for (let i = 0; i < 100 && !h.aborted.value; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(h.aborted.value, true);
  // the slot of the stream is free again
  let status = 0;
  for (let i = 0; i < 50 && status !== 200; i += 1) {
    status = (await call(h, '/internal/v1/echo')).status;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(status, 200);
});

test('a stream holds its place of the concurrency limit until it ends', async () => {
  const h = await open({ maxConcurrentRequests: 1 });
  const response = await openStream(h, '/internal/v1/stream');
  const iterator = lines(response);
  await iterator.next();
  const busy = await call(h, '/internal/v1/echo');
  assert.equal(busy.status, 503);
  h.gate.open();
  for await (const line of iterator) {
    void line;
  }
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});

test('the heartbeat repeats the last progress line while the work is silent, and a default one before any progress', async () => {
  const h = await open({ heartbeatMs: 30 });
  const response = await openStream(h, '/internal/v1/stream-progress-silent');
  const seen: Array<Record<string, unknown>> = [];
  for await (const line of lines(response)) {
    seen.push(line);
    if (seen.length === 4) {
      h.gate.open();
    }
  }
  assert.deepEqual(seen.slice(0, 4), Array(4).fill({ type: 'progress', done: 1, total: 3 }));
  assert.deepEqual(seen.at(-1), { type: 'result', data: 'late' });
  const silent = await open({ heartbeatMs: 30 });
  const answer = await openStream(silent, '/internal/v1/stream-silent');
  const first: Array<Record<string, unknown>> = [];
  for await (const line of lines(answer)) {
    first.push(line);
    if (first.length === 2) {
      silent.gate.open();
    }
  }
  assert.deepEqual(first.slice(0, 2), Array(2).fill({ type: 'progress', done: 0, total: 0 }));
  assert.deepEqual(first.at(-1), { type: 'result', data: 'late' });
});

test('a stream in flight while the server closes asks the client to close the connection', async () => {
  const h = await open();
  const pending = openStream(h, '/internal/v1/gate-stream');
  await h.started.promise;
  const closing = h.server.close(5000);
  h.gate.open();
  const response = await pending;
  assert.equal(response.headers.get('connection'), 'close');
  assert.deepEqual(await allLines(response), [{ type: 'result', data: 'after the gate' }]);
  await closing;
});

test('a write after the client is gone is ignored, not an error', async () => {
  const h = await open();
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(h.clock.now / 1000), target: '/internal/v1/stream', body: '{}' });
  const req = rawRequest(h.port, '/internal/v1/stream', { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}`, 'Content-Length': '2' });
  req.on('error', () => undefined);
  req.end('{}');
  await h.started.promise;
  req.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  h.gate.open();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});

test('the heartbeat keeps flowing while a large merge runs in the process (the merge yields to the event loop)', async () => {
  const h = await open({ heartbeatMs: 1 });
  const response = await openStream(h, '/internal/v1/stream-merge');
  const all = await allLines(response);
  const progress = all.filter((line) => line['type'] === 'progress');
  assert.ok(progress.length >= 4, `heartbeats during the merge: ${String(progress.length)}`);
  assert.deepEqual(all.at(-1), { type: 'result', data: { revenue: 1_799_970_000 } });
});

test('the handler gets the id of the request, the one of X-Request-Id', async () => {
  const h = await open();
  const response = await call(h, '/internal/v1/request-id');
  assert.equal(response.json && (response.json as { data: string }).data, response.headers.get('x-request-id'));
});

test('the place of a request in the concurrency limit is given back when its work has really ended, not when the answer is sent (time out)', async () => {
  const h = await open({ requestTimeoutMs: 40, maxConcurrentRequests: 1 });
  const first = await call(h, '/internal/v1/gate');
  assert.equal(first.status, 504);
  // the handler ignores its signal and still runs: the limit still counts it
  const busy = await call(h, '/internal/v1/echo');
  assert.equal(busy.status, 503);
  assert.equal((busy.json as { error: { code: string } }).error.code, 'BUSY');
  h.gate.open();
  let status = 0;
  for (let attempt = 0; attempt < 100 && status !== 200; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    status = (await call(h, '/internal/v1/echo')).status;
  }
  assert.equal(status, 200);
});

test('a stream that is returned after its answer is gone is still run, with an aborted signal, so it can release what it holds', async () => {
  const gone = await open({ maxConcurrentRequests: 1 });
  const controller = new AbortController();
  const pending = openStream(gone, '/internal/v1/late-stream', controller.signal).catch(() => undefined);
  await gone.started.promise;
  controller.abort();
  await pending;
  await new Promise((resolve) => setTimeout(resolve, 30));
  gone.gate.open();
  for (let attempt = 0; attempt < 100 && !gone.late.ran; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(gone.late, { ran: true, aborted: true });
  // and its place is free again
  let status = 0;
  for (let attempt = 0; attempt < 100 && status !== 200; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    status = (await call(gone, '/internal/v1/echo')).status;
  }
  assert.equal(status, 200);
  const slow = await open({ requestTimeoutMs: 40 });
  const answer = await call(slow, '/internal/v1/late-stream');
  assert.equal(answer.status, 504);
  slow.gate.open();
  for (let attempt = 0; attempt < 100 && !slow.late.ran; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(slow.late, { ran: true, aborted: true });
});
