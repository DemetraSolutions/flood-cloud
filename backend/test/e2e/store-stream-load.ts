import { randomInt, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSecret, hashSecret } from '../../src/shared/security/secrets.ts';
import { dropMongoEnvDatabases, mongoEnv, openTestDatabases } from '../helpers/mongo.ts';
import { RAISED_LIMITS, assertDevelopmentRun, between, createCleanup, createProxy, dropRunDatabases, log, numberOption, percentile, seedOrderingWorld, sleep, startServerPod, textOption } from './support.ts';
import type { ServerPod } from './support.ts';

/**
 * Load and scale proof of the store streams (step OP7). NOT a `*.test.ts` file: `npm test` never picks it up, run it with `npm run test:store-load`.
 *
 * It proves that many store servers connected to several pods all receive every event: a signal written through one pod reaches the store connected to another, a rolling restart and killed pods lose nothing. Node clients (not Dart) implement the rules that matter: reconnect with
 * jitter, honouring `retryAfterMs` of `close` and `Retry-After` (clamped to 1 s - 15 min), and on `ready` / `sync` read the events and confirm the position, like a store. The events are created through `/public/v1/orders`, exactly as an integrator does, with an `Idempotency-Key` and a unique reference.
 *
 * Measured: for each event the time from the creation request to the confirmation of the store (p50, p95, max), events delivered, the final position of every store (`acknowledged == last == what the run created`), reconnects, `503 BUSY`, `429`, and (local mode) the metrics log lines of the pods:
 * connections per pod, reopenings of the change stream. PASS when nothing is lost, every cursor is at its last and the p95 is under `P95_MAX_MS`.
 *
 * LOCAL MODE (default). Seeds a disposable group with STORES places (bulk, each with its store key) in the test MongoDB, starts PODS server processes behind a round-robin proxy, and drives them. Options (environment variable or `--name=value`): `PODS` (3, at least 2 for the cross-pod proof), `STORES` (1000), `EVENTS` (1000, on random stores),
 * `STORE_STREAM_MAX_PER_INSTANCE` (1000, passed to the pods), `ROLLING` (1: SIGTERM one pod at a time, wait for it to exit, start it again, next), `KILLS` (2 SIGKILL, each followed by a restart), `EVENTS_PER_SECOND` (20), `CONCURRENCY` (16), `RAMP_SECONDS` (10, spread of the first openings),
 * `RECONNECT_MIN_S` (1) and `RECONNECT_MAX_S` (30) (the jitter), `METRICS_INTERVAL_MS` (5000, of the pods), `SETTLE_TIMEOUT_S` (120), `P95_MAX_MS` (5000), `DURATION_S` (0: minimum length of the run). `SERVE=1` only seeds, starts the pods and the proxy, writes `STORE_KEYS_FILE`, `PLACES_FILE`,
 * `PUBLIC_API_KEY_FILE` into a 0700 temp directory (printing the directory and `BASE_URL`, never a key) and waits for SIGINT: it lets the remote mode be tried against local pods.
 * Only disposable development databases are used (`flood_cloud_test_<hex>_development_*` on the local test MongoDB): the prefix, the environment of the pods and every name to drop are checked, and nothing that this run did not create is ever dropped.
 *
 * REMOTE MODE (`BASE_URL=https://...`, or `http://` on loopback). It must ONLY target the DEVELOPMENT deployment (databases `development_*`, the same infrastructure as production): it refuses to start unless `TARGET_ENV=development` is set and `TARGET_HOST` equals the host of `BASE_URL`, and unless that host is loopback or has a dot-separated label containing `dev` (for example `api-dev.example.com`); the production host `api-core.floodsoftware.cloud` is always refused. It never touches MongoDB (HTTP only), starts no pod, seeds nothing, kills nothing.
 * Inputs come from files, never from arguments, and are never printed: `STORE_KEYS_FILE` (one `fc_sk_` key per line, mode 0600 or the script refuses), `PUBLIC_API_KEY_FILE` (the public API key that creates the orders, same mode rule), `PLACES_FILE` (optional: one place id per line, in the order of the keys; without it the place of each key is
 * read from `GET /v1/store-context`), and the non-secret `PRODUCT_ID` and `PRODUCT_GROSS_CENTS` (850) of an orderable product of those places (pickup). Options: `EVENTS` (1000), `EVENTS_PER_SECOND` (5), `RAMP_SECONDS` (120), `DURATION_S` (600: it keeps measuring while the rolling restart is
 * done outside, with `kubectl rollout restart`), `CONCURRENCY` (8), the reconnect and settle options above. The server's real rate limits are respected: the event creation and the openings are paced, and a `429` waits for its `Retry-After`. References and idempotency keys carry a prefix per run, so runs never collide.
 * What the remote run needs and the script does not do (no seeding of a shared database: a decision of the user, taken later): the store keys, generated from the activation codes of the backoffice (or with a dedicated tool), one place per key with the ordering enabled, and a public API key with `orders:write` and `places:read`.
 *
 * Exit code 0 on PASS, 1 otherwise.
 */
