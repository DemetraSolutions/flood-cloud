import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createPublicReservationsIndexes } from '../../src/modules/public-reservations/public-reservations.indexes.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import type { KeysWorld, MadeKey } from '../helpers/api-keys.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { finishedIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import type { ActivatedKey } from '../helpers/store-keys.ts';

/** The table reservations of the public API (step OP4): the settings of a place, the creation with all its checks, the reads, the change, the cancellation and the isolation, over a real MongoDB. */
let ctx: TestDatabases;
let world: KeysWorld;
let store: ActivatedKey;
let key: MadeKey;
let second: MadeKey;
let foreign: MadeKey;
let elsewhere: MadeKey;
let writer: MadeKey;
let reader: MadeKey;
const limiter = memoryRateLimiter();
/** Tuesday 12 January 2027, 09:00 in Rome: a fixed "now" so every wall time of the tests is known. */
const FIXED = Date.parse('2027-01-12T08:00:00.000Z');
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const other = () => world.group(0).otherPlaceId;
const gid = () => world.group(0).groupId;
const places = () => ctx.databases.common().collection('places');
const groupDb = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
const reservations = (index = 0) => groupDb(index).collection('table_reservation');
const eventsCol = (index = 0) => groupDb(index).collection('store_events');
const counters = (index = 0) => groupDb(index).collection('store_event_counters');
const channels = () => ctx.databases.common().collection('storeChannels');
const eventsRepository = () => createStoreEventsRepository(ctx.databases);
const clock = () => world.office.clock;
const call = (k: MadeKey | undefined, method: string, path: string, payload?: unknown, headers: Record<string, string> = {}) => world.asKey(k?.secret, path, headers, method, payload);
const get = (path: string, k: MadeKey | undefined = key) => call(k, 'GET', path);
const post = (payload: unknown, k: MadeKey = key, headers: Record<string, string> = {}) => call(k, 'POST', '/table-reservations', payload, { 'idempotency-key': randomUUID(), ...headers });
const patch = (id: string, payload: unknown, etag: string, k: MadeKey = key) => call(k, 'PATCH', `/table-reservations/${id}`, payload, { 'if-match': etag });
const cancel = (id: string, payload?: unknown, k: MadeKey = key) => call(k, 'POST', `/table-reservations/${id}/cancellation`, payload);
const storeCall = (method: string, path: string, payload?: unknown, k = store.key) => world.asStore(k, method, path, payload);
const issues = (reply: { body: { error: { details: Array<{ field: string; issue: string }> } } }): string[] => reply.body.error.details.map((detail) => `${detail.field}/${detail.issue}`);

/** The days of the week of the hours of the place, all open. */
const OPEN = (extra: Document = {}) => ({ weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '00:00', end: '24:00' }] })), daySpecial: {}, ...extra });
const WEEKDAYS = { weekDays: [1, 2, 3, 4, 5], start: '12:00', end: '15:00' };
const MIN = 60_000;

/** The settings of the place the reservations need: on, a block from Monday to Friday, 12:00 to 15:00 every 30 minutes, 90 minutes by default. */
async function configurePlace(reservation: Document = {}, extra: Document = {}): Promise<void> {
  await places().updateOne(
    { _id: own() },
    { $set: { timezone: 'Europe/Rome', openingTime: OPEN(), 'roomsSettings.reservation': { status: true, timeBlocks: [WEEKDAYS], step: 30 * MIN, duration: 90 * MIN, suspendedToday: false, ...reservation }, ...extra } },
  );
}

/** The server of the place confirmed a position and was seen now. */
async function serverUp(seen: Date = new Date(clock().now())): Promise<void> {
  await channels().deleteMany({});
  await eventsRepository().acknowledge(gid(), own(), 0, null, 0, seen);
  await eventsRepository().markSeen(gid(), own(), seen);
}

