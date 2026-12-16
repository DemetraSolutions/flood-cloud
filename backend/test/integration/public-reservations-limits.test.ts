import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { buildPublicReservationDocument } from '../../src/modules/public-reservations/public-reservations.document.ts';
import { reservationVersionOf } from '../../src/modules/public-reservations/public-reservations.document.ts';
import { PUBLIC_RESERVATIONS_INDEX_RETRY_MS } from '../../src/modules/public-reservations/public-reservations.indexes.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import type { KeysWorld, MadeKey } from '../helpers/api-keys.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';

/** The limits and the failures of the table reservations of the public API (step OP4): the three budgets with their 429, and the 503 while an index cannot be built. */
let ctx: TestDatabases;
let world: KeysWorld;
let first: MadeKey;
let second: MadeKey;
let baseTime = 0;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const gid = () => world.group(0).groupId;
const groupDb = () => ctx.databases.group(gid(), 'cluster0');
const reservations = () => groupDb().collection('table_reservation');
const eventsCol = () => groupDb().collection('store_events');
const clock = () => world.office.clock;
const call = (k: MadeKey, method: string, path: string, payload?: unknown) => world.asKey(k.secret, path, method === 'POST' && path === '/table-reservations' ? { 'idempotency-key': randomUUID() } : {}, method, payload);
const post = (payload: unknown, k: MadeKey = first) => call(k, 'POST', '/table-reservations', payload);
const body = (extra: Document = {}): Document => ({ placeId: hex(own()), reference: 'R-1', dateFrom: '2027-01-13T12:00:00.000Z', seats: 2, contact: { name: 'A', telephone: '1' }, ...extra });

before(async () => {
  ctx = await openTestDatabases();
  world = await startKeysWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '3', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '2', RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY: '12', PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000' } });
  await world.activate(own());
  first = await world.makeKey(0, { name: 'First', permissions: ['tableReservations:read', 'tableReservations:write'] });
  second = await world.makeKey(0, { name: 'Second', permissions: ['tableReservations:read', 'tableReservations:write'] });
  baseTime = Date.parse('2027-01-12T08:00:00.000Z');
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  clock().advance(baseTime - clock().now());
  limiter.reset();
  limiter.calls.length = 0;
  await Promise.all([reservations().deleteMany({}), eventsCol().deleteMany({}), groupDb().collection('store_event_counters').deleteMany({}), reservations().dropIndexes().catch(() => undefined), eventsCol().dropIndexes().catch(() => undefined)]);
  await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': true, publicApi: { enabled: true } } });
  await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { timezone: 'Europe/Rome', 'roomsSettings.reservation': { status: true, timeBlocks: [{ start: '00:00', end: '23:30' }], step: 30 * 60_000 } } });
  const repository = createStoreEventsRepository(ctx.databases);
  await repository.acknowledge(gid(), own(), 0, null, 0, new Date(clock().now()));
  await repository.markSeen(gid(), own(), new Date(clock().now()));
});