const REMOTE_URL = textOption('BASE_URL');
const REMOTE = REMOTE_URL !== undefined;
const PODS = numberOption('PODS', 3);
const EVENTS = numberOption('EVENTS', 1000);
const EVENTS_PER_SECOND = numberOption('EVENTS_PER_SECOND', REMOTE ? 5 : 20);
const CONCURRENCY = numberOption('CONCURRENCY', REMOTE ? 8 : 16);
const RAMP_MS = numberOption('RAMP_SECONDS', REMOTE ? 120 : 10) * 1000;
const DURATION_MS = numberOption('DURATION_S', REMOTE ? 600 : 0) * 1000;
const SETTLE_MS = numberOption('SETTLE_TIMEOUT_S', 120) * 1000;
const P95_MAX_MS = numberOption('P95_MAX_MS', 5000);
const RECONNECT_MIN_MS = numberOption('RECONNECT_MIN_S', 1) * 1000;
const RECONNECT_MAX_MS = Math.max(RECONNECT_MIN_MS, numberOption('RECONNECT_MAX_S', 30) * 1000);
const RETRY_CLAMP_MIN_MS = 1000;
const RETRY_CLAMP_MAX_MS = 15 * 60_000;

const cleanup = createCleanup();
/** The name of the last network error of a stream, shown in the report. */
let lastNetworkError = 'none';
const stats = { opened: 0, reconnects: 0, busy: 0, rateLimited: 0, openFailures: 0, readFailures: 0, closeEvents: 0, orderRetries: 0 };
const failures: string[] = [];
const stopSignal = new AbortController();

/** A store as the script plays it: its key, its place and what it has read and confirmed. */
interface Store {
  readonly index: number;
  readonly key: string;
  placeId: string;
  /** Position at the start (`last` of the registry and `acknowledged`). */
  baseLast: number;
  cursor: number;
  acked: number;
  /** Whether the store has confirmed a position at least once: a place only accepts orders after that (the first connection of a store confirms what it has, even `0`). */
  confirmed: boolean;
  /** The events read in this run: number to the resource and the instant of the confirmation that covered it. */
  readonly events: Map<number, { readonly resourceId: string; ackedAt: number | null }>;
  syncing: boolean;
  dirty: boolean;
  /** Orders this run created for the store. */
  created: number;
}

interface Target {
  readonly baseUrl: string;
  readonly keys: string[];
  readonly placeIds: string[] | null;
  readonly orderKey: string;
  readonly productId: string;
  readonly grossCents: number;
}

/** A connection that lasted at least this long resets the growing wait, as in the store library. */
const STABLE_AFTER_MS = 60_000;

/** The growing random wait of the store library (rule 8): from `RECONNECT_MIN_S` up to a cap that doubles at every attempt, never above `RECONNECT_MAX_S`. */
function backoff(attempt: number): number {
  return between(RECONNECT_MIN_MS, Math.max(RECONNECT_MIN_MS, Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** (attempt + 1))));
}

/**
 * The wait before the next opening, the same as the store library: a hint of the cloud (`retryAfterMs` of `close`, `Retry-After`) clamped to 1 s - 15 min plus up to half of it at random, and never shorter than the growing wait when the connection was not stable; without a hint, the growing wait alone.
 */
function reconnectWait(hintMs: number | undefined, attempt: number, stable: boolean): number {
  if (hintMs === undefined) {
    return backoff(attempt);
  }
  const asked = Math.min(RETRY_CLAMP_MAX_MS, Math.max(RETRY_CLAMP_MIN_MS, hintMs));
  const wait = asked + between(0, Math.floor(asked / 2));
  return stable ? wait : Math.max(wait, backoff(attempt));
}

/** One call to the API with the store key (or the public key): `429` waits for its `Retry-After`, a network failure or a `5xx` waits a second and tries again, until `attempts` are over. */
async function call(target: Target, method: string, path: string, headers: Record<string, string>, body?: unknown, attempts = 6): Promise<{ status: number; json: any; headers: Headers }> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(`${target.baseUrl}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: stopSignal.signal });
      const text = await response.text();
      if (response.status === 429) {
        stats.rateLimited += 1;
        await sleep(Math.min(RETRY_CLAMP_MAX_MS, Math.max(RETRY_CLAMP_MIN_MS, Number(response.headers.get('retry-after') ?? '1') * 1000)) + between(0, 500));
        continue;
      }
      if (response.status >= 500 && attempt < attempts) {
        await sleep(1000);
        continue;
      }
      return { status: response.status, json: text === '' ? undefined : JSON.parse(text), headers: response.headers };
    } catch (error) {
      if (stopSignal.signal.aborted || attempt >= attempts) {
        throw error;
      }
      await sleep(1000);
    }
  }
}

const bearer = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` });

