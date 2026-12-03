import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { rawRequest, call, callBytes, startHarness } from '../helpers/harness.ts';
import type { Harness } from '../helpers/harness.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { TEST_KEYS } from '../helpers/env.ts';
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

const error = (result: { json: unknown }): { code: string; message: string } => (result.json as { error: { code: string; message: string } }).error;

test('a valid request reaches the handler with context and body, and gets the standard headers', async () => {
  const h = await open();
  const result = await call(h, '/internal/v1/echo?x=1', { body: '{"a":1}', headers: { 'X-Request-Id': 'abcdef12-3456' } });
  assert.equal(result.status, 200);
  const data = (result.json as { data: { context: { groupId: string }; body: unknown } }).data;
  assert.equal(data.context.groupId, 'a'.repeat(24));
  assert.deepEqual(data.body, { a: 1 });
  assert.equal(result.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(result.headers.get('x-request-id'), 'abcdef12-3456');
  const line = h.lines.find((entry) => entry['message'] === 'request' && entry['path'] === '/internal/v1/echo');
  assert.ok(line);
  assert.equal(line['method'], 'POST');
  assert.equal(line['status'], 200);
  assert.equal(line['groupId'], 'a'.repeat(24));
  assert.equal(line['actorId'], 'b'.repeat(24));
  assert.equal(line['requestId'], 'abcdef12-3456');
  assert.equal(typeof line['durationMs'], 'number');
});

test('request ids: invalid incoming ones are replaced', async () => {
  const h = await open();
  const result = await call(h, '/internal/v1/echo', { headers: { 'X-Request-Id': 'bad id!' } });
  assert.match(result.headers.get('x-request-id') as string, /^[0-9a-f-]{36}$/);
});

test('content type may carry parameters and any case', async () => {
  const h = await open();
  assert.equal((await call(h, '/internal/v1/echo', { contentType: 'Application/JSON; charset=utf-8' })).status, 200);
});

test('404 unknown route and 405 wrong method', async () => {
  const h = await open();
  const unknown = await call(h, '/internal/v1/none');
  assert.equal(unknown.status, 404);
  assert.equal(error(unknown).code, 'NOT_FOUND');
  assert.equal((await call(h, '/other', { token: false })).status, 404);
  const wrong = await call(h, '/internal/v1/echo', { method: 'GET', token: false });
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'POST');
  assert.equal(error(wrong).code, 'METHOD_NOT_ALLOWED');
});

