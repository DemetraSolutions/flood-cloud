import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { MongoClient } from 'mongodb';
import type { ProcessLike } from '../../src/main.ts';
import { loadDotEnv, startService } from '../../src/main.ts';
import { freePort, mongoEnv, validEnv } from '../helpers/env.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { signToken } from '../helpers/keys.ts';
import { testMongoUri } from '../helpers/mongo.ts';

interface FakeProcess extends ProcessLike {
  readonly out: string[];
  readonly err: string[];
  readonly exits: number[];
  readonly listeners: Map<string, (...args: unknown[]) => void>;
}

function fakeProcess(env: Record<string, string | undefined>, loadEnvFile: (path: string) => void = () => undefined): FakeProcess {
  const out: string[] = [];
  const err: string[] = [];
  const exits: number[] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    env,
    out,
    err,
    exits,
    listeners,
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    loadEnvFile,
    exit: (code) => void exits.push(code),
    on: (event, listener) => void listeners.set(event, listener),
  };
}

test('loadDotEnv ignores a missing file and rethrows anything else', () => {
  loadDotEnv({ loadEnvFile: () => undefined });
  loadDotEnv({
    loadEnvFile: () => {
      throw Object.assign(new Error('no file'), { code: 'ENOENT' });
    },
  });
  assert.throws(
    () =>
      loadDotEnv({
        loadEnvFile: () => {
          throw Object.assign(new Error('denied'), { code: 'EACCES' });
        },
      }),
    /denied/,
  );
  assert.throws(
    () =>
      loadDotEnv({
        loadEnvFile: () => {
          throw 'not an error';
        },
      }),
    (error: unknown) => error === 'not an error',
  );
});

test('an invalid configuration is reported by variable, without values, and exits 1', async () => {
  const proc = fakeProcess({ APP_ENV: 'development', MONGODB_STATS_URI: 'nope-secret' });
  assert.equal(await startService(proc), undefined);
  assert.deepEqual(proc.exits, [1]);
  const text = proc.err.join('');
  assert.match(text, /STATS_TOKEN_PUBLIC_KEY/);
  assert.match(text, /MONGODB_STATS_URI/);
  assert.doesNotMatch(text, /nope-secret/);
});

test('production refuses to start next to a .env file', async () => {
  const proc = fakeProcess(validEnv({ APP_ENV: 'production', MONGODB_STATS_URI: 'mongodb+srv://u:p@h.example/' }));
  assert.equal(await startService(proc, { dotEnvExists: () => true }), undefined);
  assert.deepEqual(proc.exits, [1]);
  assert.match(proc.out.join(''), /\.env file exists/);
});

test('production without a .env file goes on to connect (and fails here: the test MongoDB has no TLS)', async () => {
  const proc = fakeProcess(validEnv({ APP_ENV: 'production', MONGODB_STATS_URI: `${testMongoUri()}&tls=true`, MONGODB_SERVER_SELECTION_TIMEOUT_MS: '1000' }));
  assert.equal(await startService(proc), undefined);
  assert.deepEqual(proc.exits, [1]);
  assert.match(proc.out.join(''), /MongoDB is not available/);
});

test('a connection string the driver cannot parse is a startup failure', async () => {
  const proc = fakeProcess(validEnv({ MONGODB_STATS_URI: 'mongodb://127.0.0.1:99999999/' }));
  assert.equal(await startService(proc), undefined);
  assert.deepEqual(proc.exits, [1]);
  assert.match(proc.out.join(''), /client cannot be created/);
});

test('an unreachable common cluster ends the startup', async () => {
  const proc = fakeProcess(validEnv({ MONGODB_STATS_URI: 'mongodb://127.0.0.1:1/?directConnection=true', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '1000' }));
  assert.equal(await startService(proc), undefined);
  assert.deepEqual(proc.exits, [1]);
  assert.match(proc.out.join(''), /MongoDB is not available/);
});

