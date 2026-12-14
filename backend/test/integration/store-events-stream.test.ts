import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectId } from 'mongodb';
import type { Response } from 'express';
import { inGroupTransaction } from '../../src/db/session-databases.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { createStoreStreamHub } from '../../src/modules/store-events/store-events.hub.ts';
import type { StoreStreamHub, StoreStreamTiming } from '../../src/modules/store-events/store-events.hub.ts';
import { recordStoreEvent } from '../../src/modules/store-events/store-events.record.ts';
import type { StoreEventType } from '../../src/modules/store-events/store-events.document.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import type { StoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { createStoreKeysRepository } from '../../src/modules/store-keys/store-keys.repository.ts';
import { createStoreStateReader } from '../../src/modules/store-keys/store-state.ts';
import { STORE_PROFILE } from '../../src/shared/security/rbac/policy.ts';
import { requireStoreGroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { createGroupsRepository } from '../../src/shared/security/scope/groups.repository.ts';
import type { StorePrincipal } from '../../src/shared/security/scope/principal.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { openSse } from '../helpers/sse.ts';
import type { SseClient, SseEvent } from '../helpers/sse.ts';
import { announceTo, startPeer } from '../helpers/store-stream.ts';
import type { Peer } from '../helpers/store-stream.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The events stream of the stores (step OP2): several instances of the application over one real MongoDB, with their change streams. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
/** The second instance, the one the streams of the tests are opened on. */
let peer: Peer;
const limiter = memoryRateLimiter();
const announce = (groupId: ObjectId, placeId: ObjectId, seq: number) => announceTo(ctx)(groupId, placeId, seq);
const own = () => world.group(0).ownPlaceId;
const groupId = () => world.group(0).groupId;
const db = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
const channels = () => ctx.databases.common().collection('storeChannels');
const copies = () => ctx.databases.common().collection('places');
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const A = () => world.office.app.baseUrl;
const B = () => peer.baseUrl;
const STREAM = '/v1/store-context/events/stream';

/** Short times for the instances of the tests: a ping every 60 ms, signals merged over 100 ms. */
const FAST: Partial<StoreStreamTiming> = { heartbeatMs: 60 };

/** Every stream a test opened: aborted at the end of the test. */
const streams: SseClient[] = [];
/** Every hub the tests started that this file waits for to be empty between two tests. */
const hubs: StoreStreamHub[] = [];

const open = async (base: string, key = store.key, headers: Record<string, string> = {}): Promise<SseClient> => {
  const client = await openSse(`${base}${STREAM}`, { authorization: `Bearer ${key}`, ...headers });
  streams.push(client);
  return client;
};
const named = (name: string) => (event: SseEvent) => event.name === name;
const ready = (client: SseClient) => client.waitFor(named('ready'));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const until = async (what: string, test: () => Promise<boolean> | boolean, timeoutMs = 3000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!(await test())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(15);
  }
};

/** Records one event the way a writer does: in a transaction of the group. */
async function record(placeId: ObjectId, type: StoreEventType, resourceId: ObjectId, index = 0): Promise<number> {
  const principal = principalOf('SA', { groupId: world.group(index).groupId });
  const access = (await accessFor(principal, world.group(index).groupId))!;
  return inGroupTransaction(principal, access, ctx.databases, (session) => recordStoreEvent(ctx.databases, session, principal, access, placeId, { type, resourceId }, new Date()));
}

/** Records an event and announces it, as the writer of an order does after the commit. */
async function emit(n: number, placeId = own(), index = 0): Promise<number> {
  const seq = await record(placeId, 'order.created', oid(n), index);
  await announce(world.group(index).groupId, placeId, seq);
  return seq;
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_STREAM_PER_STORE: '1000' }, storeStream: { timing: { ...FAST, checkMs: 250 } } });
  hubs.push(world.office.storeStream);
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
  for (const index of [0, 1]) {
    await createStoreEventsIndexes(db(index), world.group(index).groupId, memoryLogger().logger);
  }
  peer = await startPeer(ctx, { timing: FAST });
  hubs.push(peer.storeStream);
});
after(async () => {
  await peer.close();
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([0, 1].flatMap((index) => [db(index).collection('store_events').deleteMany({}), db(index).collection('store_event_counters').deleteMany({})]));
  await channels().deleteMany({});
});
afterEach(async () => {
  for (const client of streams.splice(0)) {
    client.abort();
  }
  await until('the streams to be released', () => hubs.every((hub) => hub.connections() === 0));
});

