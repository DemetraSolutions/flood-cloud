import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction } from '../../src/db/session-databases.ts';
import { createStoreEventsIndexGuard, createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { recordStoreEvent } from '../../src/modules/store-events/store-events.record.ts';
import type { StoreEventType } from '../../src/modules/store-events/store-events.document.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { createStoreEventsService } from '../../src/modules/store-events/store-events.service.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The events of the stores (step OP1): the registry of numbered events, its three routes with a store key, and the channel in the common database, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const groupId = () => world.group(0).groupId;
const db = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
const events = (index = 0) => db(index).collection('store_events');
const counters = (index = 0) => db(index).collection('store_event_counters');
const channels = () => ctx.databases.common().collection('storeChannels');
const PATH = '/store-context/events';
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const get = (query = '', key = store.key) => send('GET', `${PATH}${query}`, undefined, key);
const position = (key = store.key) => send('GET', `${PATH}/position`, undefined, key);
const acknowledge = (body: unknown, key = store.key) => send('PUT', `${PATH}/position`, body, key);
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const NOW = Date.now();

/** Records one event the way a writer does: in a transaction of the group. */
async function record(placeId: ObjectId, type: StoreEventType, resourceId: ObjectId, index = 0, fail = false): Promise<number> {
  const principal = principalOf('SA', { groupId: world.group(index).groupId });
  const access = (await accessFor(principal, world.group(index).groupId))!;
  return inGroupTransaction(principal, access, ctx.databases, async (session) => {
    const seq = await recordStoreEvent(ctx.databases, session, principal, access, placeId, { type, resourceId }, new Date());
    if (fail) {
      throw new Error('the transaction fails after the event');
    }
    return seq;
  });
}

const order = (n: number, placeId: ObjectId = own(), extra: Document = {}): Document => ({ _id: oid(n), placeId, provider: 'glovo', reference: `G-${n}`, products: [], payments: [], discountValue: 0, prepaid: false, insertDate: new Date(NOW), ...extra });
const reservation = (n: number, placeId: ObjectId = own(), extra: Document = {}): Document => ({ _id: oid(n), placeId, timestampId: `ts-${n}`, dateFrom: new Date(NOW), seats: 2, insertDate: new Date(NOW), ...extra });
const seqs = (reply: Awaited<ReturnType<typeof get>>): number[] => reply.body.data.map((item: { seq: number }) => item.seq);

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter });
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
  for (const index of [0, 1]) {
    assert.equal(await createStoreEventsIndexes(db(index), world.group(index).groupId, memoryLogger().logger), true);
  }
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([0, 1].flatMap((index) => [events(index).deleteMany({}), counters(index).deleteMany({}), db(index).collection('integration_orders').deleteMany({}), db(index).collection('table_reservation').deleteMany({})]));
  await channels().deleteMany({});
});