test('clusters other than the common one connect in the background; a failure there is only logged', async () => {
  const port = await freePort();
  const proc = fakeProcess(
    mongoEnv({
      MONGODB_STATS_URI: undefined,
      MONGODB_CLUSTERS: 'main,down',
      MONGODB_STATS_URI_MAIN: testMongoUri(),
      MONGODB_STATS_URI_DOWN: 'mongodb://127.0.0.1:1/?directConnection=true',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '1000',
      PORT: String(port),
    }),
  );
  const service = await startService(proc);
  assert.ok(service);
  for (let i = 0; i < 50 && !proc.out.join('').includes('cluster connection failed'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const text = proc.out.join('');
  assert.match(text, /cluster connection failed/);
  assert.match(text, /"clusterId":"down"/);
  assert.doesNotMatch(text, /mongodb:\/\//);
  await service.shutdown('test');
  assert.deepEqual(proc.exits, [0]);
});

test('a port already in use ends the startup and releases the clients', async () => {
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, resolve));
  const port = (blocker.address() as { port: number }).port;
  try {
    const proc = fakeProcess(mongoEnv({ PORT: String(port) }));
    assert.equal(await startService(proc), undefined);
    assert.deepEqual(proc.exits, [1]);
    assert.match(proc.out.join(''), /cannot listen/);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('starts, serves health and an authenticated route lookup, and stops in order on SIGTERM', async () => {
  const port = await freePort();
  const proc = fakeProcess(mongoEnv({ PORT: String(port) }));
  const service = await startService(proc);
  assert.ok(service);
  assert.equal(service.port, port);
  assert.match(proc.out.join(''), /stats service started/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health/live`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health/ready`)).status, 200);
  // no business route exists in the skeleton: even a well-signed request is a 404
  const signed = signToken(TEST_KEYS, { target: '/internal/v1/anything' });
  const unknown = await fetch(`http://127.0.0.1:${port}/internal/v1/anything`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}` }, body: '{}' });
  assert.equal(unknown.status, 404);
  assert.deepEqual([...proc.listeners.keys()].sort(), ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']);
  const term = proc.listeners.get('SIGTERM') as () => void;
  term();
  await service.shutdown('again');
  assert.deepEqual(proc.exits, [0]);
  assert.match(proc.out.join(''), /stats service stopped/);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/health/live`));
});

test('SIGINT shuts down too; a failing client close exits 1', async () => {
  const port = await freePort();
  const proc = fakeProcess(mongoEnv({ PORT: String(port) }));
  const service = await startService(proc, {
    clientFactory: (uri, options) => {
      const client = new MongoClient(uri, options);
      const close = client.close.bind(client);
      client.close = async () => {
        await close();
        throw new Error('close failed');
      };
      return client;
    },
  });
  assert.ok(service);
  (proc.listeners.get('SIGINT') as () => void)();
  await service.shutdown('SIGINT');
  assert.deepEqual(proc.exits, [1]);
  assert.match(proc.out.join(''), /closing a MongoDB client failed/);
});

test('uncaught exceptions and unhandled rejections are logged and exit 1', async () => {
  const port = await freePort();
  const proc = fakeProcess(mongoEnv({ PORT: String(port) }));
  const service = await startService(proc);
  assert.ok(service);
  (proc.listeners.get('uncaughtException') as (e: unknown) => void)(new Error('x'));
  (proc.listeners.get('unhandledRejection') as (e: unknown) => void)('why');
  assert.deepEqual(proc.exits, [1, 1]);
  assert.match(proc.out.join(''), /uncaught exception/);
  assert.match(proc.out.join(''), /unhandled rejection/);
  await service.shutdown('test');
});

test('the real process starts from `node src/main.ts` and stops on SIGTERM with exit code 0', async () => {
  const port = await freePort();
  const env = mongoEnv({ PORT: String(port) });
  const child = spawn(process.execPath, ['src/main.ts'], {
    cwd: new URL('../..', import.meta.url),
    // NODE_V8_COVERAGE is forwarded so the test runner merges the child's coverage.
    env: { PATH: process.env['PATH'], NODE_V8_COVERAGE: process.env['NODE_V8_COVERAGE'], ...env } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  try {
    for (let i = 0; i < 150 && !stdout.includes('stats service started'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/health/ready`)).status, 200);
    child.kill('SIGTERM');
    assert.equal(await exited, 0);
    assert.match(stdout, /stats service stopped/);
    assert.equal(stderr, '');
  } finally {
    child.kill('SIGKILL');
  }
});
