import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import { createRouter, INTERNAL_PREFIX } from '../../src/http/router.ts';
import { PassThrough } from 'node:stream';
import { readBody } from '../../src/http/body.ts';
import { createRoutes } from '../../src/routes.ts';
import { createLogger } from '../../src/logger.ts';
import { commonDatabaseName, groupDatabaseName } from '../../src/db/names.ts';
import { REDACTED, Secret } from '../../src/secret.ts';

test('Secret never prints its value', () => {
  const secret = new Secret('mongodb://u:pw@h/');
  assert.equal(secret.reveal(), 'mongodb://u:pw@h/');
  assert.equal(`${secret}`, REDACTED);
  assert.equal(JSON.stringify({ secret }), `{"secret":"${REDACTED}"}`);
  assert.equal(inspect(secret), REDACTED);
});

test('database names', () => {
  const names = { prefix: 'p_', appEnv: 'production' } as const;
  assert.equal(commonDatabaseName(names), 'p_production_common');
  assert.equal(groupDatabaseName(names, 'a'.repeat(24)), `p_production_${'a'.repeat(24)}`);
  assert.throws(() => groupDatabaseName(names, 'A'.repeat(24)), /Invalid group id/);
  assert.throws(() => groupDatabaseName(names, '../x'), /Invalid group id/);
});

test('HttpError carries status, code and message', () => {
  const error = new HttpError(422, 'X', 'msg');
  assert.deepEqual([error.status, error.code, error.message, error.name, error.details], [422, 'X', 'msg', 'HttpError', undefined]);
  assert.deepEqual(new HttpError(422, 'X', 'msg', [{ field: 'a', issue: 'b' }]).details, [{ field: 'a', issue: 'b' }]);
});

test('router: exact match, 405 and validation of the registered paths', () => {
  const handler = async (): Promise<unknown> => null;
  const router = createRouter([{ method: 'POST', path: `${INTERNAL_PREFIX}a`, handler }]);
  assert.deepEqual(router.lookup('POST', '/internal/v1/a'), { kind: 'found', handler });
  assert.deepEqual(router.lookup('GET', '/internal/v1/a'), { kind: 'method-not-allowed', allow: 'POST' });
  assert.deepEqual(router.lookup('POST', '/internal/v1/a/'), { kind: 'not-found' });
  assert.deepEqual(router.lookup('POST', '/internal/v1/b'), { kind: 'not-found' });
  assert.throws(() => createRouter([{ method: 'POST', path: '/v1/a', handler }]), /under/);
  assert.throws(() => createRouter([{ method: 'POST', path: '/internal/v1/a?x', handler }]), /under/);
  assert.throws(() => createRouter([{ method: 'POST', path: '/internal/v1/a', handler }, { method: 'POST', path: '/internal/v1/a', handler }]), /Duplicate/);
  const routes = createRoutes(undefined as never, { queryMaxTimeMs: 1000 });
  assert.deepEqual(routes.map(({ method, path }) => [method, path]), [['POST', '/internal/v1/catalog'], ['POST', '/internal/v1/guides'], ['POST', '/internal/v1/query'], ['POST', '/internal/v1/query/stream'], ['POST', '/internal/v1/views'], ['POST', '/internal/v1/views/stream'], ['POST', '/internal/v1/export'], ['POST', '/internal/v1/export/stream'], ['POST', '/internal/v1/advanced-report'], ['POST', '/internal/v1/advanced-report/stream'], ['POST', '/internal/v1/advanced-report/export'], ['POST', '/internal/v1/advanced-report/export/stream'], ['POST', '/internal/v1/compare'], ['POST', '/internal/v1/compare/stream'], ['POST', '/internal/v1/compare/export'], ['POST', '/internal/v1/compare/export/stream'], ...['customers', 'customers/stream', 'customers/export', 'customers/export/stream', 'customer', 'customer/stream', 'overview', 'overview/stream', 'overview/export', 'overview/export/stream', 'birthdays', 'birthdays/stream', 'birthdays/export', 'birthdays/export/stream', 'eligibility', 'tags/preview', 'tags/preview/stream', 'segments/preview', 'segments/preview/stream', 'trends', 'trends/stream'].map((path) => ['POST', `/internal/v1/crm/${path}`])]);
});

test('logger: levels, redaction, errors, depth and bigint', () => {
  const lines: Array<Record<string, unknown>> = [];
  const logger = createLogger({ level: 'info', write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>), now: () => 0 });
  logger.debug('hidden');
  logger.info('shown', {
    mongoUri: 'x',
    nested: { password: 'p', list: [1, { token: 't' }], deep: { a: { b: { c: { d: 1 } } } } },
    holder: new Secret('s'),
    big: 10n,
    err: Object.assign(new Error('boom'), { code: 11000 }),
    plain: new Error('plain'),
    codeless: Object.assign(new Error('c'), { code: {} }),
  });
  logger.warn('w');
  logger.error('e');
  assert.equal(lines.length, 3);
  const line = lines[0] as Record<string, any>;
  assert.equal(line['time'], '1970-01-01T00:00:00.000Z');
  assert.equal(line['mongoUri'], REDACTED);
  assert.equal(line['nested'].password, REDACTED);
  assert.equal(line['nested'].list[1].token, REDACTED);
  assert.equal(line['nested'].deep.a.b, '[truncated]');
  assert.equal(line['holder'], REDACTED);
  assert.equal(line['big'], '10');
  assert.deepEqual(line['err'], { name: 'Error', code: 11000, message: 'boom' });
  assert.deepEqual(line['plain'], { name: 'Error', message: 'plain' });
  assert.deepEqual(line['codeless'], { name: 'Error', message: 'c' });
});

test('readBody: collects, limits, and reports stream errors and early closes', async () => {
  const ok = new PassThrough();
  const done = readBody(ok, 10);
  ok.write('abc');
  ok.end('def');
  assert.equal((await done).toString(), 'abcdef');

  const big = new PassThrough();
  const tooBig = readBody(big, 4);
  big.write('abcde');
  await assert.rejects(tooBig, (error: unknown) => error instanceof HttpError && error.status === 413);
  big.write('more data is drained');
  big.end();

  const broken = new PassThrough();
  const failing = readBody(broken, 10);
  broken.destroy(new Error('socket error'));
  await assert.rejects(failing, /socket error/);

  const closed = new PassThrough();
  const early = readBody(closed, 10);
  closed.destroy();
  await assert.rejects(early, /closed the connection/);
});