describe('the recording of an event', () => {
  it('gives contiguous and unique numbers to 50 concurrent transactions of one store, while another store counts on its own', async () => {
    const mine = Array.from({ length: 50 }, (_, n) => record(own(), 'order.created', oid(n + 1)));
    const second = new ObjectId();
    const theirs = Array.from({ length: 20 }, (_, n) => record(second, 'tableReservation.created', oid(n + 100)));
    const [first, again] = await Promise.all([Promise.all(mine), Promise.all(theirs)]);
    assert.deepEqual([...first].sort((a, b) => a - b), Array.from({ length: 50 }, (_, n) => n + 1));
    assert.deepEqual([...again].sort((a, b) => a - b), Array.from({ length: 20 }, (_, n) => n + 1));
    const stored = await events().find({ placeId: own() }).sort({ seq: 1 }).toArray();
    assert.deepEqual(stored.map((event) => event['seq']), Array.from({ length: 50 }, (_, n) => n + 1));
    assert.deepEqual([stored[0]!['type'], stored[0]!['resourceKind']], ['order.created', 'order']);
    assert.ok(stored[0]!['occurredAt'] instanceof Date);
    assert.deepEqual(Object.keys(stored[0]!).sort(), ['_id', 'occurredAt', 'placeId', 'resourceId', 'resourceKind', 'seq', 'type']);
    assert.equal((await events().find({ placeId: second }).toArray()).every((event) => event['resourceKind'] === 'tableReservation'), true);
    assert.deepEqual([(await counters().findOne({ _id: own() }))!['lastSeq'], (await counters().findOne({ _id: second }))!['lastSeq']], [50, 20]);
  });

  it('leaves no event and no hole when the transaction is aborted', async () => {
    assert.equal(await record(own(), 'order.created', oid(1)), 1);
    await assert.rejects(record(own(), 'order.canceled', oid(1), 0, true), /the transaction fails after the event/);
    assert.equal(await events().countDocuments(), 1);
    assert.equal((await counters().findOne({ _id: own() }))!['lastSeq'], 1);
    assert.equal(await record(own(), 'order.canceled', oid(1)), 2);
    assert.deepEqual((await events().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']), [1, 2]);
  });

  it('refuses a second event with the same number of the same store (the unique index)', async () => {
    await record(own(), 'order.created', oid(1));
    await assert.rejects(events().insertOne({ placeId: own(), seq: 1, type: 'order.created', resourceKind: 'order', resourceId: oid(2), occurredAt: new Date() }), { code: 11000 });
  });
});

describe('the time of an event', () => {
  it('reads occurredAt of one event of the point of sale by its number, null for a missing one or one of another point of sale', async () => {
    const principal = principalOf('SA', { groupId: groupId() });
    const access = (await accessFor(principal, groupId()))!;
    const repository = createStoreEventsRepository(ctx.databases);
    const before = Date.now();
    const seq = await record(own(), 'order.created', oid(1));
    const at = await repository.eventTime(principal, access, own(), seq);
    assert.ok(at instanceof Date && at.getTime() >= before - 1000 && at.getTime() <= Date.now() + 1000);
    assert.equal(await repository.eventTime(principal, access, own(), seq + 1), null);
    assert.equal(await repository.eventTime(principal, access, new ObjectId(), seq), null);
    // The access of another group reads another database: the event of this group is not there.
    const otherId = world.group(1).groupId;
    const otherPrincipal = principalOf('SA', { groupId: otherId });
    const otherAccess = (await accessFor(otherPrincipal, otherId))!;
    assert.equal(await repository.eventTime(otherPrincipal, otherAccess, own(), seq), null);
  });
});

describe('the indexes of the events', () => {
  it('has the unique index of the number and the TTL one of 14 days, and the guard says so', async () => {
    const indexes = await events().indexes();
    assert.deepEqual(indexes.map((index) => [index.name, index.key, index.unique ?? false, index.expireAfterSeconds ?? null]), [['_id_', { _id: 1 }, false, null], ['placeId_1_seq_1', { placeId: 1, seq: 1 }, true, null], ['occurredAt_1', { occurredAt: 1 }, false, 1_209_600]]);
    const guard = createStoreEventsIndexGuard(ctx.databases, memoryLogger().logger);
    const principal = principalOf('SA', { groupId: groupId() });
    assert.equal(await guard.ensure(principal, (await accessFor(principal, groupId()))!), true);
  });
});

describe('the reading of the events', () => {
  it('answers an empty page at the start, with no-store, and a page with the current state of each resource', async () => {
    const empty = await get('?after=0');
    assert.deepEqual([empty.status, empty.body.data, empty.body.page, empty.headers.get('cache-control')], [200, [], { limit: 50, next: null }, 'no-store']);
    await db().collection('integration_orders').insertOne(order(1, own(), { canceled: true }));
    await db().collection('table_reservation').insertOne(reservation(2));
    await record(own(), 'order.created', oid(1));
    await record(own(), 'tableReservation.created', oid(2));
    await record(own(), 'tableReservation.updated', oid(2));
    await record(own(), 'order.canceled', oid(1));
    const read = await get('?after=0');
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.data.map((item: { seq: number; type: string; resource: unknown }) => [item.seq, item.type, item.resource]), [
      [1, 'order.created', { kind: 'order', id: hex(oid(1)) }],
      [2, 'tableReservation.created', { kind: 'tableReservation', id: hex(oid(2)) }],
      [3, 'tableReservation.updated', { kind: 'tableReservation', id: hex(oid(2)) }],
      [4, 'order.canceled', { kind: 'order', id: hex(oid(1)) }],
    ]);
    assert.match(read.body.data[0].occurredAt, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    // The current state is the one of the reading, also for the first event of an order that was canceled later.
    assert.deepEqual([read.body.data[0].current.id, read.body.data[0].current.canceled, read.body.data[0].current.reference], [hex(oid(1)), true, 'G-1']);
    assert.deepEqual([read.body.data[1].current.id, read.body.data[1].current.timestampId, read.body.data[2].current.seats], [hex(oid(2)), 'ts-2', 2]);
    assert.equal(JSON.stringify(read.body).includes('requestRaw'), false);
    assert.deepEqual(read.body.page, { limit: 50, next: null });
    // From the middle, and exactly at the end.
    assert.deepEqual(seqs(await get('?after=2')), [3, 4]);
    assert.deepEqual((await get('?after=4')).body.data, []);
  });

  it('updates the current state and gives null after the deletion or for a resource of another point of sale', async () => {
    await db().collection('integration_orders').insertMany([order(1), order(2, new ObjectId()), order(3, world.group(0).ownPlaceId.toHexString() as unknown as ObjectId)]);
    await record(own(), 'order.created', oid(1));
    await record(own(), 'order.created', oid(2));
    await record(own(), 'order.created', oid(3));
    await record(own(), 'order.created', oid(4));
    const current = (reply: Awaited<ReturnType<typeof get>>) => reply.body.data.map((item: { current: { reference: string } | null }) => item.current?.reference ?? null);
    assert.deepEqual(current(await get('?after=0')), ['G-1', null, 'G-3', null]);
    await db().collection('integration_orders').updateOne({ _id: oid(1) }, { $set: { reference: 'CHANGED' } });
    assert.equal(current(await get('?after=0'))[0], 'CHANGED');
    await db().collection('integration_orders').deleteOne({ _id: oid(1) });
    assert.equal(current(await get('?after=0'))[0], null);
  });

  it('pages by number: next is the last number given while there is more, and null on the last page', async () => {
    for (let n = 1; n <= 7; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    const first = await get('?after=0&limit=3');
    assert.deepEqual([seqs(first), first.body.page], [[1, 2, 3], { limit: 3, next: '3' }]);
    const second = await get(`?after=${first.body.page.next}&limit=3`);
    assert.deepEqual([seqs(second), second.body.page.next], [[4, 5, 6], '6']);
    const third = await get(`?after=${second.body.page.next}&limit=3`);
    assert.deepEqual([seqs(third), third.body.page], [[7], { limit: 3, next: null }]);
    const exact = await get('?after=4&limit=3');
    assert.deepEqual([seqs(exact), exact.body.page.next], [[5, 6, 7], null]);
  });

  it('answers 409 eventsExpired when the first event is not after+1, when there is none but after is below the last number, and when after is above it', async () => {
    for (let n = 1; n <= 5; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    const expired = (reply: Awaited<ReturnType<typeof get>>) => [reply.status, reply.body.error.code, reply.body.error.details];
    const detail = [{ field: 'after', issue: 'eventsExpired' }];
    await events().deleteMany({ seq: { $lte: 2 } });
    assert.deepEqual(expired(await get('?after=0')), [409, 'CONFLICT', detail]);
    assert.deepEqual(expired(await get('?after=1')), [409, 'CONFLICT', detail]);
    assert.deepEqual(seqs(await get('?after=2')), [3, 4, 5]);
    assert.deepEqual(expired(await get('?after=99')), [409, 'CONFLICT', detail]);
    await events().deleteMany({});
    assert.deepEqual(expired(await get('?after=2')), [409, 'CONFLICT', detail]);
    assert.deepEqual((await get('?after=5')).body.data, []);
  });

  it('gives only the contiguous prefix when a hole is left in the middle, with a next that leads to the 409', async () => {
    for (let n = 1; n <= 5; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    await events().deleteOne({ seq: 3 });
    const page = await get('?after=0');
    assert.deepEqual([seqs(page), page.body.page.next], [[1, 2], '2']);
    assert.equal((await get('?after=2')).status, 409);
    // A hole right after the limit's extra event is seen too.
    await events().deleteOne({ seq: 2 });
    const short = await get('?after=0&limit=1');
    assert.deepEqual([seqs(short), short.body.page.next], [[1], '1']);
  });

  it('never gives the events, the resources or the position of another point of sale or group', async () => {
    const stranger = new ObjectId();
    await db().collection('integration_orders').insertOne(order(1));
    await db(1).collection('integration_orders').insertOne(order(1, world.group(1).ownPlaceId));
    await record(own(), 'order.created', oid(1));
    await record(stranger, 'order.created', oid(1));
    await record(world.group(1).ownPlaceId, 'order.created', oid(1), 1);
    await record(world.group(1).ownPlaceId, 'order.created', oid(1), 1);
    assert.deepEqual(seqs(await get('?after=0')), [1]);
    assert.deepEqual(seqs(await get('?after=0', other.key)), [1, 2]);
    assert.deepEqual((await position()).body.data, { last: 1, acknowledged: null });
    assert.deepEqual((await position(other.key)).body.data, { last: 2, acknowledged: null });
    assert.equal((await acknowledge({ acknowledged: 2 })).status, 422);
    assert.equal((await acknowledge({ acknowledged: 2 }, other.key)).status, 204);
    assert.deepEqual((await position()).body.data.acknowledged, null);
  });

  it('marks the store as seen at most every 30 seconds with the group, and a rejected read marks nothing', async () => {
    assert.equal(await channels().countDocuments(), 0);
    assert.equal((await get('?after=9')).status, 409);
    assert.equal((await get('?after=-1')).status, 422);
    assert.equal(await channels().countDocuments(), 0);
    assert.equal((await get('?after=0')).status, 200);
    const seen = (await channels().findOne({ _id: own() }))!;
    assert.deepEqual(seen['groupId'], groupId());
    assert.equal((seen['seenAt'] as Date).getTime() % 30_000, 0);
    assert.ok(Date.now() - (seen['seenAt'] as Date).getTime() < 120_000);
    assert.equal(Object.keys(seen).sort().join(), '_id,groupId,seenAt');
    await get('?after=0');
    // The same step, or the next one when the two reads straddle a boundary of 30 seconds: never anything in between.
    assert.ok([0, 30_000].includes(((await channels().findOne({ _id: own() }))!['seenAt'] as Date).getTime() - (seen['seenAt'] as Date).getTime()));
  });

  it('refuses a missing or invalid after and an invalid limit with 422', async () => {
    for (const query of ['', '?limit=5', '?after=', '?after=-1', '?after=abc', '?after=1.5', '?after=1&after=2', '?after=9007199254740993', '?after=0&limit=0', '?after=0&limit=51', '?after=0&limit=x', '?after=0&other=1', '?after[$gt]=0']) {
      const reply = await get(query);
      assert.equal(reply.status, 422, query);
    }
    assert.equal((await get('?after=0&limit=50')).status, 200);
    assert.equal((await get('?after=999999999999999')).status, 409, 'above the last number: realign');
    assert.equal((await get('?after=9007199254740991')).status, 422, 'the shared integer parser of a query reads at most 15 digits');
  });
});

describe('the position', () => {
  it('starts at 0 and null, and takes the first confirmation, also a 0', async () => {
    const start = await position();
    assert.deepEqual([start.status, start.body.data, start.headers.get('cache-control')], [200, { last: 0, acknowledged: null }, 'no-store']);
    const zero = await acknowledge({ acknowledged: 0 });
    assert.deepEqual([zero.status, zero.headers.get('cache-control'), zero.body], [204, 'no-store', undefined]);
    assert.deepEqual((await position()).body.data, { last: 0, acknowledged: 0 });
    const stored = (await channels().findOne({ _id: own() }))!;
    assert.deepEqual([stored['ackedSeq'], stored['ackedAt'] instanceof Date, stored['groupId']], [0, true, groupId()]);
  });

  it('never goes back, never past the last number, and moves the instant only when the number grows', async () => {
    for (let n = 1; n <= 5; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    assert.equal((await acknowledge({ acknowledged: 3 })).status, 204);
    const first = (await channels().findOne({ _id: own() }))!;
    assert.equal((await acknowledge({ acknowledged: 2 })).status, 204);
    assert.equal((await acknowledge({ acknowledged: 3 })).status, 204);
    assert.deepEqual((await channels().findOne({ _id: own() }))!['ackedAt'], first['ackedAt']);
    assert.deepEqual((await position()).body.data, { last: 5, acknowledged: 3 });
    assert.equal((await acknowledge({ acknowledged: 5 })).status, 204);
    assert.deepEqual((await position()).body.data, { last: 5, acknowledged: 5 });
    const past = await acknowledge({ acknowledged: 6 });
    assert.deepEqual([past.status, past.body.error.code, past.body.error.details], [422, 'VALIDATION_ERROR', [{ field: 'acknowledged', issue: 'maximum' }]]);
    assert.equal((await position()).body.data.acknowledged, 5);
  });

  it('stays monotone with concurrent confirmations', async () => {
    for (let n = 1; n <= 12; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    const values = [3, 9, 1, 12, 7, 5, 11, 2, 12, 4, 8, 6, 10, 0];
    const replies = await Promise.all(values.map((value) => acknowledge({ acknowledged: value })));
    assert.ok(replies.every((reply) => reply.status === 204), replies.map((reply) => reply.status).join());
    assert.equal((await position()).body.data.acknowledged, 12);
    assert.equal(await channels().countDocuments(), 1);
  });

  it('lets the confirmation of a restored database lower the stored number and the signal to the last number', async () => {
    for (let n = 1; n <= 4; n += 1) {
      await record(own(), 'order.created', oid(n));
    }
    await channels().insertOne({ _id: own(), groupId: groupId(), lastSeq: 10, ackedSeq: 10, ackedAt: new Date(0) });
    assert.deepEqual((await position()).body.data, { last: 4, acknowledged: 10 });
    assert.equal((await acknowledge({ acknowledged: 4 })).status, 204);
    const restored = (await channels().findOne({ _id: own() }))!;
    assert.deepEqual([restored['ackedSeq'], restored['lastSeq'], (restored['ackedAt'] as Date).getTime() > 0], [4, 4, true]);
    assert.deepEqual((await position()).body.data, { last: 4, acknowledged: 4 });
  });

  it('does not lower the number when it changed after it was read: only "it grows or is missing" applies', async () => {
    const repository = createStoreEventsRepository(ctx.databases);
    const place = own();
    // The number was 10 when read, with the last at 4; meanwhile an event and a higher confirmation moved it to 12.
    await channels().insertOne({ _id: place, groupId: groupId(), lastSeq: 12, ackedSeq: 12, ackedAt: new Date(0) });
    await repository.acknowledge(groupId(), place, 4, 10, 4, new Date());
    assert.deepEqual([(await channels().findOne({ _id: place }))!['ackedSeq'], (await channels().findOne({ _id: place }))!['lastSeq']], [12, 12]);
    await repository.acknowledge(groupId(), place, 13, 10, 4, new Date());
    assert.equal((await channels().findOne({ _id: place }))!['ackedSeq'], 13);
    // And when it is still the very number that was read, it is lowered, with the signal.
    await channels().updateOne({ _id: place }, { $set: { ackedSeq: 10, lastSeq: 10 } });
    await repository.acknowledge(groupId(), place, 4, 10, 4, new Date());
    assert.deepEqual([(await channels().findOne({ _id: place }))!['ackedSeq'], (await channels().findOne({ _id: place }))!['lastSeq']], [4, 4]);
    // A channel that was never there is created by the confirmation, with the group.
    await channels().deleteMany({});
    await repository.acknowledge(groupId(), place, 0, null, 0, new Date());
    assert.deepEqual([(await channels().findOne({ _id: place }))!['ackedSeq'], (await channels().findOne({ _id: place }))!['groupId']], [0, groupId()]);
  });

  it('refuses a body with unknown fields, an operator object, a wrong type, a negative or fractional number, no body, and a body above 1 kb', async () => {
    const bodies: unknown[] = [{}, { acknowledged: 1, other: 1 }, { acknowledged: { $gt: 0 } }, { acknowledged: '1' }, { acknowledged: -1 }, { acknowledged: 1.5 }, { acknowledged: null }, [], { $set: { acknowledged: 1 } }];
    for (const payload of bodies) {
      assert.equal((await acknowledge(payload)).status, 422, JSON.stringify(payload));
    }
    assert.equal((await send('PUT', `${PATH}/position`)).status, 422);
    assert.equal((await acknowledge('x')).status, 400, 'a JSON text that is not an object or a list is refused by the parser');
    const big = await fetch(`${world.office.app.baseUrl}/v1${PATH}/position`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ acknowledged: 0, pad: 'x'.repeat(2000) }) });
    assert.equal(big.status, 413);
    assert.equal(await channels().countDocuments(), 0);
  });
});

describe('the announcement', () => {
  it('raises the signal, never lowers it, and creates the channel with the group', async () => {
    const service = createStoreEventsService({ databases: ctx.databases, logger: memoryLogger().logger, now: Date.now });
    await service.announce(groupId(), own(), 5);
    await service.announce(groupId(), own(), 3);
    await service.announce(groupId(), own(), 7);
    assert.deepEqual(await channels().findOne({ _id: own() }), { _id: own(), groupId: groupId(), lastSeq: 7 });
    await channels().updateOne({ _id: own() }, { $set: { ackedSeq: 2 } });
    await service.announce(groupId(), own(), 8);
    assert.deepEqual(await channels().findOne({ _id: own() }), { _id: own(), groupId: groupId(), lastSeq: 8, ackedSeq: 2 });
  });
});

describe('who may call it', () => {
  const calls = (): Array<[string, string, unknown?]> => [['GET', `${PATH}?after=0`], ['GET', `${PATH}/position`], ['PUT', `${PATH}/position`, { acknowledged: 0 }]];

  it('is refused to a user (403), to a missing, forged or public key (401), to a revoked key, and answers STORE_DISABLED to a store that is not operational', async () => {
    const token = await world.as.tokenOf(world.group(0).sa);
    for (const [method, path, payload] of calls()) {
      const asUser = await world.office.call(method, path, token, payload);
      assert.deepEqual([asUser.status, ((await asUser.json()) as { error: { code: string } }).error.code], [403, 'FORBIDDEN'], `${method} ${path}`);
      assert.equal((await world.asStore(undefined, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_sk_${'x'.repeat(43)}`, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_pk_${'a'.repeat(43)}`, method, path, payload)).status, 401);
    }
    assert.equal(await channels().countDocuments(), 0);
    const old = store;
    store = await world.activate(own());
    const copies = ctx.databases.common().collection('places');
    try {
      for (const [method, path, payload] of calls()) {
        assert.equal((await world.asStore(old.key, method, path, payload)).status, 401, `revoked: ${method} ${path}`);
      }
      await copies.updateOne({ _id: own() }, { $set: { status: false } });
      for (const [method, path, payload] of calls()) {
        const blocked = await send(method, path, payload);
        assert.deepEqual([blocked.status, blocked.body.error.code], [403, 'STORE_DISABLED'], `${method} ${path}`);
      }
    } finally {
      await copies.updateOne({ _id: own() }, { $set: { status: true } });
    }
    assert.equal(await channels().countDocuments(), 0);
  });

  it('is closed to the public API', async () => {
    for (const path of [PATH, `${PATH}/position`]) {
      const reply = await fetch(`${world.office.app.baseUrl}/public/v1${path}`, { headers: { authorization: `Bearer ${store.key}` } });
      assert.ok([401, 404].includes(reply.status), `${path} answered ${reply.status}`);
    }
  });
});
