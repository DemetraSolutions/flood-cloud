import { randomInt, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KeysWorld } from '../helpers/api-keys.ts';
import { dropMongoEnvDatabases, mongoEnv, openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { RAISED_LIMITS, assertDevelopmentRun, createProxy, dropRunDatabases, seedOrderingWorld, startServerPod } from './support.ts';
import type { ServerPod } from './support.ts';

/**
 * Proof of step OP6: public orders are sent while real server processes are killed at random, and the Dart library of the store (`store-sdk/example/consumer.dart`) receives them. It is NOT a `*.test.ts` file: `npm test` never picks it up, run it with `npm run test:store-e2e`.
 *
 * Options (environment variable or `--name=value` argument): `ORDERS` (1000), `PODS` (3), `CONCURRENCY` (8), `KILL_MIN_S` (3), `KILL_MAX_S` (8), `RESTART_MIN_S` (1), `RESTART_MAX_S` (3), `TIMEOUT_MIN` (20), `SETTLE_TIMEOUT_S` (120), `PAUSE_MS` (pause of a worker between two orders, 800 on average: without it 1000 orders finish in seconds, before the first kill), `MIN_KILLS` (1: a run without a single kill proves nothing and fails), `DART` (path of the dart executable), `STORE_SDK_DIR` (where `example/consumer.dart` runs, `store-sdk/` by default).
 * Exit code 0 when every order has exactly one effect, 1 otherwise.
 */
const SDK_DIR = process.env['STORE_SDK_DIR'] ?? fileURLToPath(new URL('../../../store-sdk/', import.meta.url));
const FLAGS = new Map(process.argv.slice(2).map((argument) => {
  const [name = '', ...rest] = argument.replace(/^--/, '').split('=');
  return [name.toUpperCase().replaceAll('-', '_'), rest.join('=')] as const;
}));

/** Reads a positive number option from the arguments, then the environment, then the default. */
function option(name: string, fallback: number): number {
  const raw = FLAGS.get(name) ?? process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number`);
  }
  return value;
}

const ORDERS = option('ORDERS', 1000);
const PODS = option('PODS', 3);
const CONCURRENCY = option('CONCURRENCY', 8);
const KILL_MIN_MS = option('KILL_MIN_S', 3) * 1000;
const KILL_MAX_MS = option('KILL_MAX_S', 8) * 1000;
const RESTART_MIN_MS = option('RESTART_MIN_S', 1) * 1000;
const RESTART_MAX_MS = option('RESTART_MAX_S', 3) * 1000;
const TIMEOUT_MS = option('TIMEOUT_MIN', 20) * 60_000;
const SETTLE_TIMEOUT_MS = option('SETTLE_TIMEOUT_S', 120) * 1000;
const PAUSE_MS = option('PAUSE_MS', 800);
const MIN_KILLS = option('MIN_KILLS', 1);
/** How long an order may keep answering `409` (an idempotency key left in progress by a killed process is held for five minutes). */
const BUSY_LIMIT_MS = 6 * 60_000;

const log = (message: string): void => void process.stdout.write(`[e2e ${new Date().toISOString().slice(11, 19)}] ${message}\n`);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const between = (min: number, max: number): number => (max <= min ? min : randomInt(min, max + 1));

/** Everything that must be released at the end, whatever happens. */
const cleanup: Array<() => Promise<void>> = [];
let running: Promise<void> | undefined;

// ---------------------------------------------------------------------------
// The server processes ("pods")
// ---------------------------------------------------------------------------

type Pod = ServerPod;

let childEnv: Record<string, string> = {};
const livePods: Pod[] = [];
const allPods: Pod[] = [];
let kills = 0;
let started = 0;

/** Starts one server process (see `support.ts`) and registers it as live. */
async function startPod(cwd: string): Promise<Pod> {
  const pod = await startServerPod(cwd, childEnv);
  allPods.push(pod);
  livePods.push(pod);
  started += 1;
  return pod;
}

/** Kills a process and waits until it is gone. */
async function killPod(pod: Pod): Promise<void> {
  if (pod.child.exitCode === null && pod.child.signalCode === null) {
    pod.child.kill('SIGKILL');
  }
  await pod.exited;
}

// ---------------------------------------------------------------------------
// The reverse proxy ("load balancer")
// ---------------------------------------------------------------------------

const balancer = createProxy(() => livePods);
let proxyPort = 0;

/** Starts the proxy on a port the system gives. */
async function startProxy(): Promise<void> {
  proxyPort = await balancer.start();
  cleanup.push(() => balancer.close());
}

// ---------------------------------------------------------------------------
// The world a place needs to accept public orders
// ---------------------------------------------------------------------------

interface Seeded {
  readonly world: KeysWorld;
  readonly placeId: string;
  readonly productId: string;
  readonly orderKey: string;
  readonly storeKey: string;
}

/** Seeds the world a place needs to accept public orders (see `support.ts`) and registers its cleanup. */
async function seedWorld(ctx: TestDatabases): Promise<Seeded> {
  const seeded = await seedOrderingWorld(ctx, { add: (step) => void cleanup.push(step), run: async () => undefined });
  return seeded;
}

// ---------------------------------------------------------------------------
// The Dart consumer
// ---------------------------------------------------------------------------

interface Consumer {
  readonly child: ChildProcess;
  readonly exited: Promise<number | null>;
  /** The highest `cursor` of an `applied` line. */
  cursor(): number;
  /** The highest `seq` of an `acknowledged` line, `null` before the first. */
  acknowledged(): number | null;
  readonly lines: string[];
  waitFor(test: () => boolean, timeoutMs: number, what: string): Promise<void>;
}

/** The dart executable: `DART`, else the one on the PATH. */
function dartExecutable(): string {
  const configured = FLAGS.get('DART') ?? process.env['DART'];
  if (configured !== undefined && configured !== '') {
    return configured;
  }
  if (spawnSync('dart', ['--version']).status === 0) {
    return 'dart';
  }
  throw new Error('dart was not found: put it on the PATH or set DART');
}

/** Starts the example consumer of the Dart library, in its own process group so that `dart run` and the program it launches end together. */
function startConsumer(baseUrl: string, files: { key: string; state: string; effects: string }): Consumer {
  const child = spawn(dartExecutable(), ['run', 'example/consumer.dart', '--base-url', baseUrl, '--key-file', files.key, '--state', files.state, '--effects', files.effects], { cwd: SDK_DIR, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
  const lines: string[] = [];
  let cursor = 0;
  let acknowledged: number | null = null;
  let pending = '';
  child.stdout!.on('data', (chunk: Buffer) => {
    pending += chunk.toString();
    for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      lines.push(line);
      lines.splice(0, Math.max(0, lines.length - 60));
      try {
        const event = JSON.parse(line) as { msg?: string; event?: string; cursor?: unknown; seq?: unknown };
        // The name of the line is in `msg` (the logger of the example); `event` is accepted too.
        const name = event.msg ?? event.event;
        if (name === 'applied' && typeof event.cursor === 'number') {
          cursor = Math.max(cursor, event.cursor);
        } else if (name === 'acknowledged' && typeof event.seq === 'number') {
          acknowledged = Math.max(acknowledged ?? 0, event.seq);
        }
      } catch {
        // Not a JSON line (a stray message of the Dart tool): kept in `lines` for the diagnosis, nothing to read from it.
      }
    }
  });
  child.stderr!.on('data', (chunk: Buffer) => {
    lines.push(...chunk.toString().split('\n').filter((line) => line !== '').map((line) => `stderr: ${line}`));
    lines.splice(0, Math.max(0, lines.length - 60));
  });
  const consumer: Consumer = {
    child,
    exited,
    lines,
    cursor: () => cursor,
    acknowledged: () => acknowledged,
    waitFor: async (test, timeoutMs, what) => {
      const deadline = Date.now() + timeoutMs;
      while (!test()) {
        if (child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`the consumer exited while waiting for ${what}: ${lines.slice(-15).join('\n')}`);
        }
        if (Date.now() > deadline) {
          throw new Error(`timeout waiting for ${what}: ${lines.slice(-15).join('\n')}`);
        }
        await sleep(100);
      }
    },
  };
  cleanup.push(async () => {
    const alive = (): boolean => child.exitCode === null && child.signalCode === null;
    if (alive()) {
      signalGroup(child, 'SIGTERM');
      await Promise.race([exited, sleep(10_000)]);
    }
    if (alive()) {
      signalGroup(child, 'SIGKILL');
    }
    await exited;
  });
  return consumer;
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    process.kill(-child.pid!, signal);
  } catch {
    // The group is already gone: nothing left to signal.
  }
}

// ---------------------------------------------------------------------------
// The sender of the orders
// ---------------------------------------------------------------------------

interface SendStats {
  retries: number;
  busy: number;
}

const stats: SendStats = { retries: 0, busy: 0 };
const created = new Map<string, string>();
const failures: string[] = [];

/** One order, retried with the same `Idempotency-Key` until it is created (201) or found again (200). Returns the id of the order. */
async function sendOrder(n: number, seeded: Seeded, abort: AbortSignal): Promise<string | null> {
  const reference = `E2E-${String(n)}-${randomUUID().slice(0, 8)}`;
  const key = randomUUID();
  const payload = JSON.stringify({
    placeId: seeded.placeId,
    reference,
    deliveryType: 'pickup',
    customer: { name: 'Proof Customer', telephone: '+39 333 0000000' },
    products: [{ productId: seeded.productId, quantity: 1, grossCents: 850 }],
    shippingCents: 0,
    discountCents: 0,
    totalCents: 850,
  });
  const busyDeadline = Date.now() + BUSY_LIMIT_MS;
  for (let attempt = 1; !abort.aborted; attempt += 1) {
    let wait = 250;
    try {
      const response = await fetch(`http://127.0.0.1:${String(proxyPort)}/public/v1/orders`, { method: 'POST', headers: { 'x-api-key': seeded.orderKey, 'idempotency-key': key, 'content-type': 'application/json' }, body: payload, signal: abort });
      const text = await response.text();
      if (response.status === 201 || response.status === 200) {
        return (JSON.parse(text) as { data: { id: string } }).data.id;
      }
      if (response.status === 429) {
        wait = Math.max(wait, Number(response.headers.get('retry-after') ?? '1') * 1000);
      } else if (response.status === 409 && Date.now() < busyDeadline && !text.includes('reused')) {
        // The key of a request killed in the middle stays in progress until it expires: the same key is the right thing to retry.
        stats.busy += 1;
        wait = 2000;
      } else if (response.status < 500) {
        failures.push(`order ${String(n)}: HTTP ${String(response.status)} ${text.slice(0, 300)}`);
        return null;
      }
    } catch (error) {
      if (abort.aborted) {
        return null;
      }
      void error;
    }
    stats.retries += 1;
    await sleep(wait);
  }
  return null;
}