/** Reads the events after the cursor, in pages, and confirms the position once it has them all. Serialized per store; a signal that comes meanwhile asks for another round. A failure is counted and tried again soon. */
async function catchUp(target: Target, store: Store): Promise<void> {
  if (store.syncing) {
    store.dirty = true;
    return;
  }
  store.syncing = true;
  try {
    do {
      store.dirty = false;
      for (;;) {
        const page = await call(target, 'GET', `/v1/store-context/events?after=${String(store.cursor)}&limit=50`, bearer(store.key));
        if (page.status !== 200) {
          throw new Error(`events answered ${String(page.status)} ${String(page.json?.error?.code)}`);
        }
        const items = page.json.data as Array<{ seq: number; resource: { id: string } }>;
        for (const item of items) {
          store.events.set(item.seq, { resourceId: item.resource.id, ackedAt: null });
          store.cursor = item.seq;
        }
        if (page.json.page.next === null) {
          break;
        }
      }
      if (store.cursor > store.acked || !store.confirmed) {
        const done = await call(target, 'PUT', '/v1/store-context/events/position', bearer(store.key), { acknowledged: store.cursor });
        if (done.status !== 204 && done.status !== 200) {
          throw new Error(`the confirmation answered ${String(done.status)} ${String(done.json?.error?.code)}`);
        }
        const at = Date.now();
        for (let seq = store.acked + 1; seq <= store.cursor; seq += 1) {
          const event = store.events.get(seq);
          if (event !== undefined) {
            event.ackedAt = at;
          }
        }
        store.acked = store.cursor;
        store.confirmed = true;
      }
    } while (store.dirty);
  } catch (error) {
    if (!stopSignal.signal.aborted) {
      stats.readFailures += 1;
      if (stats.readFailures <= 3) {
        log(`read failure: ${error instanceof Error ? error.message : String(error)}`);
      }
      setTimeout(() => void catchUp(target, store), 2000).unref();
    }
  } finally {
    store.syncing = false;
  }
}

/** Reads one stream until it ends; returns the `retryAfterMs` of its `close` event, if any. `ready` and `sync` make the store read. */
async function readStream(target: Target, store: Store, response: Response): Promise<number | undefined> {
  let hint: number | undefined;
  const decoder = new TextDecoder();
  let pending = '';
  const reader = response.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return hint;
    }
    pending += decoder.decode(value, { stream: true });
    for (let end = pending.indexOf('\n\n'); end >= 0; end = pending.indexOf('\n\n')) {
      const block = pending.slice(0, end);
      pending = pending.slice(end + 2);
      const name = /^event: (\w+)/m.exec(block)?.[1];
      if (name === 'ready' || name === 'sync') {
        void catchUp(target, store);
      } else if (name === 'close') {
        stats.closeEvents += 1;
        const data = /^data: (.*)$/m.exec(block)?.[1];
        const retry = data === undefined ? undefined : (JSON.parse(data) as { retryAfterMs?: unknown }).retryAfterMs;
        hint = typeof retry === 'number' ? retry : undefined;
      }
    }
  }
}

/** The life of a store: opens its stream after a random part of the ramp, and when it ends (a `close`, a cut pod, a refusal) waits as the rules say and opens it again. */
async function runStore(target: Target, store: Store): Promise<void> {
  await sleep(between(0, RAMP_MS));
  let attempt = 0;
  while (!stopSignal.signal.aborted) {
    let hint: number | undefined;
    const startedAt = Date.now();
    try {
      const response = await fetch(`${target.baseUrl}/v1/store-context/events/stream`, { headers: { ...bearer(store.key), accept: 'text/event-stream' }, signal: stopSignal.signal });
      if (response.status === 200) {
        stats.opened += 1;
        hint = await readStream(target, store, response);
      } else {
        const text = await response.text();
        stats.openFailures += 1;
        if (response.status === 429) {
          stats.rateLimited += 1;
        } else if (response.status === 503 && text.includes('BUSY')) {
          stats.busy += 1;
        }
        const retryAfter = Number(response.headers.get('retry-after'));
        hint = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined;
      }
    } catch (error) {
      if (stopSignal.signal.aborted) {
        return;
      }
      // A cut connection (a killed pod, the proxy) is expected here: it is counted and the store reconnects.
      stats.openFailures += 1;
      lastNetworkError = (error as { readonly name?: unknown } | null)?.name === undefined ? 'unknown' : String((error as { readonly name: unknown }).name);
    }
    if (stopSignal.signal.aborted) {
      return;
    }
    const stable = Date.now() - startedAt >= STABLE_AFTER_MS;
    if (stable) {
      attempt = 0;
    }
    stats.reconnects += 1;
    const wait = reconnectWait(hint, attempt, stable);
    if (hint === undefined || !stable) {
      attempt = Math.min(attempt + 1, 10);
    }
    await sleep(wait);
  }
}

