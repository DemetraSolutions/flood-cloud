import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { inGroupTransaction } from '../../src/db/session-databases.ts';
import { closeClusters } from '../../src/db/clusters.ts';
import { recordStoreEvent } from '../../src/modules/store-events/store-events.record.ts';
import { run, SHUTDOWN_TIMEOUT_MS } from '../../src/server.ts';
import type { ProcessLike, RunningServer } from '../../src/server.ts';
import { accessFor } from '../helpers/group-access.ts';
import { dropMongoEnvDatabases, mongoEnv, openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { openSse } from '../helpers/sse.ts';
import type { SseClient, SseEvent } from '../helpers/sse.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';
import { announceTo } from '../helpers/store-stream.ts';

/**
 * The stream of the events with real server processes (step OP2): one store connected to a process that is killed without warning, and the events born in the meantime read from the other. The processes run `node src/server.ts` over the databases of the test.
 */
const SERVER = fileURLToPath(new URL('../../src/server.ts', import.meta.url));
const STREAM = '/v1/store-context/events/stream';
const EVENTS = '/v1/store-context/events';

let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
const own = () => world.group(0).ownPlaceId;
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const named = (name: string) => (event: SseEvent) => event.name === name;

/** Every child process and every stream the tests started, so that none is left behind. */
const children: Array<{ child: ChildProcess; exited: Promise<number | null>; cwd: string }> = [];
const streams: SseClient[] = [];

interface Child {
  readonly baseUrl: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | null>;
  readonly stdout: () => string;
}

/** Starts `node src/server.ts` in an empty directory (no `.env`), on a port the system gives, and waits for its start log. */
async function startChild(): Promise<Child> {
  const cwd = await mkdtemp(join(tmpdir(), 'flood-stream-'));
  const env = mongoEnv({ DB_NAME_PREFIX: ctx.prefix, PORT: '0', SHUTDOWN_DRAIN_MS: '0' }) as Record<string, string>;
  const child = spawn(process.execPath, [SERVER], { cwd, env: { ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}), ...env } as NodeJS.ProcessEnv });
  let stdout = '';
  let stderr = '';
  const exited = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
  children.push({ child, exited, cwd });
  child.stderr!.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const found = /"port":(\d+)[^\n]*"msg":"server started"/.exec(stdout)?.[1];
      if (found !== undefined) {
        resolve(found);
      }
    });
    void exited.then((code) => reject(new Error(`the server exited with ${String(code)} before it started: ${stderr}${stdout}`)));
  });
  return { baseUrl: `http://127.0.0.1:${port}`, child, exited, stdout: () => stdout };
}

const open = async (base: string): Promise<SseClient> => {
  const client = await openSse(`${base}${STREAM}`, { authorization: `Bearer ${store.key}` });
  streams.push(client);
  return client;
};

/** Records one event and announces it, as the writer of an order does after the commit. */
async function emit(n: number): Promise<number> {
  const groupId = world.group(0).groupId;
  const principal = principalOf('SA', { groupId });
  const access = (await accessFor(principal, groupId))!;
  const seq = await inGroupTransaction(principal, access, ctx.databases, (session) => recordStoreEvent(ctx.databases, session, principal, access, own(), { type: 'order.created', resourceId: oid(n) }, new Date()));
  await announceTo(ctx)(groupId, own(), seq);
  return seq;
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, {});
  store = await world.activate(own());
});
after(async () => {
  for (const client of streams) {
    client.abort();
  }
  for (const { child, exited, cwd } of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
    await exited;
    await rm(cwd, { recursive: true, force: true });
  }
  await world.office.close();
  await ctx.cleanup();
  await dropMongoEnvDatabases();
});

describe('the stream of the events across real processes', () => {
  it('loses nothing when the process of the store is killed: the events born meanwhile are read from the other process, and the stream of that one goes on', async () => {
    const first = await startChild();
    const second = await startChild();
    const stream = await open(first.baseUrl);
    assert.deepEqual((await stream.waitFor(named('ready'))).data, { last: 0, heartbeatSeconds: 15 });
    await emit(1);
    assert.deepEqual((await stream.waitFor(named('sync'), 10_000)).data, { last: 1 });
    first.child.kill('SIGKILL');
    await first.exited;
    await stream.ended(10_000);
    assert.equal(stream.how(), 'error', 'the connection broke, the server said nothing');
    await emit(2);
    await emit(3);
    const reconnected = await open(second.baseUrl);
    assert.deepEqual((await reconnected.waitFor(named('ready'))).data, { last: 3, heartbeatSeconds: 15 });
    const read = await fetch(`${second.baseUrl}${EVENTS}?after=1`, { headers: { authorization: `Bearer ${store.key}` } });
    assert.equal(read.status, 200);
    assert.deepEqual(((await read.json()) as { data: Array<{ seq: number }> }).data.map((event) => event.seq), [2, 3]);
    // The other process is a live listener of the change stream: an event announced now reaches the new connection.
    await emit(4);
    assert.deepEqual((await reconnected.waitFor(named('sync'), 10_000)).data, { last: 4 });
    // The shutdown of that process ends the stream with a word and the exit is clean.
    second.child.kill('SIGTERM');
    const close = (await reconnected.waitFor(named('close'), 10_000)).data as { reason: string; retryAfterMs: number };
    assert.equal(close.reason, 'shutdown');
    assert.equal(await second.exited, 0);
    assert.match(second.stdout(), /shutdown completed/);
  });
});

type Listener = (...args: unknown[]) => void;

describe('run with a stream open', () => {
  it('ends with exit 0 and the stream closed with shutdown, without waiting for the forced exit', async () => {
    const out: string[] = [];
    const exits: number[] = [];
    const listeners = new Map<string, Listener>();
    let signalExit: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => (signalExit = resolve));
    const proc: ProcessLike = {
      env: mongoEnv({ DB_NAME_PREFIX: ctx.prefix, PORT: '0', SHUTDOWN_DRAIN_MS: '0', HOST: '127.0.0.1' }),
      stdout: { write: (text) => out.push(text) },
      stderr: { write: (text) => out.push(text) },
      loadEnvFile: () => undefined,
      exit: (code) => {
        exits.push(code);
        signalExit();
      },
      on: (event, listener) => void listeners.set(event, listener),
    };
    const running = (await run(proc)) as RunningServer;
    assert.ok(running);
    try {
      const stream = await open(`http://127.0.0.1:${String((running.server.address() as AddressInfo).port)}`);
      await stream.waitFor(named('ready'));
      const started = Date.now();
      (listeners.get('SIGTERM') as Listener)();
      const close = (await stream.waitFor(named('close'), 10_000)).data as { reason: string };
      assert.equal(close.reason, 'shutdown');
      await exited;
      assert.deepEqual(exits, [0]);
      assert.ok(Date.now() - started < SHUTDOWN_TIMEOUT_MS / 2, 'the shutdown did not wait for the forced exit');
      assert.match(out.join(''), /shutdown completed/);
    } finally {
      await running.clusterConnections;
      await closeClusters(running.clusters, () => undefined);
      if (running.server.listening) {
        await new Promise<void>((resolve) => {
          running.server.close(() => resolve());
          running.server.closeAllConnections();
        });
      }
    }
  });
});