// ---------------------------------------------------------------------------
// The proof
// ---------------------------------------------------------------------------

/** Reads the position of the place from the cloud through the proxy, with the store key (the key goes in the header, never printed). */
async function cloudPosition(storeKey: string): Promise<{ last: number; acknowledged: number | null } | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(proxyPort)}/v1/store-context/events/position`, { headers: { authorization: `Bearer ${storeKey}` } });
    return response.status === 200 ? ((await response.json()) as { data: { last: number; acknowledged: number | null } }).data : null;
  } catch {
    return null;
  }
}

async function main(): Promise<boolean> {
  const begin = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => {
    failures.push('overall timeout');
    abort.abort();
  }, TIMEOUT_MS);
  cleanup.push(async () => clearTimeout(timer));
  const dir = await mkdtemp(join(tmpdir(), 'flood-e2e-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const files = { key: join(dir, 'store.key'), state: join(dir, 'state.json'), effects: join(dir, 'effects.jsonl') };

  const ctx = await openTestDatabases();
  cleanup.push(async () => {
    // Only the databases of this run (checked one by one), then the client.
    try {
      await dropRunDatabases(ctx.client, ctx.prefix);
    } finally {
      await ctx.client.close();
    }
    await dropMongoEnvDatabases();
  });
  log('seeding the world');
  const seeded = await seedWorld(ctx);
  await writeFile(files.key, seeded.storeKey, { mode: 0o600 });
  await writeFile(files.effects, '');
  childEnv = { ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}), ...(mongoEnv({ ...RAISED_LIMITS, DB_NAME_PREFIX: ctx.prefix, PORT: '0', SHUTDOWN_DRAIN_MS: '0' }) as Record<string, string>) };
  // Only disposable development databases: refused before any server process starts.
  assertDevelopmentRun(ctx.prefix, childEnv);

  log(`starting ${String(PODS)} server processes and the proxy`);
  const podDir = await mkdtemp(join(tmpdir(), 'flood-e2e-pod-'));
  cleanup.push(() => rm(podDir, { recursive: true, force: true }));
  cleanup.push(async () => {
    for (const pod of allPods) {
      await killPod(pod);
    }
  });
  await Promise.all(Array.from({ length: PODS }, () => startPod(podDir)));
  await startProxy();

  log('starting the Dart consumer');
  const consumer = startConsumer(`http://127.0.0.1:${String(proxyPort)}`, files);
  await consumer.waitFor(() => consumer.acknowledged() !== null, 120_000, 'the first acknowledgement');
  log('the consumer is connected and acknowledged position 0');

  // Chaos: kill a random pod now and then (never the last live one) and bring it back after a pause.
  let chaos = true;
  const chaosLoop = (async () => {
    while (chaos) {
      await sleep(between(KILL_MIN_MS, KILL_MAX_MS));
      if (!chaos || livePods.length < 2) {
        continue;
      }
      const victim = livePods[randomInt(livePods.length)]!;
      livePods.splice(livePods.indexOf(victim), 1);
      kills += 1;
      await killPod(victim);
      await sleep(between(RESTART_MIN_MS, RESTART_MAX_MS));
      if (chaos) {
        await startPod(podDir);
      }
    }
  })();

  log(`sending ${String(ORDERS)} orders with ${String(CONCURRENCY)} workers`);
  let next = 0;
  const progress = setInterval(() => log(`orders ${String(created.size)}/${String(ORDERS)}, kills ${String(kills)}, retries ${String(stats.retries)}, cursor ${String(consumer.cursor())}`), 10_000);
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < ORDERS && !abort.signal.aborted && failures.length === 0) {
        const n = (next += 1);
        const id = await sendOrder(n, seeded, abort.signal);
        if (id !== null) {
          created.set(id, `order ${String(n)}`);
        }
        await sleep(between(Math.floor(PAUSE_MS / 2), Math.floor((PAUSE_MS * 3) / 2)));
      }
    }),
  );
  clearInterval(progress);
  chaos = false;
  await chaosLoop;
  if (livePods.length === 0) {
    await startPod(podDir);
  }

  log('orders sent, waiting for the consumer and the cloud to settle');
  let last = 0;
  let acked: number | null = null;
  const settleUntil = Date.now() + SETTLE_TIMEOUT_MS;
  while (Date.now() < settleUntil && !abort.signal.aborted) {
    const position = await cloudPosition(seeded.storeKey);
    if (position !== null) {
      last = position.last;
      acked = position.acknowledged;
      if (last >= created.size && consumer.cursor() === last && acked === last) {
        break;
      }
    }
    await sleep(500);
  }
  const settled = last > 0 && consumer.cursor() === last && acked === last;

  const effectKeys = (await readFile(files.effects, 'utf8')).split('\n').filter((line) => line !== '').map((line) => (JSON.parse(line) as { key: string }).key);
  const distinct = new Set(effectKeys);
  const expected = new Set([...created.keys()].map((id) => `print:${id}`));
  const missing = [...expected].filter((key) => !distinct.has(key));
  const unknown = [...distinct].filter((key) => !expected.has(key));
  const duplicated = effectKeys.length - distinct.size;
  const elapsed = Math.round((Date.now() - begin) / 1000);
  const pass = failures.length === 0 && kills >= MIN_KILLS && created.size === ORDERS && settled && effectKeys.length === ORDERS && distinct.size === ORDERS && missing.length === 0 && duplicated === 0 && unknown.length === 0;
  const report = [
    `orders sent (distinct ids)   ${String(created.size)} / ${String(ORDERS)}`,
    `events last (cloud)          ${String(last)}`,
    `consumer cursor              ${String(consumer.cursor())}`,
    `cloud acknowledged           ${String(acked)}`,
    `effects lines                ${String(effectKeys.length)}`,
    `distinct effect keys         ${String(distinct.size)}`,
    `missing ids                  ${String(missing.length)}`,
    `duplicated keys              ${String(duplicated)}`,
    `effect keys without an order ${String(unknown.length)}`,
    `kills                        ${String(kills)} (processes started: ${String(started)})`,
    `retries                      ${String(stats.retries)} (of which 409 in progress: ${String(stats.busy)}, proxy re-routes: ${String(balancer.stats.retries)})`,
    `duration                     ${String(elapsed)} s`,
    `RESULT                       ${pass ? 'PASS' : 'FAIL'}`,
  ];
  process.stdout.write(`\n${report.join('\n')}\n`);
  if (!pass) {
    for (const failure of failures.slice(0, 10)) {
      log(`failure: ${failure}`);
    }
    if (!settled) {
      log('the consumer and the cloud did not settle on the same position');
    }
    log(`consumer output:\n${consumer.lines.slice(-10).join('\n')}`);
  }
  return pass;
}

/** Releases everything in reverse order, once, whatever ended the run. */
function release(): Promise<void> {
  // One cleanup for every caller (a signal and the end of the run): each of them awaits the same promise.
  running ??= (async () => {
    for (const step of cleanup.reverse()) {
      try {
        await step();
      } catch (error) {
        process.stderr.write(`cleanup step failed: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
  })();
  return running;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log(`${signal} received, cleaning up`);
    void release().finally(() => process.exit(1));
  });
}

let code = 1;
try {
  code = (await main()) ? 0 : 1;
} catch (error) {
  process.stderr.write(`the proof failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
} finally {
  await release();
}
process.exit(code);