/** The orders created by this run: the resource id (the order) to the instant its first request was sent, and to the index of the store. */
const createdOrders = new Map<string, { readonly at: number; readonly store: number }>();

/** One order on a store's place, retried with the same `Idempotency-Key` until it is created (201) or found again (200). */
async function sendOrder(target: Target, store: Store, runId: string, n: number): Promise<void> {
  const body = {
    placeId: store.placeId,
    reference: `LT-${runId}-${String(n)}`,
    deliveryType: 'pickup',
    customer: { name: 'Load Test', telephone: '+39 333 0000000' },
    products: [{ productId: target.productId, quantity: 1, grossCents: target.grossCents }],
    shippingCents: 0,
    discountCents: 0,
    totalCents: target.grossCents,
  };
  const key = randomUUID();
  const sentAt = Date.now();
  let networkFailures = 0;
  for (let attempt = 1; !stopSignal.signal.aborted; attempt += 1) {
    try {
      const response = await call(target, 'POST', '/public/v1/orders', { 'x-api-key': target.orderKey, 'idempotency-key': key }, body, 10);
      const code = String(response.json?.error?.code ?? '-');
      if (n <= 3 || response.status >= 400) {
        // Only the status and the error code: never the body (it can carry data of the places and of the customers).
        log(`order ${String(n)} answered ${String(response.status)} ${code}`);
      }
      if (response.status === 201 || response.status === 200) {
        createdOrders.set(response.json.data.id as string, { at: sentAt, store: store.index });
        store.created += 1;
        return;
      }
      if (response.status === 409 && attempt < 200 && (response.json?.error?.details ?? []).length === 0) {
        // Only a `409` without `details` is a request still in progress (doc/Public-API.md): `reused`, `taken` and the others are final.
        // The key of a request that was cut stays in progress for five minutes: the same key is the right thing to retry, for a little more than that.
        stats.orderRetries += 1;
        await sleep(2000);
        continue;
      }
      failures.push(`order ${String(n)}: HTTP ${String(response.status)} ${code}`);
      return;
    } catch (error) {
      if (stopSignal.signal.aborted) {
        return;
      }
      stats.orderRetries += 1;
      networkFailures += 1;
      log(`order ${String(n)} failed: ${error instanceof Error ? error.name : typeof error}`);
      if (networkFailures >= 10) {
        failures.push(`order ${String(n)}: gave up after ${String(networkFailures)} network failures (${error instanceof Error ? error.name : typeof error})`);
        return;
      }
    }
  }
}

/** Creates `EVENTS` orders at `EVENTS_PER_SECOND` on random stores, with at most `CONCURRENCY` requests at a time. */
async function sendOrders(target: Target, stores: Store[], runId: string): Promise<void> {
  const interval = 1000 / EVENTS_PER_SECOND;
  const begin = Date.now();
  const inflight = new Set<Promise<void>>();
  for (let n = 1; n <= EVENTS && !stopSignal.signal.aborted; n += 1) {
    await sleep(Math.max(0, begin + (n - 1) * interval - Date.now()));
    while (inflight.size >= CONCURRENCY) {
      await Promise.race(inflight);
    }
    const task = sendOrder(target, stores[randomInt(stores.length)]!, runId, n).finally(() => inflight.delete(task));
    inflight.add(task);
  }
  await Promise.all(inflight);
}

// ---------------------------------------------------------------------------
// Local mode: the pods, the proxy, the seed and the chaos
// ---------------------------------------------------------------------------

interface PodStats {
  readonly slot: number;
  lines: number;
  maxConnections: number;
  opened: number;
  busy: number;
  reopens: number;
  closed: Record<string, number>;
  ackP95Ms: number;
}

const podStats: PodStats[] = [];
const live: ServerPod[] = [];
const allPods: ServerPod[] = [];
let started = 0;
const chaos = { rolled: 0, kills: 0 };