test('415 unsupported content type', async () => {
  const h = await open();
  assert.equal((await call(h, '/internal/v1/echo', { contentType: 'text/plain' })).status, 415);
  const missing = await call(h, '/internal/v1/echo', { contentType: null });
  assert.equal(missing.status, 415);
  assert.equal(error(missing).code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('413 by declared length and by bytes counted while they arrive', async () => {
  const h = await open();
  const big = JSON.stringify({ pad: 'x'.repeat(2000) });
  const declared = await call(h, '/internal/v1/echo', { body: big });
  assert.equal(declared.status, 413);
  assert.equal(error(declared).code, 'PAYLOAD_TOO_LARGE');
  // chunked: no Content-Length, the limit is enforced on the stream
  const status = await new Promise<number>((resolve, reject) => {
    const req = rawRequest(h.port, '/internal/v1/echo', { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode as number);
    });
    req.on('error', reject);
    req.write('{"pad":"' + 'x'.repeat(600));
    req.write('x'.repeat(600));
    req.end('"}');
  });
  assert.equal(status, 413);
});

test('401 for missing, wrong, replayed or foreign tokens, with one fixed body', async () => {
  const h = await open();
  const bodies = new Set<string>();
  const noToken = await call(h, '/internal/v1/echo', { token: false });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.headers.get('www-authenticate'), 'Bearer');
  bodies.add(JSON.stringify(noToken.json));
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(h.clock.now / 1000), target: '/internal/v1/echo', body: '{}' });
  const send = async (token: string, body = '{}'): Promise<number> => {
    const response = await fetch(`${h.base}/internal/v1/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body });
    bodies.add(JSON.stringify(await response.json()));
    return response.status;
  };
  assert.equal(await send(signed.token, '{"other":1}'), 401);
  assert.equal(await send(signed.token), 200);
  assert.equal(await send(signed.token), 401);
  assert.equal(await send('a.b.c'), 401);
  assert.equal(bodies.size, 2);
  assert.ok([...bodies].some((body) => body === '{"error":{"code":"UNAUTHORIZED","message":"Authentication required"}}'));
  const reasons = h.lines.filter((entry) => entry['message'] === 'token rejected').map((entry) => entry['reason']);
  assert.ok(reasons.includes('jti already used'));
  assert.ok(!JSON.stringify(h.lines).includes(signed.token));
});

test('400 for invalid JSON and for non-object bodies (after the token is checked)', async () => {
  const h = await open();
  for (const body of ['{nope', '[]', 'null', '1', '']) {
    const result = await call(h, '/internal/v1/echo', { body });
    assert.equal(result.status, 400, body);
    assert.equal(error(result).code, 'BAD_REQUEST');
  }
  // a bad body with a bad token is a 401, not a 400
  assert.equal((await call(h, '/internal/v1/echo', { body: '{nope', token: false })).status, 401);
});

test('handler failures: HttpError, unavailable cluster and unexpected errors never leak internals', async () => {
  const h = await open();
  const known = await call(h, '/internal/v1/http');
  assert.equal(known.status, 422);
  assert.equal(error(known).code, 'VALIDATION_FAILED');
  const detailed = await call(h, '/internal/v1/details');
  assert.equal(detailed.status, 422);
  assert.deepEqual(detailed.json, { error: { code: 'VALIDATION_ERROR', message: 'Invalid body', details: [{ field: 'queries.0.id', issue: 'format' }] } });
  const cluster = await call(h, '/internal/v1/cluster');
  assert.equal(cluster.status, 503);
  assert.equal(error(cluster).code, 'CLUSTER_UNAVAILABLE');
  const boom = await call(h, '/internal/v1/boom');
  assert.equal(boom.status, 500);
  assert.deepEqual(boom.json, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  assert.ok(!JSON.stringify(boom.json).includes('SECRET'));
  const logged = h.lines.find((entry) => entry['message'] === 'unhandled error');
  assert.ok(logged);
  assert.equal(logged['requestId'], boom.headers.get('x-request-id'));
});

test('503 BUSY above the concurrency limit, before the body is read', async () => {
  const h = await open({ maxConcurrentRequests: 1 });
  const first = call(h, '/internal/v1/gate');
  await h.started.promise;
  const busy = await call(h, '/internal/v1/echo');
  assert.equal(busy.status, 503);
  assert.equal(error(busy).code, 'BUSY');
  assert.equal(busy.headers.get('retry-after'), '1');
  h.gate.open();
  assert.equal((await first).status, 200);
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});

test('503 BUSY when the replay cache is full', async () => {
  const h = await open({ maxJtis: 1 });
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
  const full = await call(h, '/internal/v1/echo');
  assert.equal(full.status, 503);
  assert.equal(error(full).code, 'BUSY');
  assert.equal(full.headers.get('retry-after'), '1');
});

test('the signal aborts when the client closes the connection', async () => {
  const h = await open();
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(h.clock.now / 1000), target: '/internal/v1/watch', body: '{}' });
  const req = rawRequest(h.port, '/internal/v1/watch', { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}`, 'Content-Length': '2' });
  req.on('error', () => undefined);
  req.end('{}');
  await h.started.promise;
  req.destroy();
  for (let i = 0; i < 100 && !h.aborted.value; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(h.aborted.value, true);
});

test('a client that disconnects while sending the body is dropped quietly', async () => {
  const h = await open();
  await new Promise<void>((resolve) => {
    const req = rawRequest(h.port, '/internal/v1/echo', { 'Content-Type': 'application/json', 'Content-Length': '100' });
    req.on('error', () => resolve());
    req.write('{"a"');
    setTimeout(() => req.destroy(), 30);
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});

test('504 TIMEOUT when the handler outlives REQUEST_TIMEOUT_MS', async () => {
  const h = await open({ requestTimeoutMs: 50 });
  const result = await call(h, '/internal/v1/hang');
  assert.equal(result.status, 504);
  assert.equal(error(result).code, 'TIMEOUT');
});

test('health: live, ready (cached 5 s), failing ready, no auth, GET only', async () => {
  const h = await open();
  assert.deepEqual((await call(h, '/health/live', { method: 'GET', token: false })).json, { status: 'ok' });
  assert.deepEqual((await call(h, '/health/ready', { method: 'GET', token: false })).json, { status: 'ok' });
  assert.deepEqual((await call(h, '/health/ready?x=1', { method: 'GET', token: false })).json, { status: 'ok' });
  assert.equal(h.pings.count, 1);
  h.pings.fail = true;
  h.clock.now += 6000;
  const down = await call(h, '/health/ready', { method: 'GET', token: false });
  assert.equal(down.status, 503);
  assert.deepEqual(down.json, { status: 'unavailable' });
  assert.equal(h.pings.count, 2);
  assert.equal((await call(h, '/health/ready', { method: 'GET', token: false })).status, 503);
  assert.equal(h.pings.count, 2);
  h.pings.fail = false;
  h.clock.now += 6000;
  assert.equal((await call(h, '/health/ready', { method: 'GET', token: false })).status, 200);
  const wrong = await call(h, '/health/live', { method: 'POST', token: false });
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'GET');
  assert.ok(h.lines.some((entry) => entry['message'] === 'readiness ping failed'));
});

test('concurrent readiness probes share one ping', async () => {
  const h = await open();
  await Promise.all([1, 2, 3].map(() => call(h, '/health/ready', { method: 'GET', token: false })));
  assert.equal(h.pings.count, 1);
});

test('listen fails when the port is taken', async () => {
  const h = await open();
  const clash = createStatsServer({
    router: createRouter([]),
    verifier: { verify: () => assert.fail('no request is expected') },
    logger: createLogger({ level: 'error', write: () => undefined, now: Date.now }),
    pingCommon: async () => undefined,
    bodyLimitBytes: 1024,
    maxConcurrentRequests: 1,
    requestTimeoutMs: 1000,
    now: Date.now,
  });
  await assert.rejects(clash.listen(h.port, '127.0.0.1'), /EADDRINUSE/);
});

test('close is idempotent, drains requests in progress and then refuses connections', async () => {
  const h = await startHarness();
  const pending = call(h, '/internal/v1/gate');
  await h.started.promise;
  const closing = h.server.close(5000);
  assert.equal(h.server.close(5000), closing);
  h.gate.open();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('connection'), 'close');
  await closing;
  await assert.rejects(fetch(`${h.base}/health/live`));
});