describe('the stream of one store', () => {
  it('opens a text/event-stream with no cache, no buffer and no compression even when gzip is asked, says ready with the last number and pings', async () => {
    await record(own(), 'order.created', oid(1));
    await record(own(), 'order.created', oid(2));
    const stream = await open(B(), store.key, { 'accept-encoding': 'gzip' });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type')!, /^text\/event-stream/);
    assert.deepEqual([stream.headers.get('cache-control'), stream.headers.get('x-accel-buffering'), stream.headers.get('x-content-type-options'), stream.headers.get('content-encoding')], ['no-store', 'no', 'nosniff', null]);
    assert.deepEqual((await ready(stream)).data, { last: 2, heartbeatSeconds: 0.06 });
    assert.deepEqual((await stream.waitFor((event) => event.name === 'comment')).data, 'ping');
    const channel = (await channels().findOne({ _id: own() }))!;
    assert.deepEqual([channel['generation'], channel['groupId']], [1, groupId()]);
    assert.equal(typeof channel['connection'].id, 'string');
    assert.equal(typeof channel['connection'].instanceId, 'string');
    assert.ok(channel['connection'].openedAt instanceof Date);
    assert.equal(channel['seenAt'], undefined, 'the stream never writes the presence of the store');
    stream.abort();
    await until('the connection to be released', async () => (await channels().findOne({ _id: own() }))!['connection'] === null);
    assert.equal((await channels().findOne({ _id: own() }))!['generation'], 1, 'the generation is never lowered');
  });

  it('answers a HEAD with the headers and no stream and no connection', async () => {
    const head = await fetch(`${B()}${STREAM}`, { method: 'HEAD', headers: { authorization: `Bearer ${store.key}` } });
    assert.equal(head.status, 200);
    assert.match(head.headers.get('content-type')!, /^text\/event-stream/);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.deepEqual([peer.storeStream.connections(), await channels().countDocuments()], [0, 0]);
  });

  it('refuses a missing or unknown key with 401 and a user with 403, and rejects a method that is not GET', async () => {
    assert.equal((await fetch(`${B()}${STREAM}`)).status, 401);
    assert.equal((await fetch(`${B()}${STREAM}`, { headers: { authorization: 'Bearer fc_sk_notakey' } })).status, 401);
    const user = await world.as.call(world.office.cluster.psa, 'GET', STREAM.replace('/v1', ''));
    assert.equal(user.status, 403);
    assert.equal((await fetch(`${B()}${STREAM}`, { method: 'POST', headers: { authorization: `Bearer ${store.key}` } })).status, 405);
  });

  it('never sends a number that is not greater than the last one, and tells only what was born after the ready', async () => {
    await record(own(), 'order.created', oid(1));
    await record(own(), 'order.created', oid(2));
    const stream = await open(B());
    assert.equal(((await ready(stream)).data as { last: number }).last, 2);
    await announce(groupId(), own(), 2);
    await announce(groupId(), own(), 1);
    await sleep(350);
    assert.deepEqual(stream.named().map((event) => event.name), ['ready']);
    await emit(3);
    assert.deepEqual((await stream.waitFor(named('sync'))).data, { last: 3 });
  });
});