/** Counts the metrics line of a pod (`store events metrics`) in the statistics of its slot. */
function countMetrics(stat: PodStats, line: string): void {
  if (!line.includes('"store events metrics"')) {
    return;
  }
  try {
    const m = JSON.parse(line) as { connections: number; opened: number; busy: number; changeStreamReopens: number; closed: Record<string, number>; ack: { p95Ms: number | null } };
    stat.lines += 1;
    stat.maxConnections = Math.max(stat.maxConnections, m.connections);
    stat.opened += m.opened;
    stat.busy += m.busy;
    stat.reopens += m.changeStreamReopens;
    for (const [reason, count] of Object.entries(m.closed)) {
      stat.closed[reason] = (stat.closed[reason] ?? 0) + count;
    }
    stat.ackP95Ms = Math.max(stat.ackP95Ms, m.ack.p95Ms ?? 0);
  } catch {
    // Not JSON (a stray line of the runtime): nothing to count.
  }
}

/** Seeds STORES places with store keys, in bulk: the first place and key come from the real exchange, the others are copies of its documents with a key of their own that the real server accepts. */
async function seedStores(stores: number, ctx: Awaited<ReturnType<typeof openTestDatabases>>, base: { groupId: ObjectId; placeId: string; storeKey: string }): Promise<{ keys: string[]; placeIds: string[] }> {
  const common = ctx.databases.common();
  const first = await common.collection('places').findOne({ _id: new ObjectId(base.placeId) });
  const firstKey = await common.collection('storeKeys').findOne({ placeId: new ObjectId(base.placeId), status: 'active' });
  if (first === null || firstKey === null) {
    throw new Error('the seeded place or its key was not found');
  }
  const keys = [base.storeKey];
  const placeIds = [base.placeId];
  for (let from = 1; from < stores; from += 500) {
    const placeDocs = [];
    const keyDocs = [];
    for (let n = from; n < Math.min(stores, from + 500); n += 1) {
      const _id = new ObjectId();
      const secret = generateSecret('fc_sk_');
      keys.push(secret);
      placeIds.push(_id.toHexString());
      placeDocs.push({ ...first, _id });
      const { _id: _ignored, ...key } = firstKey;
      keyDocs.push({ ...key, placeId: _id, keyHash: hashSecret(secret), keyHint: secret.slice('fc_sk_'.length, 'fc_sk_'.length + 4) });
    }
    await common.collection('places').insertMany(placeDocs);
    await common.collection('storeKeys').insertMany(keyDocs);
  }
  return { keys, placeIds };
}

interface Local {
  readonly target: Target;
  readonly dir: string;
  readonly chaosDone: () => Promise<void>;
  readonly startChaos: () => void;
}

