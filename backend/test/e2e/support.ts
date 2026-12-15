import { randomInt } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Double, ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { createPublicOrdersIndexes } from '../../src/modules/public-orders/public-orders.indexes.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { memoryLogger } from '../helpers/app.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import type { KeysWorld } from '../helpers/api-keys.ts';
import { TEST_DB_PREFIX, assertSafeTestDatabaseName, assertSafeTestUri } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { legacyCategory, catalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct, legacyPrice } from '../helpers/products.ts';

/**
 * Shared pieces of the end-to-end scripts of `test/e2e/` (never picked up by `npm test`): options, logging, the cleanup stack, the guards on the databases and the seed of a place that accepts public orders.
 *
 * Hard rule of these scripts: they only ever use the disposable test databases of the local setup (`flood_cloud_test_<hex>_…`, environment `development`). A name that is not one of them, or that belongs to `production_`, is refused and never dropped.
 */

/** Limits raised for the child processes only: the proofs are about delivery and scale, not about throttling. The defaults in `src/` are untouched. */
export const RAISED_LIMITS = {
  RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY: '1000000',
  RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '1000000',
  RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '1000000',
  RATE_LIMIT_API_PER_STORE: '1000000',
  RATE_LIMIT_STORE_STREAM_PER_STORE: '1000000',
  RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE: '1000000',
  RATE_LIMIT_UNAUTHENTICATED_PER_IP: '100000',
  RATE_LIMIT_UNAUTHENTICATED_PUBLIC_PER_IP: '100000',
  PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000',
  PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE: '6000',
  PUBLIC_API_DEFAULT_DAILY_QUOTA: '10000000',
  PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA: '10000000',
};

/** The script arguments as `--name=value`, upper-cased. */
const FLAGS = new Map(process.argv.slice(2).map((argument) => {
  const [name = '', ...rest] = argument.replace(/^--/, '').split('=');
  return [name.toUpperCase().replaceAll('-', '_'), rest.join('=')] as const;
}));

/** Reads a text option from the arguments, then the environment. */
export function textOption(name: string): string | undefined {
  const raw = FLAGS.get(name) ?? process.env[name];
  return raw === undefined || raw === '' ? undefined : raw;
}