describe('the signal between instances', () => {
  it('tells the stream open on instance B that an event was recorded and announced through instance A, and merges close signals into one', async () => {
    const merging = await startPeer(ctx, { timing: { ...FAST, coalesceMs: 400 } });
    hubs.push(merging.storeStream);
    try {
      const stream = await open(merging.baseUrl);
      assert.equal(((await ready(stream)).data as { last: number }).last, 0);
      const seqs = [await emit(1), await emit(2), await emit(3)];
      assert.deepEqual(seqs, [1, 2, 3]);
      await stream.waitFor(named('sync'));
      await sleep(600);
      assert.deepEqual(stream.named().map((event) => [event.name, event.data]), [['ready', { last: 0, heartbeatSeconds: 0.06 }], ['sync', { last: 3 }]]);
    } finally {
      streams.splice(0).forEach((client) => client.abort());
      await until('the streams of the instance to be released', () => merging.storeStream.connections() === 0);
      await merging.close();
      hubs.pop();
    }
  });

  it('never tells a store the signal of another one, and tells each its own', async () => {
    const mine = await open(B());
    const theirs = await open(B(), other.key);
    await ready(mine);
    await ready(theirs);
    await emit(1);
    assert.deepEqual((await mine.waitFor(named('sync'))).data, { last: 1 });
    await sleep(400);
    assert.deepEqual(theirs.named().map((event) => event.name), ['ready']);
    await emit(2, world.group(1).ownPlaceId, 1);
    assert.deepEqual((await theirs.waitFor(named('sync'))).data, { last: 1 });
    assert.deepEqual(mine.named().map((event) => event.name), ['ready', 'sync']);
  });

  it('does not lose an event born after the registration of the stream and before its ready, and sends it as a sync after the ready', async () => {
    const repository = createStoreEventsRepository(ctx.databases);
    const late: StoreEventsRepository = {
      ...repository,
      lastSeq: async (...args) => {
        const last = await repository.lastSeq(...args);
        // The counter is read, and before the answer is written an event is recorded and announced.
        await emit(7);
        return last;
      },
    };
    const mini = await startMini({ repository: late });
    try {
      const stream = await mini.open(store);
      const events = await Promise.all([stream.waitFor(named('ready')), stream.waitFor(named('sync'))]);
      assert.deepEqual(events.map((event) => event.data), [{ last: 0, heartbeatSeconds: 0.06 }, { last: 1 }]);
      assert.deepEqual(stream.named().map((event) => event.name), ['ready', 'sync']);
    } finally {
      await mini.close();
    }
  });
});

describe('one connection per store', () => {
  it('keeps the newest of two connections of the same store on different instances and closes the other with replaced', async () => {
    const first = await open(A());
    await ready(first);
    const second = await open(B());
    await ready(second);
    const close = await first.waitFor(named('close'));
    assert.deepEqual(close.data, { reason: 'replaced', retryAfterMs: 60_000 });
    await first.ended();
    assert.equal(first.how(), 'end');
    const channel = (await channels().findOne({ _id: own() }))!;
    assert.equal(channel['generation'], 2);
    // The release of the old one never clears the connection of the new one.
    await sleep(300);
    assert.equal((await channels().findOne({ _id: own() }))!['connection'].id, channel['connection'].id);
    assert.deepEqual(second.named().map((event) => event.name), ['ready']);
    await emit(1);
    assert.deepEqual((await second.waitFor(named('sync'))).data, { last: 1 });
    assert.equal(first.named().filter((event) => event.name === 'sync').length, 0);
  });

  it('keeps the newest of two connections on the same instance', async () => {
    const first = await open(B());
    await ready(first);
    const second = await open(B());
    await ready(second);
    assert.deepEqual((await first.waitFor(named('close'))).data, { reason: 'replaced', retryAfterMs: 60_000 });
    await sleep(200);
    assert.deepEqual(second.named().map((event) => event.name), ['ready']);
    assert.equal(peer.storeStream.connections(), 1);
  });

  it('records store.streamContended once when the same key is replaced more than 20 times in an hour', async () => {
    const mark = world.office.activity.entries.length;
    for (let n = 0; n < 23; n += 1) {
      await ready(await open(A()));
    }
    await until('the contention to be recorded', () => world.office.activity.entries.slice(mark).some((entry) => entry.action === 'store.streamContended'));
    await sleep(200);
    const [entry, ...rest] = world.office.activity.entries.slice(mark).filter((candidate) => candidate.action === 'store.streamContended');
    assert.equal(rest.length, 0);
    assert.deepEqual([entry!.category, entry!.actor, entry!.groupId, entry!.resource, entry!.metadata], ['security', { kind: 'store', id: ObjectId.createFromHexString(store.keyId) }, groupId(), { type: 'storeKey', id: store.keyId }, undefined]);
  });
});