async function prepareLocal(): Promise<Local> {
  if (PODS < 1) {
    throw new Error('PODS must be at least 1 (2 or more for the cross-pod proof)');
  }
  const stores = numberOption('STORES', 1000);
  const dir = await mkdtemp(join(tmpdir(), 'flood-load-'));
  cleanup.add(() => rm(dir, { recursive: true, force: true }));
  const ctx = await openTestDatabases();
  cleanup.add(async () => {
    // Only the databases of this run, checked one by one.
    try {
      await dropRunDatabases(ctx.client, ctx.prefix);
    } finally {
      await ctx.client.close();
    }
    await dropMongoEnvDatabases();
  });
  const childEnv = {
    ...(process.env['NODE_V8_COVERAGE'] ? { NODE_V8_COVERAGE: process.env['NODE_V8_COVERAGE'] } : {}),
    ...(mongoEnv({
      ...RAISED_LIMITS,
      APP_ENV: 'development',
      DB_NAME_PREFIX: ctx.prefix,
      PORT: '0',
      SHUTDOWN_DRAIN_MS: '0',
      STORE_STREAM_MAX_PER_INSTANCE: String(numberOption('STORE_STREAM_MAX_PER_INSTANCE', 1000)),
      STORE_METRICS_INTERVAL_MS: String(numberOption('METRICS_INTERVAL_MS', 5000)),
    }) as Record<string, string>),
  };
  // Refused before anything is seeded or started when the run could touch anything but disposable development databases.
  assertDevelopmentRun(ctx.prefix, childEnv);
  log(`seeding ${String(stores)} stores`);
  const seeded = await seedOrderingWorld(ctx, cleanup);
  const { keys, placeIds } = await seedStores(stores, ctx, seeded);

  const startPod = async (): Promise<ServerPod> => {
    // Nothing starts once the run is being stopped: a pod started after the cleanup would be left running.
    if (stopSignal.signal.aborted) {
      throw new Error('stopping');
    }
    const slot = podStats.length;
    const stat: PodStats = { slot, lines: 0, maxConnections: 0, opened: 0, busy: 0, reopens: 0, closed: {}, ackP95Ms: 0 };
    podStats.push(stat);
    const pod = await startServerPod(dir, childEnv, (line) => countMetrics(stat, line));
    allPods.push(pod);
    live.push(pod);
    started += 1;
    return pod;
  };
  const stopPod = async (pod: ServerPod, signal: NodeJS.Signals): Promise<void> => {
    live.splice(live.indexOf(pod), 1);
    if (pod.child.exitCode === null && pod.child.signalCode === null) {
      pod.child.kill(signal);
    }
    const timer = setTimeout(() => pod.child.kill('SIGKILL'), 40_000);
    await pod.exited;
    clearTimeout(timer);
  };
  cleanup.add(async () => {
    for (const pod of allPods) {
      if (pod.child.exitCode === null && pod.child.signalCode === null) {
        pod.child.kill('SIGKILL');
      }
      await pod.exited;
    }
  });
  log(`starting ${String(PODS)} server processes and the proxy`);
  await Promise.all(Array.from({ length: PODS }, () => startPod()));
  const proxy = createProxy(() => live);
  const port = await proxy.start();
  cleanup.add(() => proxy.close());
  const baseUrl = `http://127.0.0.1:${String(port)}`;

  let chaosRun: Promise<void> = Promise.resolve();
  const runChaos = async (): Promise<void> => {
    // One action at a time, so that at least one pod is always up.
    await sleep(between(2000, 4000));
    if (numberOption('ROLLING', 1) > 0) {
      for (const pod of [...live]) {
        if (stopSignal.signal.aborted) {
          return;
        }
        log(`rolling restart: SIGTERM to the pod on port ${String(pod.port)}`);
        await stopPod(pod, 'SIGTERM');
        await startPod();
        chaos.rolled += 1;
      }
    }
    for (let kill = 0; kill < numberOption('KILLS', 2) && live.length >= 2 && !stopSignal.signal.aborted; kill += 1) {
      await sleep(between(2000, 5000));
      const victim = live[randomInt(live.length)]!;
      log(`kill: SIGKILL to the pod on port ${String(victim.port)}`);
      await stopPod(victim, 'SIGKILL');
      chaos.kills += 1;
      await sleep(between(1000, 3000));
      await startPod();
    }
  };
  const target: Target = { baseUrl, keys, placeIds, orderKey: seeded.orderKey, productId: seeded.productId, grossCents: 850 };
  if (textOption('SERVE') !== undefined) {
    await writeFile(join(dir, 'store-keys.txt'), `${keys.join('\n')}\n`, { mode: 0o600 });
    await writeFile(join(dir, 'places.txt'), `${placeIds.join('\n')}\n`, { mode: 0o600 });
    await writeFile(join(dir, 'public-api-key.txt'), seeded.orderKey, { mode: 0o600 });
    log(`serving: BASE_URL=${baseUrl} files in ${dir} (STORE_KEYS_FILE=store-keys.txt PLACES_FILE=places.txt PUBLIC_API_KEY_FILE=public-api-key.txt PRODUCT_ID=${seeded.productId} PRODUCT_GROSS_CENTS=850); SIGINT to stop`);
    // The global SIGINT / SIGTERM handler aborts `stopSignal` and runs the one cleanup.
    await new Promise<void>((resolve) => stopSignal.signal.addEventListener('abort', () => resolve(), { once: true }));
    await cleanup.run();
    process.exit(0);
  }
  return {
    target,
    dir,
    startChaos: () => {
      // A chaos that stops because the run is stopping is not a failure; anything else is.
      chaosRun = runChaos().catch((error: unknown) => {
        if (!stopSignal.signal.aborted) {
          throw error;
        }
      });
    },
    chaosDone: () => chaosRun,
  };
}

// ---------------------------------------------------------------------------
// Remote mode: files in, HTTP only
// ---------------------------------------------------------------------------

/** Reads a secret file: one value per line, refused when the group or others can read it. */
async function readSecretLines(variable: string): Promise<string[]> {
  const path = textOption(variable);
  if (path === undefined) {
    throw new Error(`Refusing: ${variable} is required in remote mode`);
  }
  if (((await stat(path)).mode & 0o077) !== 0) {
    throw new Error(`Refusing: ${variable}: the file must be readable by its owner only (chmod 600)`);
  }
  return (await readFile(path, 'utf8')).split('\n').map((line) => line.trim()).filter((line) => line !== '');
}