/** Reads a non-negative number option from the arguments, then the environment, then the default. */
export function numberOption(name: string, fallback: number): number {
  const raw = textOption(name);
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number`);
  }
  return value;
}

export const log = (message: string): void => void process.stdout.write(`[e2e ${new Date().toISOString().slice(11, 19)}] ${message}\n`);
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export const between = (min: number, max: number): number => (max <= min ? min : randomInt(min, max + 1));

/** A nearest-rank percentile of a sorted list (`null` when empty). */
export function percentile(sorted: readonly number[], fraction: number): number | null {
  return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))]!;
}

/** The steps to release at the end, run in reverse order, once, whatever ended the run. */
export function createCleanup(): { add(step: () => Promise<void>): void; run(): Promise<void> } {
  const steps: Array<() => Promise<void>> = [];
  let running: Promise<void> | undefined;
  return {
    add: (step) => void steps.push(step),
    // One cleanup for every caller (a signal and the end of the run): each of them awaits the same promise, so none exits before it is done.
    run: () => {
      running ??= (async () => {
        for (const step of steps.reverse()) {
          try {
            await step();
          } catch (error) {
            process.stderr.write(`cleanup step failed: ${error instanceof Error ? error.message : String(error)}\n`);
          }
        }
      })();
      return running;
    },
  };
}

// ---------------------------------------------------------------------------
// Guards: only disposable development databases, never production
// ---------------------------------------------------------------------------

const RUN_PREFIX = new RegExp(`^${TEST_DB_PREFIX}[0-9a-f]{6,12}_$`);

/**
 * Refuses a database name that is not a disposable test database of the development environment: it must pass the suite's own check and must not belong to `production_` (neither as the prefix nor as the environment of the name).
 *
 * @param name Database name.
 * @throws {Error} When the name could belong to a real environment.
 */
export function assertDevelopmentDatabase(name: string): void {
  if (name.startsWith('production_') || name.includes('_production_')) {
    throw new Error(`Refusing database "${name}": production databases are never used by these scripts`);
  }
  assertSafeTestDatabaseName(name);
}

/**
 * Refuses a run whose database prefix or environment is not the disposable development one, before anything is seeded or started.
 *
 * @param prefix The prefix of the run (`flood_cloud_test_<hex>_`).
 * @param childEnv The environment given to the server processes.
 * @throws {Error} When the prefix is not a test one, the environment is not `development`, or the MongoDB URI is not a plain local one.
 */
export function assertDevelopmentRun(prefix: string, childEnv: Readonly<Record<string, string | undefined>>): void {
  if (!RUN_PREFIX.test(prefix) || prefix.startsWith('production_')) {
    throw new Error('Refusing to run: the database prefix of the run is not a disposable test prefix');
  }
  if (childEnv['APP_ENV'] !== 'development') {
    throw new Error('Refusing to run: the server processes must run with APP_ENV=development');
  }
  if (childEnv['DB_NAME_PREFIX'] !== prefix) {
    throw new Error('Refusing to run: the server processes do not use the prefix of this run');
  }
  assertSafeTestUri(childEnv['MONGODB_URI'] ?? '');
}

/**
 * Drops the databases this run created, each name checked first; a name that does not start with the prefix of the run or is not a development test database is never touched.
 *
 * @param client Connected client of the test MongoDB.
 * @param prefix The prefix of the run.
 */
export async function dropRunDatabases(client: MongoClient, prefix: string): Promise<void> {
  if (!RUN_PREFIX.test(prefix)) {
    throw new Error('Refusing to drop: not the prefix of a disposable test run');
  }
  const { databases } = await client.db().admin().listDatabases({ nameOnly: true });
  for (const { name } of databases) {
    if (name.startsWith(prefix)) {
      assertDevelopmentDatabase(name);
      await client.db(name).dropDatabase();
    }
  }
}

// ---------------------------------------------------------------------------
// The world a place needs to accept public orders
// ---------------------------------------------------------------------------

const LIST = 'list-1';
const OPEN_ALL = { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '00:00', end: '24:00' }] })), daySpecial: {} };
const CLOSED = { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: false, values: [] })), daySpecial: {} };

/** What {@link seedOrderingWorld} leaves behind. */
export interface OrderingWorld {
  readonly world: KeysWorld;
  readonly groupId: ObjectId;
  readonly placeId: string;
  readonly productId: string;
  readonly orderKey: string;
  readonly storeKey: string;
}

/** Seeds the group, the place (pickup on, hours always open), one orderable product, a public key and the store key, through the real exchange. Gross price of the product: 850 cents. */
export async function seedOrderingWorld(ctx: TestDatabases, cleanup: ReturnType<typeof createCleanup>, env: Record<string, string> = RAISED_LIMITS): Promise<OrderingWorld> {
  assertDevelopmentRun(ctx.prefix, { APP_ENV: ctx.appEnv, DB_NAME_PREFIX: ctx.prefix, MONGODB_URI: process.env['FLOOD_CLOUD_TEST_MONGO_URI'] });
  const world = await startKeysWorld(ctx, { env: { ...env } });
  cleanup.add(() => world.office.close());
  const groupId = world.group(0).groupId;
  const placeId = world.group(0).ownPlaceId;
  const database = ctx.databases.group(groupId, 'cluster0');
  const common = ctx.databases.common();
  if (!(await createStoreEventsIndexes(database, groupId, memoryLogger().logger)) || !(await createPublicOrdersIndexes(database, groupId, memoryLogger().logger))) {
    throw new Error('an index creation failed');
  }
  await common.collection('groups').updateOne({ _id: groupId }, { $set: { 'settings.delivery': true, 'settings.rooms': true, 'settings.languages': ['it'], publicApi: { enabled: true } } });
  await common.collection('places').updateMany({}, { $set: { trash: false, status: true } });
  await common.collection('companies').updateMany({}, { $set: { currencyCode: 'EUR' } });
  await common.collection('places').updateOne(
    { _id: placeId },
    {
      $set: {
        timezone: 'Europe/Rome',
        listId: LIST,
        'general.priceLists': [{ id: 'list-2', allYouCanEat: false }],
        deliveryTakeAway: { status: true, delivery: false, deliveryListId: '', takeAwayListId: '', shippingCosts: [] },
        selfOrdering: { status: true },
        openingTime: OPEN_ALL,
        'delivery.time': CLOSED,
        'delivery.minAmount': { EUR: { code: 'EUR', value: 5 } },
      },
    },
  );
  const catalog = catalogCollections(ctx, world);
  const categoryId = new ObjectId();
  const productId = new ObjectId();
  const flagged: Document = { integrations: { floodOrders: true } };
  await catalog.categories.insertOne(legacyCategory({ _id: categoryId, ...flagged, variants: [] }));
  await catalog.products.insertOne(legacyFullProduct({ _id: productId, ...flagged, prices: [legacyPrice({ listId: LIST, taxed: new Double(8.5) })], variantsRequired: [], variants: [], categories: [categoryId] }));
  const made = await world.makeKey(0, { name: 'E2E orders', permissions: ['orders:read', 'orders:write', 'places:read', 'catalog:read'] });
  const store = await world.activate(placeId);
  return { world, groupId, placeId: placeId.toHexString(), productId: productId.toHexString(), orderKey: made.secret, storeKey: store.key };
}

// ---------------------------------------------------------------------------
// The server processes ("pods") and the round-robin proxy ("load balancer")
// ---------------------------------------------------------------------------

const SERVER = fileURLToPath(new URL('../../src/server.ts', import.meta.url));

/** A running `node src/server.ts` process. */
export interface ServerPod {
  readonly child: ChildProcess;
  readonly exited: Promise<number | null>;
  readonly port: number;
  /** The last lines of output, for a diagnosis (the server never logs a secret). */
  readonly tail: string[];
}

/**
 * Starts `node src/server.ts` on a port the system gives and waits for its start log.
 *
 * @param cwd Working directory (an empty one: no `.env` is read from it).
 * @param env The whole environment of the process (checked by {@link assertDevelopmentRun} before).
 * @param onLine Called with every line of standard output.
 */
export async function startServerPod(cwd: string, env: Record<string, string>, onLine?: (line: string) => void): Promise<ServerPod> {
  const child = spawn(process.execPath, [SERVER], { cwd, env: env as NodeJS.ProcessEnv });
  const tail: string[] = [];
  const keep = (chunk: Buffer): string[] => {
    const lines = chunk.toString().split('\n').filter((line) => line !== '');
    tail.push(...lines);
    tail.splice(0, Math.max(0, tail.length - 40));
    return lines;
  };
  const exited = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
  child.stderr!.on('data', keep);
  let seen = false;
  let pending = '';
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => {
      keep(chunk);
      pending += chunk.toString();
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        onLine?.(line);
        const found = seen ? undefined : /"port":(\d+)[^\n]*"msg":"server started"/.exec(line)?.[1];
        if (found !== undefined) {
          seen = true;
          resolve(Number(found));
        }
      }
    });
    void exited.then((code) => reject(new Error(`a server exited with ${String(code)} before it started: ${tail.join('\n')}`)));
  });
  return { child, exited, port, tail };
}

/** The proxy. */
export interface Proxy {
  /** Starts it on a port the system gives and returns the port. */
  start(): Promise<number>;
  close(): Promise<void>;
  readonly stats: { retries: number };
}

/** Hop-by-hop headers that a proxy must not forward. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host']);

/**
 * A round-robin reverse proxy over the live pods. The response is piped unbuffered (server-sent events). When a pod refuses the connection the next live pod is tried; a request that reached a pod that then died is answered `502`, except for the reads (`GET`),
 * which are tried again on the next pod. A stream cut in the middle is cut for the client too, so that it reconnects.
 *
 * @param live The pods that may receive a request now.
 */
export function createProxy(live: () => readonly { readonly port: number }[]): Proxy {
  let server: Server | null = null;
  let rotation = 0;
  const stats = { retries: 0 };
  const cleanups = new Set<() => void>();

  const forward = (req: IncomingMessage, res: ServerResponse, body: Buffer, attempted: Set<{ readonly port: number }>): void => {
    const candidates = live().filter((pod) => !attempted.has(pod));
    if (candidates.length === 0) {
      res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '1' });
      res.end('{"error":{"code":"UNAVAILABLE"}}');
      return;
    }
    const pod = candidates[rotation++ % candidates.length]!;
    attempted.add(pod);
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined && !HOP_BY_HOP.has(name)) {
        headers[name] = value;
      }
    }
    headers['content-length'] = String(body.length);
    headers['x-forwarded-for'] = req.socket.remoteAddress ?? '127.0.0.1';
    let reachedPod = false;
    const upstream = httpRequest({ host: '127.0.0.1', port: pod.port, method: req.method, path: req.url, headers, agent: false }, (answer) => {
      reachedPod = true;
      const out: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value !== undefined && !HOP_BY_HOP.has(name)) {
          out[name] = value;
        }
      }
      res.writeHead(answer.statusCode ?? 502, out);
      answer.on('data', (chunk: Buffer) => res.write(chunk));
      answer.on('end', () => res.end());
      answer.on('error', () => res.destroy());
      answer.on('aborted', () => res.destroy());
    });
    const close = (): void => void upstream.destroy();
    cleanups.add(close);
    res.on('close', () => {
      cleanups.delete(close);
      upstream.destroy();
    });
    upstream.on('error', (error: NodeJS.ErrnoException) => {
      cleanups.delete(close);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      // A refused connection never reached the pod: any request may go to the next one. A read may always be repeated.
      if (error.code === 'ECONNREFUSED' || (!reachedPod && req.method === 'GET')) {
        stats.retries += 1;
        forward(req, res, body, attempted);
        return;
      }
      res.writeHead(502, { 'content-type': 'application/json', 'retry-after': '1' });
      res.end('{"error":{"code":"BAD_GATEWAY"}}');
    });
    upstream.end(body);
  };

  return {
    stats,
    start: async () => {
      server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('error', () => res.destroy());
        req.on('end', () => forward(req, res, Buffer.concat(chunks), new Set()));
      });
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      return (server.address() as AddressInfo).port;
    },
    close: async () => {
      for (const close of cleanups) {
        close();
      }
      await new Promise<void>((resolve) => {
        server!.close(() => resolve());
        server!.closeAllConnections();
      });
    },
  };
}