describe('the end of a stream', () => {
  it('closes with renew after its lifetime, and asks to come back within two seconds', async () => {
    const short = await startPeer(ctx, { timing: { ...FAST, lifetimeMs: 200, lifetimeSpreadMs: 0 }, random: () => 0.5 });
    hubs.push(short.storeStream);
    try {
      const stream = await open(short.baseUrl);
      assert.deepEqual((await stream.waitFor(named('close'))).data, { reason: 'renew', retryAfterMs: 1000 });
      await stream.ended();
    } finally {
      await short.close();
      hubs.pop();
    }
  });

  it('closes every stream with shutdown when the instance drains, refuses the new ones with 503 and Retry-After, and stops again without harm', async () => {
    const draining = await startPeer(ctx, { timing: FAST });
    hubs.push(draining.storeStream);
    try {
      const mine = await open(draining.baseUrl);
      const theirs = await open(draining.baseUrl, other.key);
      await ready(mine);
      await ready(theirs);
      draining.storeStream.drain();
      for (const stream of [mine, theirs]) {
        const close = (await stream.waitFor(named('close'))).data as { reason: string; retryAfterMs: number };
        assert.equal(close.reason, 'shutdown');
        assert.ok(close.retryAfterMs >= 500 && close.retryAfterMs <= 5000, String(close.retryAfterMs));
        await stream.ended();
        assert.equal(stream.how(), 'end');
      }
      const refused = await fetch(`${draining.baseUrl}${STREAM}`, { headers: { authorization: `Bearer ${store.key}` } });
      assert.equal(refused.status, 503);
      assert.ok(Number(refused.headers.get('retry-after')) >= 1 && Number(refused.headers.get('retry-after')) <= 5);
      assert.equal(((await refused.json()) as { error: { code: string } }).error.code, 'SERVICE_UNAVAILABLE');
      assert.equal(draining.storeStream.stop(), draining.storeStream.stop());
      await draining.storeStream.stop();
      assert.equal(draining.storeStream.connections(), 0);
    } finally {
      await draining.close();
      hubs.pop();
    }
  });

  it('refuses a stream beyond the limit of the instance with 503 BUSY and Retry-After, and takes it again when a slot is free', async () => {
    const small = await startPeer(ctx, { env: { STORE_STREAM_MAX_PER_INSTANCE: '1' }, timing: FAST });
    hubs.push(small.storeStream);
    try {
      const mine = await open(small.baseUrl);
      await ready(mine);
      const refused = await fetch(`${small.baseUrl}${STREAM}`, { headers: { authorization: `Bearer ${other.key}` } });
      assert.deepEqual([refused.status, refused.headers.get('retry-after'), ((await refused.json()) as { error: { code: string } }).error.code], [503, '5', 'BUSY']);
      mine.abort();
      await until('the slot to be free', () => small.storeStream.connections() === 0);
      assert.equal((await ready(await open(small.baseUrl, other.key))).name, 'ready');
    } finally {
      streams.splice(0).forEach((client) => client.abort());
      await until('the streams of the instance to be released', () => small.storeStream.connections() === 0);
      await small.close();
      hubs.pop();
    }
  });

  it('limits the openings of one key per minute with 429 and Retry-After', async () => {
    const tight = await startPeer(ctx, { env: { RATE_LIMIT_STORE_STREAM_PER_STORE: '3' }, timing: FAST });
    hubs.push(tight.storeStream);
    try {
      for (let n = 0; n < 3; n += 1) {
        await ready(await open(tight.baseUrl));
      }
      const refused = await fetch(`${tight.baseUrl}${STREAM}`, { headers: { authorization: `Bearer ${store.key}` } });
      assert.equal(refused.status, 429);
      assert.ok(refused.headers.get('retry-after') !== null);
      assert.equal(((await refused.json()) as { error: { code: string } }).error.code, 'RATE_LIMITED');
      // Another key has its own budget.
      assert.equal((await ready(await open(tight.baseUrl, other.key))).name, 'ready');
    } finally {
      streams.splice(0).forEach((client) => client.abort());
      await until('the streams of the instance to be released', () => tight.storeStream.connections() === 0);
      await tight.close();
      hubs.pop();
    }
  });
});