async function prepareRemote(): Promise<Target> {
  if (textOption('TARGET_ENV') !== 'development') {
    throw new Error('Refusing to start: remote mode only targets the DEVELOPMENT deployment (databases development_*). Set TARGET_ENV=development to confirm.');
  }
  const baseUrl = REMOTE_URL!.replace(/\/+$/, '');
  const url = new URL(baseUrl);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.hostname === 'api-core.floodsoftware.cloud') {
    throw new Error('Refusing: api-core.floodsoftware.cloud is the production host and is never a target of this script');
  }
  if (textOption('TARGET_HOST') !== url.hostname) {
    throw new Error(`Refusing: TARGET_HOST must be set to the host of BASE_URL (${url.hostname}) to confirm the target`);
  }
  if (!loopback && !url.hostname.split('.').some((label) => label.includes('dev'))) {
    throw new Error('Refusing: the host of BASE_URL must be loopback or have a label that contains "dev" (for example api-dev.example.com): only the development deployment is a target');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Refusing: BASE_URL must be https (http only on loopback)');
  }
  const keys = await readSecretLines('STORE_KEYS_FILE');
  const [orderKey = ''] = await readSecretLines('PUBLIC_API_KEY_FILE');
  if (keys.length === 0 || orderKey === '' || keys.some((key) => !key.startsWith('fc_sk_'))) {
    throw new Error('Refusing: STORE_KEYS_FILE must hold fc_sk_ keys and PUBLIC_API_KEY_FILE one key');
  }
  const productId = textOption('PRODUCT_ID');
  if (productId === undefined) {
    throw new Error('Refusing: PRODUCT_ID (an orderable product of the places) is required in remote mode');
  }
  const placesFile = textOption('PLACES_FILE');
  const placeIds = placesFile === undefined ? null : (await readFile(placesFile, 'utf8')).split('\n').map((line) => line.trim()).filter((line) => line !== '');
  if (placeIds !== null && placeIds.length !== keys.length) {
    throw new Error('Refusing: PLACES_FILE must have one place id per key, in the same order');
  }
  return { baseUrl, keys, placeIds, orderKey, productId, grossCents: numberOption('PRODUCT_GROSS_CENTS', 850) };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** Runs `work` over the items with at most `width` at a time. */
async function inParallel<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      await work(items[next++]!);
    }
  }));
}

const positionOf = async (target: Target, store: Store): Promise<{ last: number; acknowledged: number | null }> => {
  const response = await call(target, 'GET', '/v1/store-context/events/position', bearer(store.key), undefined, 8);
  if (response.status !== 200) {
    throw new Error(`position answered ${String(response.status)}`);
  }
  return response.json.data as { last: number; acknowledged: number | null };
};