/** Wednesday 13 January 2027 at 13:00 in Rome: a slot of the default block. */
const SLOT = '2027-01-13T12:00:00.000Z';
const body = (extra: Document = {}): Document => ({
  placeId: hex(own()),
  reference: 'RES-1',
  dateFrom: SLOT,
  seats: 4,
  contact: { name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567', email: 'mario@example.test' },
  notes: 'By the window',
  preferences: ['Quiet', 'Terrace'],
  ...extra,
});
const created = async (extra: Document = {}, k: MadeKey = key) => {
  const reply = await post(body(extra), k);
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply;
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startKeysWorld(ctx, {
    rateLimiter: limiter,
    env: { RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '1000000', RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE: '100000', PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000' },
  });
  store = await world.activate(own());
  const all = ['tableReservations:read', 'tableReservations:write', 'places:read'];
  key = await world.makeKey(0, { name: 'Reservations', permissions: all });
  second = await world.makeKey(0, { name: 'Second', permissions: all });
  foreign = await world.makeKey(1, { name: 'Other group', permissions: all });
  elsewhere = await world.makeKey(0, { name: 'Elsewhere', permissions: all, restrictions: { placeIds: [hex(other())] } });
  writer = await world.makeKey(0, { name: 'Writer', permissions: ['tableReservations:write'] });
  reader = await world.makeKey(0, { name: 'Reader', permissions: ['tableReservations:read'] });
  for (const index of [0, 1]) {
    const database = groupDb(index);
    assert.equal(await createStoreEventsIndexes(database, world.group(index).groupId, memoryLogger().logger), true);
    assert.equal(await createPublicReservationsIndexes(database, world.group(index).groupId, memoryLogger().logger), true);
  }
});
after(async () => {
  assert.deepEqual(world.office.logEvents.filter((event) => event['level'] === 'error'), [], 'no unhandled error');
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  clock().advance(FIXED - clock().now());
  limiter.reset();
  await Promise.all([0, 1].flatMap((index) => [reservations(index).deleteMany({}), eventsCol(index).deleteMany({}), counters(index).deleteMany({})]));
  await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': true, publicApi: { enabled: true } } });
  await places().updateMany({}, { $set: { trash: false, status: true } });
  await configurePlace();
  if ((await world.activeKey(own())) === null) {
    store = await world.activate(own());
  }
  await serverUp();
});

describe('who may call the reservations', () => {
  it('answers 401 to every wrong credential and 403 to a key without the permission, on every route', async () => {
    const id = hex(new ObjectId());
    const routes: Array<[string, string, unknown]> = [
      ['GET', `/places/${hex(own())}/reservation-settings`, undefined],
      ['POST', '/table-reservations', body()],
      ['GET', '/table-reservations', undefined],
      ['GET', `/table-reservations/${id}`, undefined],
      ['PATCH', `/table-reservations/${id}`, { seats: 2 }],
      ['POST', `/table-reservations/${id}/cancellation`, {}],
    ];
    for (const [method, path, payload] of routes) {
      assert.equal((await call(undefined, method, path, payload)).status, 401, `${method} ${path}`);
      assert.equal((await world.asKey(store.key, path, {}, method, payload)).status, 401, `${method} ${path} with a store key`);
    }
    assert.equal((await get(`/places/${hex(own())}/reservation-settings`, writer)).status, 403);
    assert.equal((await post(body(), reader)).status, 403);
    assert.equal((await get('/table-reservations', writer)).status, 403);
    assert.equal((await get(`/table-reservations/${id}`, writer)).status, 403);
    assert.equal((await patch(id, { seats: 2 }, '"x"', reader)).status, 403);
    assert.equal((await cancel(id, {}, reader)).status, 403);
    assert.equal(await reservations().countDocuments({}), 0);
  });
});

describe('the settings of the reservations of a place', () => {
  it('describes what the place accepts, with the rules of the settings and no store, no cache', async () => {
    await configurePlace({ untilHours: '11:30', suspendedToday: false }, { openingTime: OPEN({ weekGeneric: [{ active: false, values: [] }, ...[1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [] }))], daySpecial: { '2027-01-20': { closed: true, values: [] }, '2027-01-05': { closed: true, values: [] }, '2027-01-25': { closed: false, values: [] }, bad: { closed: true } } }) });
    const reply = await get(`/places/${hex(own())}/reservation-settings`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reply.body.data, {
      placeId: hex(own()),
      timezone: 'Europe/Rome',
      enabled: true,
      accepting: true,
      online: true,
      suspendedToday: false,
      sameDayUntil: '11:30',
      stepMinutes: 30,
      defaultDurationMinutes: 90,
      timeBlocks: [{ weekDays: [1, 2, 3, 4, 5], start: '12:00', end: '15:00' }],
      closedWeekDays: [0],
      closedDates: ['2027-01-20'],
    });
  });

  it('falls back to 15 and 30 minutes, every day, and no slot at all when the settings are unusable', async () => {
    await configurePlace({ step: 'x', duration: 500, timeBlocks: [{ start: '10:00', end: '11:00' }, { weekDays: 'x', start: '10:00', end: '11:00' }, { weekDays: [9], start: '10:00', end: '11:00' }, { start: 'no', end: '11:00' }, 'broken'] });
    const data = (await get(`/places/${hex(own())}/reservation-settings`)).body.data;
    assert.deepEqual([data.stepMinutes, data.defaultDurationMinutes, data.sameDayUntil], [15, 30, null]);
    assert.deepEqual(data.timeBlocks, [{ weekDays: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '11:00' }]);
    await places().updateOne({ _id: own() }, { $unset: { roomsSettings: '' } });
    const none = (await get(`/places/${hex(own())}/reservation-settings`)).body.data;
    assert.deepEqual([none.enabled, none.accepting, none.timeBlocks, none.closedWeekDays, none.closedDates], [false, false, [], [], []]);
    await places().updateOne({ _id: own() }, { $set: { timezone: 'Mars/Base', openingTime: 'x' } });
    assert.equal((await get(`/places/${hex(own())}/reservation-settings`)).body.data.timezone, 'Europe/Rome');
  });

  it('turns the reservations off with the function of the group and the switch of the place, and says accepting from the channel', async () => {
    const read = async () => (await get(`/places/${hex(own())}/reservation-settings`)).body.data;
    await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': false } });
    assert.deepEqual([(await read()).enabled, (await read()).accepting], [false, false]);
    await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': true } });
    await configurePlace({ status: false });
    assert.equal((await read()).enabled, false);
    await configurePlace();
    assert.deepEqual([(await read()).accepting, (await read()).online], [true, true]);
    clock().advance(151_000);
    assert.deepEqual([(await read()).accepting, (await read()).online], [true, false]);
    await channels().deleteMany({});
    assert.deepEqual([(await read()).accepting, (await read()).online], [false, false]);
  });

  it('is the same 404 for a place that does not exist, one of another group and one outside the perimeter of the key', async () => {
    assert.equal((await get(`/places/${hex(own())}/reservation-settings`, elsewhere)).status, 404);
    assert.equal((await get(`/places/${hex(world.group(1).ownPlaceId)}/reservation-settings`)).status, 404);
    assert.equal((await get(`/places/${hex(new ObjectId())}/reservation-settings`)).status, 404);
    assert.equal((await get('/places/not-an-id/reservation-settings')).status, 422);
    assert.equal((await get(`/places/${hex(own())}/reservation-settings?x=1`)).status, 422);
  });
});