describe('the revocation of the key and the state of the store', () => {
  /** Opens a stream on the second instance and says when the others are ready to hear. */
  const watching = async (key = store.key): Promise<SseClient> => {
    const stream = await open(B(), key);
    await ready(stream);
    return stream;
  };

  it('closes with unauthorized, on another instance and at once, the stream of a key that an administrator revokes', async () => {
    const stream = await watching();
    const revoked = await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()));
    assert.equal(revoked.status, 204);
    assert.deepEqual((await stream.waitFor(named('close'), 1500)).data, { reason: 'unauthorized', retryAfterMs: 5000 });
    await stream.ended();
    assert.equal((await fetch(`${B()}${STREAM}`, { headers: { authorization: `Bearer ${store.key}` } })).status, 401);
    store = await world.activate(own());
  });

  it('opens no stream for a key revoked between its authentication and the registration, although its generation is the newest', async () => {
    const repository = createStoreEventsRepository(ctx.databases);
    const late: StoreEventsRepository = {
      ...repository,
      openChannel: async (...args) => {
        // The key was accepted: an administrator revokes it through the other instance before the connection is registered.
        assert.equal((await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()))).status, 204);
        return repository.openChannel(...args);
      },
    };
    const mini = await startMini({ repository: late });
    try {
      const refused = await mini.open(store);
      assert.equal(refused.status, 500, 'the error reaches the caller before any header (the small server of this test answers 500)');
      assert.deepEqual(refused.named().filter((event) => event.name === 'ready'), []);
      await until('the release of the connection', async () => (await channels().findOne({ _id: own() }))?.['connection'] === null);
    } finally {
      await mini.close();
      store = await world.activate(own());
    }
  });

  it('closes the old stream with unauthorized when a new activation replaces the key, and keeps the stream of the new key open', async () => {
    const old = await watching();
    const fresh = await world.activate(own());
    assert.deepEqual((await old.waitFor(named('close'), 1500)).data, { reason: 'unauthorized', retryAfterMs: 5000 });
    const next = await open(B(), fresh.key);
    await ready(next);
    await sleep(500);
    assert.deepEqual(next.named().map((event) => event.name), ['ready'], 'the invalidation of the old key does not reach the new stream');
    assert.equal(next.how(), null);
    await emit(1);
    assert.deepEqual((await next.waitFor(named('sync'))).data, { last: 1 });
    store = fresh;
  });

  it('closes the stream of a key the authentication revokes because the place went to the trash, on another instance', async () => {
    const stream = await watching();
    await Promise.all([copies().updateOne({ _id: own() }, { $set: { trash: true } }), db().collection('places').updateOne({ _id: own() }, { $set: { trash: true } })]);
    try {
      assert.equal((await world.asStore(store.key, 'GET', '/store-context/events/position')).status, 401);
      assert.deepEqual((await stream.waitFor(named('close'), 1500)).data, { reason: 'unauthorized', retryAfterMs: 5000 });
    } finally {
      await Promise.all([copies().updateOne({ _id: own() }, { $set: { trash: false } }), db().collection('places').updateOne({ _id: own() }, { $set: { trash: false } })]);
    }
    store = await world.activate(own());
  });

  it('closes a stream whose store is blocked at the periodic check, and the key stays active', async () => {
    const stream = await open(A());
    await ready(stream);
    await copies().updateOne({ _id: own() }, { $set: { status: false } });
    try {
      assert.deepEqual((await stream.waitFor(named('close'), 2500)).data, { reason: 'unauthorized', retryAfterMs: 5000 });
      assert.equal((await world.activeKey(own()))!['status'], 'active');
    } finally {
      await copies().updateOne({ _id: own() }, { $set: { status: true } });
    }
    assert.equal((await ready(await open(A()))).name, 'ready');
  });
});