async function main(): Promise<boolean> {
  const begin = Date.now();
  const runId = randomUUID().slice(0, 8);
  let local: Local | null = null;
  let target: Target;
  if (REMOTE) {
    target = await prepareRemote();
  } else {
    local = await prepareLocal();
    target = local.target;
  }
  const stores: Store[] = target.keys.map((key, index) => ({ index, key, placeId: target.placeIds?.[index] ?? '', baseLast: 0, cursor: 0, acked: 0, confirmed: false, events: new Map(), syncing: false, dirty: false, created: 0 }));
  if (EVENTS_PER_SECOND <= 0 || stores.length === 0) {
    throw new Error('EVENTS_PER_SECOND must be positive and there must be at least one store');
  }
  log(`${REMOTE ? 'remote' : 'local'} run ${runId}: ${String(stores.length)} stores, ${String(EVENTS)} events at ${String(EVENTS_PER_SECOND)}/s${REMOTE ? '' : `, ${String(PODS)} pods`}`);

  // The place of each key when no file says it, and the position each store starts from (a store restarts from what it had confirmed).
  await inParallel(stores, 20, async (store) => {
    if (store.placeId === '') {
      const context = await call(target, 'GET', '/v1/store-context', bearer(store.key));
      const place = (context.json?.data?.placeId ?? context.json?.data?.id ?? context.json?.data?.place?.id) as string | undefined;
      if (context.status !== 200 || place === undefined) {
        throw new Error(`the place of store ${String(store.index)} could not be read (provide PLACES_FILE)`);
      }
      store.placeId = place;
    }
    const position = await positionOf(target, store);
    store.baseLast = position.last;
    store.cursor = position.acknowledged ?? 0;
    store.acked = store.cursor;
    store.confirmed = position.acknowledged !== null;
  });

  log(`opening the streams over ${String(Math.round(RAMP_MS / 1000))} s`);
  const clients = stores.map((store) => runStore(target, store));
  const progress = setInterval(() => log(`orders ${String(createdOrders.size)}/${String(EVENTS)}, opened ${String(stats.opened)}, reconnects ${String(stats.reconnects)}, busy ${String(stats.busy)}, 429 ${String(stats.rateLimited)}, read failures ${String(stats.readFailures)}`), 10_000);
  // The first streams are open before the first event: a minimum of the ramp (at most 30 s) so that the events meet connected stores, as in service.
  await sleep(Math.min(RAMP_MS, 30_000));
  local?.startChaos();
  await sendOrders(target, stores, runId);
  log(`orders sent (${String(createdOrders.size)}), waiting for the stores to settle`);
  await local?.chaosDone();

  const delivered = (): number => stores.reduce((sum, store) => sum + [...store.events.values()].filter((event) => event.ackedAt !== null && createdOrders.has(event.resourceId)).length, 0);
  const minEnd = begin + DURATION_MS;
  const settleEnd = Date.now() + SETTLE_MS;
  while (!stopSignal.signal.aborted && !(Date.now() >= minEnd && (delivered() >= createdOrders.size || Date.now() >= settleEnd))) {
    await sleep(500);
  }
  clearInterval(progress);

  // The final position of every store: confirmed everything, and everything is what this run created.
  const wrong: string[] = [];
  await inParallel(stores, 20, async (store) => {
    const position = await positionOf(target, store);
    if (position.acknowledged !== position.last || position.last !== store.baseLast + store.created) {
      wrong.push(`store ${String(store.index)}: last ${String(position.last)} acknowledged ${String(position.acknowledged)} expected ${String(store.baseLast + store.created)}`);
    }
  });
  const delays: number[] = [];
  const seen = new Set<string>();
  for (const store of stores) {
    for (const event of store.events.values()) {
      const order = createdOrders.get(event.resourceId);
      if (order !== undefined && event.ackedAt !== null && order.store === store.index) {
        seen.add(event.resourceId);
        delays.push(Math.max(0, event.ackedAt - order.at));
      }
    }
  }
  delays.sort((a, b) => a - b);
  const lost = [...createdOrders.keys()].filter((id) => !seen.has(id)).length;
  const p50 = percentile(delays, 0.5);
  const p95 = percentile(delays, 0.95);
  const max = delays.at(-1) ?? null;
  const elapsed = Math.round((Date.now() - begin) / 1000);
  const chaosOk = REMOTE || (chaos.kills >= Math.min(numberOption('KILLS', 2), PODS >= 2 ? 99 : 0) && (numberOption('ROLLING', 1) === 0 || chaos.rolled >= PODS));
  const pass = failures.length === 0 && createdOrders.size === EVENTS && lost === 0 && seen.size === EVENTS && wrong.length === 0 && p95 !== null && p95 <= P95_MAX_MS && chaosOk;

  stopSignal.abort();
  await Promise.allSettled(clients);
  const report = [
    `mode                         ${REMOTE ? 'remote' : 'local'} (run ${runId})`,
    `stores                       ${String(stores.length)}`,
    `events created / delivered   ${String(createdOrders.size)} / ${String(seen.size)} (expected ${String(EVENTS)}), lost ${String(lost)}`,
    `stores with a wrong position ${String(wrong.length)}`,
    `ack delay p50 / p95 / max    ${String(p50)} / ${String(p95)} / ${String(max)} ms (limit p95 ${String(P95_MAX_MS)} ms)`,
    `streams opened / reconnects  ${String(stats.opened)} / ${String(stats.reconnects)} (close events ${String(stats.closeEvents)}, open failures ${String(stats.openFailures)}, last network error ${lastNetworkError})`,
    `503 BUSY / 429               ${String(stats.busy)} / ${String(stats.rateLimited)}`,
    `read failures / order retries ${String(stats.readFailures)} / ${String(stats.orderRetries)}`,
  ];
  if (!REMOTE) {
    report.push(`rolling restarts / kills     ${String(chaos.rolled)} / ${String(chaos.kills)} (processes started: ${String(started)})`);
    for (const stat of podStats) {
      report.push(`pod ${String(stat.slot)}: metrics lines ${String(stat.lines)}, max connections ${String(stat.maxConnections)}, opened ${String(stat.opened)}, busy ${String(stat.busy)}, change stream reopens ${String(stat.reopens)}, ack p95 bucket ${String(stat.ackP95Ms)} ms, closed ${JSON.stringify(stat.closed)}`);
    }
  } else {
    report.push('pod metrics                  read the "store events metrics" lines in the logs of the pods');
  }
  report.push(`duration                     ${String(elapsed)} s`, `RESULT                       ${pass ? 'PASS' : 'FAIL'}`);
  process.stdout.write(`\n${report.join('\n')}\n`);
  if (!pass) {
    for (const failure of [...failures.slice(0, 10), ...wrong.slice(0, 10)]) {
      log(`failure: ${failure}`);
    }
    if (!chaosOk) {
      log('the rolling restart or the kills did not all happen');
    }
  }
  return pass;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log(`${signal} received, cleaning up`);
    stopSignal.abort();
    void cleanup.run().finally(() => process.exit(1));
  });
}

let code = 1;
try {
  code = (await main()) ? 0 : 1;
} catch (error) {
  process.stderr.write(`the run failed: ${error instanceof Error ? (error.message.startsWith('Refusing') ? error.message : (error.stack ?? error.message)) : String(error)}\n`);
} finally {
  stopSignal.abort();
  await cleanup.run();
}
process.exit(code);