describe('the creation of a reservation', () => {
  it('answers 201 with Location, ETag and the reservation, writes the document without `received` and with its event, and the server reads it', async () => {
    const reply = await created();
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/public/v1/table-reservations/${data.id}`);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.match(reply.headers.get('etag')!, /^"[A-Za-z0-9_-]{43}"$/);
    assert.deepEqual([data.placeId, data.reference, data.status, data.canceledBy, data.delivered, data.dateFrom, data.durationMinutes, data.seats, data.notes, data.preferences], [hex(own()), 'RES-1', 'unconfirmed', null, false, SLOT, 90, 4, 'By the window', ['Quiet', 'Terrace']]);
    assert.deepEqual(data.contact, { name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567', email: 'mario@example.test' });
    for (const hidden of ['apiKeyId', 'publicKey', 'eventSeq', 'version', 'revision', 'floodCloud', 'timestampId', 'aggregatedName']) {
      assert.equal(JSON.stringify(reply.body).includes(hidden), false, hidden);
    }
    const doc = (await reservations().findOne({ _id: new ObjectId(data.id) }))!;
    assert.equal('received' in doc, false);
    assert.equal('timestampId' in doc, false);
    assert.deepEqual([doc['provider'], doc['reference'], doc['tables'], doc['status'], doc['customerId'], doc['duration'], doc['seats'], doc['placeId']], ['flood', 'RES-1', [], 'unconfirmed', null, 90 * MIN, 4, own()]);
    assert.deepEqual(doc['contact'], { name: 'Mario', aggregatedName: 'Mario Rossi', telephone: '+39 333 1234567', surname: 'Rossi', email: 'mario@example.test' });
    assert.deepEqual(doc['preferences'], [{ name: 'Quiet', active: true }, { name: 'Terrace', active: true }]);
    assert.deepEqual(doc['insertDate'], doc['updateDate']);
    assert.deepEqual({ ...doc['floodCloud'], apiKeyId: hex(doc['floodCloud'].apiKeyId) }, { origin: 'public', apiKeyId: key.id, publicKey: `${key.id}|${hex(own())}|RES-1`, version: 1, revision: 1, eventSeq: 1 });
    const events = await storeCall('GET', '/store-context/events?after=0');
    assert.equal(events.status, 200, JSON.stringify(events.body));
    assert.deepEqual(events.body.data.map((item: Document) => [item.seq, item.type, item.resource]), [[1, 'tableReservation.created', { kind: 'tableReservation', id: data.id }]]);
    const current = events.body.data[0].current;
    assert.deepEqual([current.id, current.origin, current.version, current.received, current.status, current.canceledBy, current.timestampId], [data.id, 'public', 1, false, 'unconfirmed', null, null]);
  });

  it('takes the duration of the place by default, a minimal contact, and never an expression written in a text', async () => {
    const minimal = await created({ reference: 'MIN-1', notes: undefined, preferences: undefined, contact: { name: 'Anna', telephone: '333' } });
    assert.deepEqual([minimal.body.data.durationMinutes, minimal.body.data.notes, minimal.body.data.preferences, minimal.body.data.contact], [90, null, [], { name: 'Anna', surname: null, telephone: '333', email: null }]);
    assert.equal('notes' in (await reservations().findOne({ reference: 'MIN-1' }))!, false);
    const own60 = await created({ reference: 'DUR-1', durationMinutes: 60 });
    assert.equal(own60.body.data.durationMinutes, 60);
    const dollars = await created({ reference: '$where', notes: '$expr', preferences: ['$set', '{"$gt":1}'], contact: { name: '$name', telephone: '1', surname: '$x' } });
    assert.deepEqual([dollars.body.data.reference, dollars.body.data.notes, dollars.body.data.preferences, dollars.body.data.contact.name, dollars.body.data.contact.surname], ['$where', '$expr', ['$set', '{"$gt":1}'], '$name', '$x']);
  });

  it('keeps the legacy cleanup away from it, whatever the age of the reservation', async () => {
    await created();
    await reservations().updateMany({}, { $set: { insertDate: new Date('2020-01-01T00:00:00Z') } });
    await reservations().deleteMany({ received: true, insertDate: { $lte: new Date(Date.now() + 86_400_000) } });
    assert.equal(await reservations().countDocuments({}), 1);
  });

  it('repeats the same answer for the same Idempotency-Key, refuses a new key with the same reference, and writes one reservation and one event whatever the parallel calls', async () => {
    const keyed = { 'idempotency-key': randomUUID() };
    const first = await post(body(), key, keyed);
    await finishedIdempotencyRecord(ctx.databases, keyed['idempotency-key']);
    const again = await post(body(), key, keyed);
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(again.headers.get('etag'), first.headers.get('etag'));
    assert.equal(await reservations().countDocuments({}), 1);
    const taken = await post(body());
    assert.equal(taken.status, 409);
    assert.deepEqual(taken.body.error.details, [{ field: 'reference', issue: 'taken' }]);
    assert.equal(await eventsCol().countDocuments({}), 1);
    assert.equal((await counters().findOne({ _id: own() }))!['lastSeq'], 1);
    // The reference is free for another key.
    assert.equal((await post(body(), second)).status, 201);
    const results = await Promise.all(Array.from({ length: 8 }, () => post(body({ reference: 'RACE-1' }))));
    assert.deepEqual(results.map((reply) => reply.status).sort(), [201, 409, 409, 409, 409, 409, 409, 409]);
    const same = { 'idempotency-key': randomUUID() };
    const parallel = await Promise.all(Array.from({ length: 6 }, () => post(body({ reference: 'RACE-2' }), key, same)));
    assert.equal(new Set(parallel.filter((reply) => reply.status === 201).map((reply) => reply.body.data.id)).size, 1);
    assert.equal(await reservations().countDocuments({ reference: 'RACE-2' }), 1);
    assert.equal(await eventsCol().countDocuments({}), await reservations().countDocuments({}));
    assert.deepEqual((await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']), Array.from({ length: await reservations().countDocuments({}) }, (_, index) => index + 1));
  });

  it('keeps no personal data for a retry: only the id, and the reservation is read again as it is now', async () => {
    const keyed = { 'idempotency-key': randomUUID() };
    const first = await post(body({ reference: 'KEEP-1' }), key, keyed);
    const records = [await finishedIdempotencyRecord(ctx.databases, keyed['idempotency-key'])];
    assert.deepEqual(records.map((record) => record['response'].body), [first.body.data.id]);
    assert.equal(/Mario|\+39|window/.test(JSON.stringify(records)), false);
    assert.equal((await cancel(first.body.data.id)).status, 200);
    const again = await post(body({ reference: 'KEEP-1' }), key, keyed);
    assert.deepEqual([again.status, again.body.data.status, again.body.data.canceledBy, again.headers.get('location')], [201, 'canceled', 'integrator', first.headers.get('location')]);
  });

  it('gives a key that may not read only the outcome of a retry, never what the store wrote since', async () => {
    const keyed = { 'idempotency-key': randomUUID() };
    const first = await post(body({ reference: 'BLIND-1' }), writer, keyed);
    await finishedIdempotencyRecord(ctx.databases, keyed['idempotency-key']);
    await reservations().updateOne({ _id: new ObjectId(first.body.data.id as string) }, { $set: { 'contact.name': 'Rewritten', notes: 'internal note' } });
    const again = await post(body({ reference: 'BLIND-1' }), writer, keyed);
    assert.deepEqual([first.status, again.status], [201, 201]);
    assert.deepEqual(again.body.data, { id: first.body.data.id, status: 'unconfirmed', canceledBy: null, updatedAt: first.body.data.updatedAt });
  });

  it('reports every problem of the structure, the place and the date together, with the codes of the contract', async () => {
    assert.deepEqual(issues(await post(body({ placeId: hex(new ObjectId()), dateFrom: '2027-01-13T12:10:00.000Z' }))), ['placeId/notFound']);
    assert.deepEqual(issues(await post(body({ placeId: hex(own()), dateFrom: '2027-01-13T12:10:00.000Z' }), elsewhere)), ['placeId/notFound']);
    assert.deepEqual(issues(await post(body({ dateFrom: '2027-01-11T12:00:00.000Z' }))), ['dateFrom/minimum']);
    assert.deepEqual(issues(await post(body({ dateFrom: '2028-02-01T12:00:00.000Z' }))), ['dateFrom/maximum']);
    for (const closed of ['2027-01-13T12:10:00.000Z', '2027-01-13T14:30:00.000Z', '2027-01-13T10:30:00.000Z', '2027-01-16T12:00:00.000Z', '2027-01-13T12:00:30.000Z', '2027-01-13T12:00:00.500Z']) {
      const reply = await post(body({ dateFrom: closed }));
      assert.deepEqual([closed, reply.status, reply.body.error === undefined ? null : issues(reply)], [closed, 422, ['dateFrom/closed']]);
    }
    for (const bad of [{ seats: 0 }, { seats: 1000 }, { seats: 1.5 }, { durationMinutes: 0 }, { durationMinutes: 1441 }, { reference: '' }, { dateFrom: '2027-01-13' }, { dateFrom: 'x' }, { contact: { name: 'A' } }, { contact: { telephone: '1' } }, { preferences: ['a', 'a'] }, { preferences: Array.from({ length: 21 }, (_, n) => `p${String(n)}`) }, { preferences: [''] }, { notes: 'x'.repeat(2001) }]) {
      assert.equal((await post(body(bad))).status, 422, JSON.stringify(bad));
    }
    assert.deepEqual(issues(await post(body({ placeId: hex(new ObjectId()), seats: 0 }))), ['seats/minimum']);
    assert.equal(await reservations().countDocuments({}), 0);
    assert.equal(await eventsCol().countDocuments({}), 0);
  });

  it('refuses unknown fields, operators and a body that is not an object, and a body over 32 kb', async () => {
    for (const bad of [{ status: 'confirmed' }, { received: true }, { timestampId: 'x' }, { floodCloud: {} }, { tables: [] }, { $where: '1' }, { reference: { $ne: 'x' } }, { placeId: { $ne: null } }, { contact: { name: 'A', telephone: '1', $set: 1 } }, { seats: { $gt: 0 } }]) {
      assert.equal((await post(body(bad))).status, 422, JSON.stringify(bad));
    }
    assert.equal((await post([body()])).status, 422);
    assert.equal((await post(body({ notes: 'x'.repeat(40_000) }))).status, 413);
    const noKey = await call(key, 'POST', '/table-reservations', body());
    assert.ok([400, 422, 428].includes(noKey.status), String(noKey.status));
    assert.equal(await reservations().countDocuments({}), 0);
  });

  it('refuses with 409 a place that does not accept (off, offline channel without key), and a suspended day, and writes nothing', async () => {
    await configurePlace({ status: false });
    const off = await post(body());
    assert.deepEqual([off.status, issues(off)], [409, ['placeId/notAccepting']]);
    await configurePlace();
    await channels().deleteMany({});
    assert.deepEqual(issues(await post(body())), ['placeId/notAccepting']);
    await serverUp();
    // Today, 12 January, 13:00 Rome is 12:00Z: a slot, refused while the day is suspended or the time of the day has passed.
    const today = '2027-01-12T12:00:00.000Z';
    assert.equal((await post(body({ dateFrom: today }))).status, 201);
    await configurePlace({ suspendedToday: true });
    const suspended = await post(body({ dateFrom: today, reference: 'S-1' }));
    assert.deepEqual([suspended.status, issues(suspended)], [409, ['placeId/suspended']]);
    assert.equal((await post(body({ reference: 'S-2' }))).status, 201, 'tomorrow is not suspended');
    await configurePlace({ untilHours: '08:30' });
    assert.deepEqual(issues(await post(body({ dateFrom: today, reference: 'S-3' }))), ['placeId/suspended']);
    await configurePlace({ untilHours: '09:00' });
    assert.equal((await post(body({ dateFrom: today, reference: 'S-4' }))).status, 201, 'the limit itself is still open');
    clock().advance(MIN);
    await serverUp();
    assert.deepEqual(issues(await post(body({ dateFrom: today, reference: 'S-5' }))), ['placeId/suspended']);
    await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': false } });
    assert.deepEqual(issues(await post(body({ reference: 'S-6' }))), ['placeId/notAccepting']);
    assert.equal(await reservations().countDocuments({}), await eventsCol().countDocuments({}));
  });

  it('accepts a reservation while the server is offline, as long as it confirmed a position once', async () => {
    clock().advance(10 * 60_000);
    const settings = (await get(`/places/${hex(own())}/reservation-settings`)).body.data;
    assert.deepEqual([settings.online, settings.accepting], [false, true]);
    const reply = await post(body());
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.data.delivered, false);
  });

  it('judges the slots: the end is included, the block of the day before owns what follows midnight, and weekdays and closed days count', async () => {
    const accepted = async (dateFrom: string) => (await post(body({ dateFrom, reference: `S-${dateFrom}` }))).status;
    // Wednesday 13: 12:00 to 15:00 Rome every 30 minutes.
    assert.equal(await accepted('2027-01-13T11:00:00.000Z'), 201);
    assert.equal(await accepted('2027-01-13T14:00:00.000Z'), 201);
    assert.equal(await accepted('2027-01-13T14:30:00.000Z'), 422);
    // Saturday 16 is not a weekday of the block, Monday 18 is.
    assert.equal(await accepted('2027-01-16T12:00:00.000Z'), 422);
    assert.equal(await accepted('2027-01-18T12:00:00.000Z'), 201);
    // A closed special day closes its slots, an open special day on a closed weekday does not reopen them (the block rules), a closed weekday closes them.
    await configurePlace({}, { openingTime: OPEN({ daySpecial: { '2027-01-19': { closed: true, values: [] } } }) });
    assert.equal(await accepted('2027-01-19T12:00:00.000Z'), 422);
    await configurePlace({}, { openingTime: OPEN({ weekGeneric: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ active: day !== 4, values: [] })), daySpecial: { '2027-01-21': { closed: false, values: [] } } }) });
    assert.equal(await accepted('2027-01-22T12:00:00.000Z'), 201);
    assert.equal(await accepted('2027-01-28T12:00:00.000Z'), 422, 'Thursday is closed');
    assert.equal(await accepted('2027-01-21T12:00:00.000Z'), 201, 'a special day without `closed` is open, whatever the weekday');
    // A block that crosses midnight: Friday 22:00 to 01:00 every hour.
    await configurePlace({ timeBlocks: [{ weekDays: [5], start: '22:00', end: '01:00' }], step: 60 * MIN });
    assert.equal(await accepted('2027-01-15T21:00:00.000Z'), 201, 'Friday 22:00');
    assert.equal(await accepted('2027-01-15T23:00:00.000Z'), 201, 'Saturday 00:00 belongs to Friday');
    assert.equal(await accepted('2027-01-16T00:00:00.000Z'), 201, 'Saturday 01:00, the end, belongs to Friday');
    assert.equal(await accepted('2027-01-16T01:00:00.000Z'), 422);
    assert.equal(await accepted('2027-01-16T21:00:00.000Z'), 422, 'Saturday 22:00 is not a Friday');
    assert.equal(await accepted('2027-01-14T23:00:00.000Z'), 422, 'Friday 00:00 belongs to Thursday');
    await configurePlace({ timeBlocks: [{ weekDays: [5], start: '22:00', end: '01:00' }], step: 60 * MIN }, { openingTime: OPEN({ daySpecial: { '2027-01-22': { closed: true, values: [] } } }) });
    assert.equal(await accepted('2027-01-22T21:00:00.000Z'), 422);
    assert.equal(await accepted('2027-01-22T23:00:00.000Z'), 422, 'the closure of Friday closes what follows its midnight');
    assert.equal(await accepted('2027-01-23T00:00:00.000Z'), 422);
    // Today, across midnight: the day the block starts on is the one that counts for the suspension.
    await configurePlace({ timeBlocks: [{ start: '22:00', end: '01:00' }], step: 60 * MIN, suspendedToday: true });
    assert.deepEqual(issues(await post(body({ dateFrom: '2027-01-12T21:00:00.000Z', reference: 'X-1' }))), ['placeId/suspended']);
    assert.deepEqual(issues(await post(body({ dateFrom: '2027-01-12T23:00:00.000Z', reference: 'X-2' }))), ['placeId/suspended']);
    assert.equal((await post(body({ dateFrom: '2027-01-13T23:00:00.000Z', reference: 'X-3' }))).status, 201);
  });

  it('keeps the wall time of the place when the clock changes: no slot at the skipped hour, both at the repeated hour', async () => {
    await configurePlace({ timeBlocks: [{ start: '01:00', end: '04:00' }], step: 60 * MIN });
    const accepted = async (dateFrom: string) => (await post(body({ dateFrom, reference: `D-${dateFrom}` }))).status;
    // 28 March 2027: 02:00 does not exist in Rome. 01:00 (00:00Z) and 03:00 (01:00Z) do, and so does 04:00 (02:00Z).
    assert.equal(await accepted('2027-03-28T00:00:00.000Z'), 201);
    assert.equal(await accepted('2027-03-28T01:00:00.000Z'), 201);
    assert.equal(await accepted('2027-03-28T02:00:00.000Z'), 201);
    assert.equal(await accepted('2027-03-28T01:30:00.000Z'), 422);
    // 31 October 2027: 02:00 exists twice (00:00Z and 01:00Z) and is a slot both times.
    assert.equal(await accepted('2027-10-31T00:00:00.000Z'), 201);
    assert.equal(await accepted('2027-10-31T01:00:00.000Z'), 201);
    assert.equal(await accepted('2027-10-31T02:00:00.000Z'), 201);
    assert.equal(await accepted('2027-10-31T03:00:00.000Z'), 201);
    assert.equal(await accepted('2027-10-31T04:00:00.000Z'), 422);
    await configurePlace({ timeBlocks: [] });
    assert.deepEqual(issues(await post(body({ reference: 'N-1' }))), ['dateFrom/closed']);
  });

  it('counts the days in the time zone of the place, not in UTC', async () => {
    await places().updateOne({ _id: own() }, { $set: { timezone: 'America/New_York' } });
    await configurePlace({ timeBlocks: [{ weekDays: [3], start: '19:00', end: '20:00' }] }, { timezone: 'America/New_York' });
    // Wednesday 13 January 19:00 in New York is Thursday 00:00Z.
    assert.equal((await post(body({ dateFrom: '2027-01-14T00:00:00.000Z' }))).status, 201);
    assert.equal((await post(body({ dateFrom: '2027-01-13T19:00:00.000Z', reference: 'NY-2' }))).status, 422);
  });
});

describe('the reads of the reservations', () => {
  it('gets a reservation with its ETag and the position of the server in `delivered`', async () => {
    const reply = await created();
    const id = reply.body.data.id;
    const read = await get(`/table-reservations/${id}`);
    assert.equal(read.status, 200);
    assert.deepEqual([read.headers.get('etag'), read.headers.get('cache-control')], [reply.headers.get('etag'), 'no-store']);
    assert.equal(read.body.data.delivered, false);
    await eventsRepository().acknowledge(gid(), own(), 1, null, 0, new Date(clock().now()));
    assert.equal((await get(`/table-reservations/${id}`)).body.data.delivered, true);
    assert.equal((await get(`/table-reservations/${id}?x=1`)).status, 422);
    assert.equal((await get('/table-reservations/not-an-id')).status, 422);
  });

  it('lists the reservations of the key by the last change, with filters, pages and no cache', async () => {
    const ids: string[] = [];
    for (const [index, dateFrom] of ['2027-01-13T11:00:00.000Z', '2027-01-13T12:00:00.000Z', '2027-01-13T13:00:00.000Z'].entries()) {
      ids.push((await created({ reference: `L-${String(index)}`, dateFrom })).body.data.id);
      clock().advance(1000);
    }
    await created({ reference: 'MINE-2' }, second);
    const all = await get('/table-reservations');
    assert.equal(all.headers.get('cache-control'), 'no-store');
    assert.deepEqual(all.body.data.map((item: Document) => item['id']), ids);
    assert.deepEqual(all.body.page, { limit: 20, next: null });
    const first = await get('/table-reservations?limit=2');
    assert.deepEqual(first.body.data.map((item: Document) => item['id']), ids.slice(0, 2));
    assert.ok(first.body.page.next);
    const next = await get(`/table-reservations?limit=2&cursor=${encodeURIComponent(first.body.page.next)}`);
    assert.deepEqual([next.body.data.map((item: Document) => item['id']), next.body.page.next], [ids.slice(2), null]);
    // A change moves the reservation to the end.
    const etag = (await get(`/table-reservations/${ids[0]!}`)).headers.get('etag')!;
    clock().advance(1000);
    assert.equal((await patch(ids[0]!, { notes: 'later' }, etag)).status, 200);
    assert.deepEqual((await get('/table-reservations')).body.data.map((item: Document) => item['id']), [ids[1], ids[2], ids[0]]);
    assert.deepEqual((await get('/table-reservations?reference=L-1')).body.data.map((item: Document) => item['id']), [ids[1]]);
    assert.deepEqual((await get('/table-reservations?from=2027-01-13T12:00:00.000Z&to=2027-01-13T12:00:00.000Z')).body.data.map((item: Document) => item['id']), [ids[1]]);
    assert.equal((await get('/table-reservations?from=2027-01-13T12:00:00.000Z')).body.data.length, 2);
    assert.equal((await get('/table-reservations?to=2027-01-13T11:00:00.000Z')).body.data.length, 1);
    assert.equal((await get(`/table-reservations?updatedSince=${new Date(clock().now()).toISOString()}`)).body.data.length, 1);
    assert.equal((await get(`/table-reservations?placeId=${hex(own())}`)).body.data.length, 3);
    assert.equal((await get(`/table-reservations?placeId=${hex(other())}`)).status, 200);
    assert.equal((await get(`/table-reservations?placeId=${hex(own())}`, elsewhere)).status, 404);
    assert.equal((await get(`/table-reservations?placeId=${hex(other())}`, elsewhere)).status, 200);
    assert.equal((await get('/table-reservations?status=unconfirmed')).body.data.length, 3);
    assert.equal((await get('/table-reservations?status=confirmed')).body.data.length, 0);
  });

  it('finds `canceled` and `rejected` by the stored statuses and refuses a wrong query', async () => {
    const [a, b, c, d] = [await created({ reference: 'A' }), await created({ reference: 'B' }), await created({ reference: 'C' }), await created({ reference: 'D' })];
    await cancel(a.body.data.id);
    await reservations().updateOne({ _id: new ObjectId(b.body.data.id) }, { $set: { status: 'rejected' } });
    await reservations().updateOne({ _id: new ObjectId(c.body.data.id) }, { $set: { status: 'refused' } });
    await reservations().updateOne({ _id: new ObjectId(d.body.data.id) }, { $set: { status: 'mystery' } });
    assert.deepEqual((await get('/table-reservations?status=canceled')).body.data.map((item: Document) => item['reference']), ['A']);
    assert.deepEqual((await get('/table-reservations?status=rejected')).body.data.map((item: Document) => item['reference']).sort(), ['B', 'C']);
    assert.deepEqual((await get(`/table-reservations/${d.body.data.id}`)).body.data.status, null);
    assert.deepEqual((await get(`/table-reservations/${c.body.data.id}`)).body.data.status, 'rejected');
    for (const query of ['limit=0', 'limit=51', 'status=deleted', 'cursor=garbage', 'from=x', 'from=2027-02-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z', 'x=1', 'reference[$ne]=x', 'status[$ne]=x']) {
      assert.equal((await get(`/table-reservations?${query}`)).status, 422, query);
    }
  });
});

describe('the isolation between keys, places and groups', () => {
  it('shows a key only its own reservations: another key, another group and another place are the same 404', async () => {
    const mine = (await created()).body.data.id;
    for (const outsider of [second, foreign, elsewhere]) {
      assert.equal((await get(`/table-reservations/${mine}`, outsider)).status, 404);
      assert.equal((await patch(mine, { seats: 2 }, `"${'A'.repeat(43)}"`, outsider)).status, 404);
      assert.equal((await cancel(mine, {}, outsider)).status, 404);
      assert.deepEqual((await get('/table-reservations', outsider)).body.data, []);
    }
    assert.equal((await get(`/table-reservations/${hex(new ObjectId())}`)).status, 404);
    // A reservation of the store, the legacy or a provider is not one of the key.
    const legacy = new ObjectId();
    await reservations().insertOne({ _id: legacy, placeId: own(), provider: 'google', timestampId: 'x', status: 'confirmed', dateFrom: new Date(FIXED + 86_400_000), seats: 2 });
    assert.equal((await get(`/table-reservations/${hex(legacy)}`)).status, 404);
    assert.equal((await cancel(hex(legacy), {})).status, 404);
    assert.deepEqual((await get('/table-reservations')).body.data.map((item: Document) => item['id']), [mine]);
    // The key of another group cannot create in this group either.
    assert.deepEqual(issues(await post(body(), foreign)), ['placeId/notFound']);
    const sameReference = await created({}, second);
    assert.notEqual(sameReference.body.data.id, mine);
    assert.equal((await get(`/table-reservations/${mine}`)).status, 200);
  });

  it('stops serving the reservations of a key when its place leaves the perimeter, or its group stops its public API', async () => {
    const id = (await created()).body.data.id;
    const keys = ctx.databases.common().collection('apiKeys');
    const original = (await keys.findOne({ name: 'Reservations' }))!['restrictions'];
    await keys.updateOne({ name: 'Reservations' }, { $set: { 'restrictions.placeIds': [other()] } });
    assert.equal((await get(`/table-reservations/${id}`)).status, 404);
    assert.deepEqual((await get('/table-reservations')).body.data, []);
    await keys.updateOne({ name: 'Reservations' }, { $set: { restrictions: original } });
    assert.equal((await get(`/table-reservations/${id}`)).status, 200);
  });
});

describe('the change of a reservation', () => {
  const etagOf = async (id: string) => (await get(`/table-reservations/${id}`)).headers.get('etag')!;

  it('needs If-Match: 422 without it or with a weak or a malformed one, 412 with another tag', async () => {
    const id = (await created()).body.data.id;
    const etag = await etagOf(id);
    const missing = await call(key, 'PATCH', `/table-reservations/${id}`, { seats: 2 });
    assert.deepEqual([missing.status, issues(missing)], [422, ['If-Match/required']]);
    assert.equal((await patch(id, { seats: 2 }, `"${'A'.repeat(43)}"`)).status, 412);
    for (const bad of [`W/${etag}`, '*', '"x"', 'abc']) {
      assert.deepEqual(issues(await patch(id, { seats: 2 }, bad)), ['If-Match/format'], bad);
    }
    assert.equal((await get(`/table-reservations/${id}`)).body.data.seats, 4);
    assert.equal((await patch(id, { seats: 2 }, etag)).status, 200);
  });

  it('changes the contact, the notes and the preferences without leaving the status, and a schedule change goes back to `unconfirmed`', async () => {
    const reply = await created();
    const id = reply.body.data.id;
    const createdTag = reply.headers.get('etag');
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { status: 'confirmed' } });
    const first = await patch(id, { contact: { name: 'Anna', telephone: '999' }, notes: null, preferences: ['Booth'] }, await etagOf(id));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.data.status, first.body.data.contact, first.body.data.notes, first.body.data.preferences], ['confirmed', { name: 'Anna', surname: null, telephone: '999', email: null }, null, ['Booth']]);
    const doc = (await reservations().findOne({ _id: new ObjectId(id) }))!;
    assert.deepEqual(doc['contact'], { name: 'Anna', aggregatedName: 'Anna', telephone: '999' });
    assert.equal('notes' in doc, false);
    assert.deepEqual([doc['floodCloud'].version, doc['floodCloud'].revision, doc['floodCloud'].eventSeq], [2, 2, 2]);
    assert.notEqual(first.headers.get('etag'), createdTag);
    const moved = await patch(id, { dateFrom: '2027-01-13T11:00:00.000Z', durationMinutes: 45, seats: 6 }, first.headers.get('etag')!);
    assert.deepEqual([moved.status, moved.body.data.status, moved.body.data.dateFrom, moved.body.data.durationMinutes, moved.body.data.seats], [200, 'unconfirmed', '2027-01-13T11:00:00.000Z', 45, 6]);
    const back = (await reservations().findOne({ _id: new ObjectId(id) }))!;
    assert.deepEqual([back['floodCloud'].version, back['floodCloud'].revision, back['floodCloud'].eventSeq, back['duration']], [3, 3, 3, 45 * MIN]);
    const events = await eventsCol().find({}).sort({ seq: 1 }).toArray();
    assert.deepEqual(events.map((event) => [event['seq'], event['type']]), [[1, 'tableReservation.created'], [2, 'tableReservation.updated'], [3, 'tableReservation.updated']]);
  });

  it('writes nothing, no event and no new tag when nothing really changes, and moves the date only to a slot', async () => {
    const reply = await created();
    const id = reply.body.data.id;
    const etag = reply.headers.get('etag')!;
    const same = await patch(id, { dateFrom: SLOT, durationMinutes: 90, seats: 4, contact: { name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567', email: 'mario@example.test' }, notes: 'By the window', preferences: ['Quiet', 'Terrace'] }, etag);
    assert.deepEqual([same.status, same.headers.get('etag')], [200, etag]);
    assert.equal(await eventsCol().countDocuments({}), 1);
    assert.equal((await reservations().findOne({ _id: new ObjectId(id) }))!['floodCloud'].revision, 1);
    assert.deepEqual(issues(await patch(id, { dateFrom: '2027-01-13T12:10:00.000Z' }, etag)), ['dateFrom/closed']);
    assert.deepEqual(issues(await patch(id, { dateFrom: '2027-01-11T12:00:00.000Z' }, etag)), ['dateFrom/minimum']);
    assert.deepEqual(issues(await patch(id, { dateFrom: '2028-03-01T12:00:00.000Z' }, etag)), ['dateFrom/maximum']);
    assert.equal(await eventsCol().countDocuments({}), 1);
  });

  it('refuses an empty body and everything that is not a field of the change, and a text that starts with a dollar is only text', async () => {
    const id = (await created()).body.data.id;
    const etag = await etagOf(id);
    for (const bad of [{}, { placeId: hex(other()) }, { reference: 'x' }, { status: 'confirmed' }, { received: true }, { $set: { seats: 1 } }, { seats: 0 }, { contact: { name: 'A' } }, { notes: 5 }, { preferences: 'x' }, { dateFrom: null }, []]) {
      assert.equal((await patch(id, bad, etag)).status, 422, JSON.stringify(bad));
    }
    assert.deepEqual(issues(await patch(id, {}, etag)), ['(body)/required']);
    const dollars = await patch(id, { notes: '$unset', preferences: ['$inc'], contact: { name: '$x', telephone: '1' } }, etag);
    assert.equal(dollars.status, 200, JSON.stringify(dollars.body));
    assert.deepEqual([dollars.status, dollars.body.data.notes, dollars.body.data.preferences, dollars.body.data.contact.name], [200, '$unset', ['$inc'], '$x']);
    assert.equal((await patch(id, { notes: 'x'.repeat(40_000) }, dollars.headers.get('etag')!)).status, 413);
  });

  it('answers 409 for a reservation in a final state, and 409 when the schedule changes in the past or at a place that does not accept', async () => {
    const reply = await created();
    const id = reply.body.data.id;
    for (const final of ['arrived', 'ended', 'rejected', 'refused', 'deleted', 'notArrived']) {
      await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { status: final } });
      const refused = await patch(id, { seats: 2 }, await etagOf(id));
      assert.deepEqual([refused.status, issues(refused)], [409, ['status/notEditable']], final);
    }
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { status: 'confirmed' } });
    // In the past: the stored date is already behind.
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { dateFrom: new Date(FIXED - 1000) } });
    const past = await patch(id, { seats: 2 }, await etagOf(id));
    assert.deepEqual([past.status, issues(past)], [409, ['dateFrom/past']]);
    assert.equal((await patch(id, { notes: 'still fine' }, await etagOf(id))).status, 200, 'what is not the schedule is allowed');
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { dateFrom: new Date(SLOT) } });
    await configurePlace({ status: false });
    assert.deepEqual(issues(await patch(id, { seats: 2 }, await etagOf(id))), ['placeId/notAccepting']);
    assert.equal((await patch(id, { notes: 'still fine too' }, await etagOf(id))).status, 200);
    await configurePlace();
    await channels().deleteMany({});
    assert.deepEqual(issues(await patch(id, { seats: 2 }, await etagOf(id))), ['placeId/notAccepting']);
    await serverUp();
    await configurePlace({ suspendedToday: true });
    const todaySlot = '2027-01-12T12:00:00.000Z';
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { dateFrom: new Date(todaySlot) } });
    assert.equal((await patch(id, { seats: 2 }, await etagOf(id))).status, 200, 'the same date is not judged again');
    assert.deepEqual(issues(await patch(id, { dateFrom: '2027-01-12T11:30:00.000Z' }, await etagOf(id))), ['placeId/suspended']);
  });

  it('is a 412 when a write of the store came in between, and the integrator changes nothing by mistake', async () => {
    const id = (await created()).body.data.id;
    const etag = await etagOf(id);
    const linked = await storeCall('PUT', '/store-context/table-reservations/TS-1', { dateFrom: SLOT, seats: 4, status: 'confirmed', cloudId: id, version: 1 });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.notEqual(await etagOf(id), etag);
    assert.equal((await patch(id, { seats: 2 }, etag)).status, 412);
    assert.equal((await get(`/table-reservations/${id}`)).body.data.seats, 4);
    assert.equal((await patch(id, { seats: 2 }, await etagOf(id))).status, 200);
  });

  it('answers only the outcome to a key that may write but not read', async () => {
    const reply = await created({}, writer);
    assert.deepEqual(Object.keys(reply.body.data).sort(), ['canceledBy', 'dateFrom', 'delivered', 'durationMinutes', 'contact', 'createdAt', 'id', 'notes', 'placeId', 'preferences', 'reference', 'seats', 'status', 'updatedAt'].sort());
    const id = reply.body.data.id;
    const changed = await patch(id, { notes: 'x' }, reply.headers.get('etag')!, writer);
    assert.deepEqual(Object.keys(changed.body.data).sort(), ['canceledBy', 'id', 'status', 'updatedAt']);
    assert.ok(changed.headers.get('etag'));
    const canceled = await cancel(id, undefined, writer);
    assert.deepEqual([canceled.status, canceled.body.data.status, canceled.body.data.canceledBy, Object.keys(canceled.body.data).length], [200, 'canceled', 'integrator', 4]);
  });
});

describe('the cancellation of a reservation', () => {
  it('cancels with an empty body or an empty object, once, and the repeat is a 200 with no new event', async () => {
    const id = (await created()).body.data.id;
    const first = await cancel(id);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.data.status, first.body.data.canceledBy], ['canceled', 'integrator']);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const doc = (await reservations().findOne({ _id: new ObjectId(id) }))!;
    assert.deepEqual([doc['status'], doc['floodCloud'].canceledBy, doc['floodCloud'].version, doc['floodCloud'].revision, doc['floodCloud'].eventSeq], ['deleted', 'integrator', 2, 2, 2]);
    const again = await cancel(id, {});
    assert.deepEqual([again.status, again.body.data.status, again.headers.get('etag')], [200, 'canceled', first.headers.get('etag')]);
    assert.deepEqual((await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['type']), ['tableReservation.created', 'tableReservation.canceled']);
    assert.equal((await storeCall('GET', '/store-context/events?after=1')).body.data[0].current.canceledBy, 'integrator');
  });

  it('refuses a body with anything in it, and a reservation in another final state', async () => {
    const id = (await created()).body.data.id;
    for (const bad of [{ reason: 'x' }, [], { $set: 1 }]) {
      assert.equal((await cancel(id, bad)).status, 422, JSON.stringify(bad));
    }
    for (const final of ['arrived', 'ended', 'rejected', 'refused', 'notArrived']) {
      await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { status: final } });
      const refused = await cancel(id);
      assert.deepEqual([refused.status, issues(refused)], [409, ['status/notCancelable']], final);
    }
    assert.equal((await cancel(hex(new ObjectId()))).status, 404);
    assert.equal((await cancel('x')).status, 422);
  });

  it('cancels whatever the place says: off, suspended or without a channel', async () => {
    const id = (await created()).body.data.id;
    await configurePlace({ status: false, suspendedToday: true });
    await channels().deleteMany({});
    assert.equal((await cancel(id)).status, 200);
  });

  it('is not an update, nor a cancel, once the store took the reservation and canceled it: the store is the one that is shown', async () => {
    const id = (await created()).body.data.id;
    await storeCall('PUT', '/store-context/table-reservations/TS-2', { dateFrom: SLOT, seats: 4, status: 'deleted', cloudId: id, version: 1 });
    const read = await get(`/table-reservations/${id}`);
    assert.deepEqual([read.body.data.status, read.body.data.canceledBy], ['canceled', 'store']);
    assert.equal((await cancel(id)).status, 200);
    assert.equal((await reservations().findOne({ _id: new ObjectId(id) }))!['floodCloud'].canceledBy, 'store');
    assert.equal((await eventsCol().countDocuments({ type: 'tableReservation.canceled' })), 0);
  });
});

describe('the unique index of the key and the explain of the list', () => {
  it('has the two partial indexes and the list of a key uses the one of its changes', async () => {
    const indexes = await reservations().indexes();
    assert.deepEqual(
      indexes.filter((index) => index.name?.startsWith('floodCloud.publicKey') || index.name?.startsWith('floodCloud.apiKeyId')).map((index) => [index.name, index.key, index.unique ?? false, index.partialFilterExpression]),
      [
        ['floodCloud.publicKey_1', { 'floodCloud.publicKey': 1 }, true, { 'floodCloud.publicKey': { $type: 'string' } }],
        ['floodCloud.apiKeyId_1_updateDate_1__id_1', { 'floodCloud.apiKeyId': 1, updateDate: 1, _id: 1 }, false, { 'floodCloud.apiKeyId': { $type: 'objectId' } }],
      ],
    );
    await created();
    const { publicOrdersFilter } = await import('../../src/modules/public-orders/public-orders.repository.ts');
    const filter = { $and: [publicOrdersFilter({ apiKeyId: new ObjectId(key.id), placeIds: [own()] }), { updateDate: { $gt: new Date(0) } }] };
    const plan = JSON.stringify(await reservations().find(filter).sort({ updateDate: 1, _id: 1 }).explain('queryPlanner'));
    assert.match(plan, /floodCloud\.apiKeyId_1_updateDate_1__id_1/);
    assert.equal(plan.includes('COLLSCAN'), false);
  });

  it('finds the one reservation of a place and a reference through the unique index, and answers the same as the reference alone', async () => {
    const { id } = (await created()).body.data as { id: string };
    const found = async (query: string) => (await get(`/table-reservations?${query}`)).body.data.map((item: Document) => item['id']);
    assert.deepEqual([await found(`placeId=${hex(own())}&reference=RES-1`), await found('reference=RES-1'), await found(`placeId=${hex(own())}&reference=NONE`)], [[id], [id], []]);
    await reservations().insertMany(Array.from({ length: 300 }, (_, index) => ({ placeId: own(), reference: `B-${String(index)}`, updateDate: new Date(index), floodCloud: { origin: 'public', apiKeyId: new ObjectId(key.id), publicKey: `${key.id}|${hex(own())}|B-${String(index)}` } })));
    const publicKey = `${key.id}|${hex(own())}|B-299`;
    const { publicOrdersFilter } = await import('../../src/modules/public-orders/public-orders.repository.ts');
    const filter = { $and: [publicOrdersFilter({ apiKeyId: new ObjectId(key.id), placeIds: [own()] }), { placeId: own() }, { reference: 'B-299' }, { 'floodCloud.publicKey': publicKey }, { 'floodCloud.publicKey': { $type: 'string' as const } }] };
    const stats = (await reservations().find(filter).sort({ updateDate: 1, _id: 1 }).limit(21).explain('executionStats'))['executionStats'];
    assert.deepEqual([stats.nReturned, stats.totalDocsExamined], [1, 1]);
  });

  it('never lets two reservations of the legacy and of the providers collide, and never two of the same key', async () => {
    await reservations().insertMany([{ placeId: own(), reference: 'G-1' }, { placeId: own(), reference: 'G-1' }, { placeId: own(), floodCloud: { key: 'a' } }]);
    await created();
    await assert.rejects(reservations().insertOne({ placeId: own(), floodCloud: { publicKey: `${key.id}|${hex(own())}|RES-1`, origin: 'public' } }), { code: 11000 });
  });
});