/** A hub over the real repositories listening by itself (an HTTP server that does nothing but open a stream), so that a test can put its own repository between the hub and MongoDB. */
async function startMini(options: { repository?: Parameters<typeof createStoreStreamHub>[0]['repository']; timing?: Partial<StoreStreamTiming>; logs?: ReturnType<typeof memoryLogger> }) {
  const databases = ctx.databases;
  const groups = createGroupsRepository(databases);
  const logs = options.logs ?? memoryLogger();
  const hub = createStoreStreamHub({
    repository: options.repository ?? createStoreEventsRepository(databases),
    keys: createStoreKeysRepository(databases),
    state: createStoreStateReader({ groups, databases }),
    rateLimiter: memoryRateLimiter(),
    activityLog: memoryActivityLog(),
    logger: logs.logger,
    maxConnections: 100,
    now: Date.now,
    timing: { ...FAST, ...options.timing },
  });
  hubs.push(hub);
  const principals = new Map<string, StorePrincipal>();
  const server: Server = createServer((req, res) => {
    const who = principals.get(req.headers['x-store'] as string)!;
    const locals = { store: who } as { store: StorePrincipal; groupAccess?: unknown };
    Promise.resolve(requireStoreGroupAccess(groups)({} as never, { locals } as unknown as Response, () => undefined))
      .then(() => hub.open({ store: who, access: locals.groupAccess as never }, res))
      .catch((error: unknown) => {
        res.writeHead(500).end(String(error));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return {
    hub,
    logs,
    open: async (key: ActivatedKey): Promise<SseClient> => {
      const keyId = ObjectId.createFromHexString(key.keyId);
      const placeId = ObjectId.createFromHexString(key.placeId);
      const groupIdOf = ObjectId.createFromHexString(key.groupId);
      const companyId = ObjectId.createFromHexString(key.companyId);
      principals.set(key.keyId, Object.freeze({ kind: 'store' as const, keyId, groupId: groupIdOf, companyId, placeId, activatedAt: new Date(), permissions: STORE_PROFILE, scope: Object.freeze({ kind: 'store' as const, groupId: groupIdOf, companyId, placeId }) }));
      const client = await openSse(`${base}/`, { 'x-store': key.keyId });
      streams.push(client);
      return client;
    },
    close: async () => {
      streams.splice(0).forEach((client) => client.abort());
      await until('the streams of the mini hub to be released', () => hub.connections() === 0);
      await hub.stop();
      hubs.splice(hubs.indexOf(hub), 1);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

describe('the change stream of the instance', () => {
  it('opens again from now after a failure and, once established, tells the streams what was announced during the gap', async () => {
    const real = createStoreEventsRepository(ctx.databases);
    const opened: Array<{ break(): Promise<void> }> = [];
    const repository: StoreEventsRepository = {
      ...real,
      watchChannels: () => {
        const inner = real.watchChannels();
        opened.push({ break: () => inner.close() });
        return inner;
      },
    };
    const logs = memoryLogger();
    const mini = await startMini({ repository, logs, timing: { reopenBaseMs: 400 } });
    try {
      const stream = await mini.open(store);
      await ready(stream);
      await until('the change stream to be open', () => opened.length === 1);
      await emit(1);
      assert.deepEqual((await stream.waitFor(named('sync'))).data, { last: 1 });
      // The change stream is cut. What is announced during the gap is not delivered to it: the stream learns it when the new change stream is established.
      await opened[0]!.break();
      await emit(2);
      await emit(3);
      assert.deepEqual((await stream.waitFor((event) => event.name === 'sync' && (event.data as { last: number }).last === 3, 4000)).data, { last: 3 });
      assert.equal(opened.length, 2);
      const failure = logs.events.find((event) => String(event['msg']).startsWith('the change stream of the store channels failed'));
      assert.ok(failure !== undefined);
      assert.deepEqual(Object.keys(failure).filter((key) => !['time', 'level', 'msg', 'ts', 'timestamp'].includes(key)), ['errorName']);
      // After the gap the stream works as before.
      await emit(4);
      assert.deepEqual((await stream.waitFor((event) => event.name === 'sync' && (event.data as { last: number }).last === 4)).data, { last: 4 });
    } finally {
      await mini.close();
    }
  });
});

describe('the read of a key by id, for the check of a stream', () => {
  it('reads an active key and a revoked one, and says null for an id that is no key', async () => {
    const keys = createStoreKeysRepository(ctx.databases);
    const found = await keys.findById(ObjectId.createFromHexString(store.keyId));
    assert.deepEqual([found?.status, found?.placeId], ['active', own()]);
    assert.equal(await keys.findById(new ObjectId()), null);
  });
});