test('close cuts the connections still open after the grace period', async () => {
  const h = await startHarness();
  const pending = call(h, '/internal/v1/hang').then(
    () => 'answered',
    () => 'cut',
  );
  await h.started.promise;
  await h.server.close(50);
  assert.equal(await pending, 'cut');
});

test('an unexpected failure of the handling itself is logged and the connection dropped', async () => {
  const lines: string[] = [];
  const base = createLogger({ level: 'debug', write: (line) => lines.push(line), now: Date.now });
  const h = await open({
    logger: {
      ...base,
      warn: (message, fields) => {
        if (message === 'token rejected') {
          throw new Error('logger down');
        }
        base.warn(message, fields);
      },
    },
  });
  await assert.rejects(call(h, '/internal/v1/echo', { token: false }));
  assert.ok(lines.some((line) => line.includes('request handling failed')));
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});

test('a request without Content-Type is a 415', async () => {
  const h = await open();
  const status = await new Promise<number>((resolve, reject) => {
    const req = rawRequest(h.port, '/internal/v1/echo', { 'Content-Length': '2' });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode as number);
    });
    req.on('error', reject);
    req.end('{}');
  });
  assert.equal(status, 415);
});

test('a token of 1000 places (about 36 KB) fits the header limit', async () => {
  const h = await open();
  const places = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(24, '0'));
  const result = await call(h, '/internal/v1/echo', { token: { ctx: { places } } });
  assert.equal(result.status, 200);
});

test('a file result is sent as it is: status, headers, exact length, no envelope', async () => {
  const h = await open();
  const result = await callBytes(h, '/internal/v1/file');
  assert.equal(result.status, 200);
  assert.equal(result.body.toString(), 'a;b\r\n1;2\r\n');
  assert.equal(result.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(result.headers.get('content-length'), '10');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(result.headers.get('content-disposition'), null);
  assert.ok(result.headers.get('x-request-id'));
});

test('a file in flight while the server closes asks the client to close the connection', async () => {
  const h = await open();
  const pending = callBytes(h, '/internal/v1/gate-file');
  await h.started.promise;
  const closing = h.server.close(5000);
  h.gate.open();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(result.body.toString(), '%PDF-');
  assert.equal(result.headers.get('connection'), 'close');
  await closing;
});

test('an HttpError can carry response headers', async () => {
  const h = await open();
  const result = await call(h, '/internal/v1/headers');
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('retry-after'), '1');
  assert.equal(error(result).code, 'BUSY');
});

test('the system context (group of all zeros) is accepted only on the catalog and guides routes, elsewhere it is refused like an invalid token', async () => {
  const h = await open();
  const system = { ctx: { groupId: '0'.repeat(24), actor: { kind: 'user', id: '0'.repeat(24), role: 'SA' }, places: 'all' } };
  const refused = await call(h, '/internal/v1/echo', { token: system });
  assert.equal(refused.status, 401);
  assert.equal(error(refused).code, 'UNAUTHORIZED');
  assert.equal(refused.headers.get('www-authenticate'), 'Bearer');
  assert.equal((await call(h, '/internal/v1/echo')).status, 200);
});