describe('the budgets of the creation and the failures of the infrastructure', () => {
  it('answers 503 to a change and a cancellation while the index of the events cannot be built, leaves the reservation as it was, and recovers after the pause', async () => {
    const id = new ObjectId();
    const draft = { placeId: own(), apiKeyId: new ObjectId(first.id), reference: 'D-1', dateFrom: new Date('2027-01-13T12:00:00.000Z'), durationMs: 30 * 60_000, seats: 2, contact: { name: 'A', surname: null, telephone: '1', email: null }, notes: null, preferences: [] };
    const document = buildPublicReservationDocument(draft, id, `${first.id}|${hex(own())}|D-1`, 1, new Date(clock().now()));
    await reservations().insertOne(document);
    await eventsCol().insertMany([{ placeId: own(), seq: 7 }, { placeId: own(), seq: 7 }]);
    const cancelled = await call(first, 'POST', `/table-reservations/${hex(id)}/cancellation`, {});
    assert.equal(cancelled.status, 503, JSON.stringify(cancelled.body));
    const tag = `"${reservationVersionOf(id, 1)}"`;
    const changed = await world.asKey(first.secret, `/table-reservations/${hex(id)}`, { 'if-match': tag }, 'PATCH', { seats: 3 });
    assert.equal(changed.status, 503, JSON.stringify(changed.body));
    assert.deepEqual([(await reservations().findOne({ _id: id }))!['status'], (await reservations().findOne({ _id: id }))!['seats']], ['unconfirmed', 2]);
    await eventsCol().deleteMany({});
    clock().advance(PUBLIC_RESERVATIONS_INDEX_RETRY_MS + 1000);
    assert.equal((await call(first, 'POST', `/table-reservations/${hex(id)}/cancellation`, {})).status, 200);
  });

  it('answers 503 to a creation while the unique index of the reservations cannot be built, creates nothing, and recovers after the pause', async () => {
    const dupe = { floodCloud: { publicKey: 'dupe' } };
    await reservations().insertMany([{ ...dupe, placeId: own() }, { ...dupe, placeId: own() }]);
    const refused = await post(body());
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(await eventsCol().countDocuments({}), 0);
    await reservations().deleteMany({});
    assert.equal((await post(body())).status, 503, 'the failure is remembered for the pause');
    clock().advance(PUBLIC_RESERVATIONS_INDEX_RETRY_MS + 1000);
    await createStoreEventsRepository(ctx.databases).markSeen(gid(), own(), new Date(clock().now()));
    assert.equal((await post(body())).status, 201);
  });

  it('answers 429 with Retry-After over the budget of a place, whatever the key, and writes nothing for the refused one', async () => {
    assert.equal((await post(body({ reference: 'A-1' }))).status, 201);
    assert.equal((await post(body({ reference: 'A-2' }), second)).status, 201);
    assert.equal((await post(body({ reference: 'A-3' }))).status, 201);
    const refused = await post(body({ reference: 'A-4' }), second);
    assert.equal(refused.status, 429, JSON.stringify(refused.body));
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal(refused.body.error.code, 'RATE_LIMITED');
    assert.equal(await reservations().countDocuments({}), 3);
    assert.equal(await eventsCol().countDocuments({}), 3);
    limiter.reset();
    assert.equal((await post(body({ reference: 'B-1', seats: 0 }))).status, 422, 'a request that fails its checks does not burn the budget');
    assert.equal((await post(body({ reference: 'B-2' }))).status, 201);
  });

  it('never lets one key take the whole budget of a place, and a reservation that exists already costs nothing', async () => {
    assert.equal((await post(body({ reference: 'K-1' }))).status, 201);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const again = await post(body({ reference: 'K-1' }));
      assert.deepEqual([again.status, again.body.error.details], [409, [{ field: 'reference', issue: 'taken' }]]);
    }
    assert.equal((await post(body({ reference: 'K-2' }))).status, 201);
    assert.equal((await post(body({ reference: 'K-3' }))).status, 429);
    assert.equal((await post(body({ reference: 'K-3' }), second)).status, 201, 'the other key still finds its place');
  });

  it('does not share the counters with the orders: the same limits, other buckets', async () => {
    assert.equal((await post(body({ reference: 'C-1' }))).status, 201);
    const used = limiter.calls.map((entry) => [entry.bucket, entry.limit]);
    assert.deepEqual(used.filter(([bucket]) => String(bucket).startsWith('public-')), [['public-reservations-write:key', 12], ['public-reservations:key-place', 2], ['public-reservations:place', 3]]);
  });

  it('limits the three writes of a key together, before the body is read, and leaves the reads free', async () => {
    const reply = await post(body({ reference: 'W-1' }));
    const id = reply.body.data.id;
    const etag = reply.headers.get('etag')!;
    const patch = (payload: unknown, tag: string) => world.asKey(first.secret, `/table-reservations/${id}`, { 'if-match': tag }, 'PATCH', payload);
    assert.equal((await patch({ notes: 'a' }, etag)).status, 200);
    assert.equal((await patch({ notes: 'b' }, `"${'A'.repeat(43)}"`)).status, 412);
    for (let count = 4; count <= 12; count += 1) {
      assert.equal((await call(first, 'POST', `/table-reservations/${id}/cancellation`, {})).status, 200, String(count));
    }
    const limited = await post('this would be a 422 if it were read');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal(limited.body.error.code, 'RATE_LIMITED');
    assert.equal((await call(first, 'GET', `/table-reservations/${id}`)).status, 200);
    assert.equal((await call(first, 'GET', '/table-reservations')).status, 200);
    assert.equal((await call(second, 'GET', '/table-reservations')).status, 200);
    assert.equal((await post(body({ reference: 'W-2' }), second)).status, 201, "the budget is the key's own");
  });
});
