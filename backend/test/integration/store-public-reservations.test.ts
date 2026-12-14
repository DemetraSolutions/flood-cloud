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
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import type { ActivatedKey } from '../helpers/store-keys.ts';
import { keyCondition, placeCondition, publicKeyedFilter, removeFilter, tableReservationKey } from '../../src/modules/store-table-reservations/store-table-reservations.filters.ts';
import { createTableReservationsIndexes } from '../../src/modules/table-reservations/table-reservations.indexes.ts';

/** The table reservations of the public API for the server of a point of sale (step OP4): the link with `cloudId`, the version, the revision, the deletion and the races between the integrator and the store, over a real MongoDB. */
let ctx: TestDatabases;
let world: KeysWorld;
let store: ActivatedKey;
let foreignStore: ActivatedKey;
let key: MadeKey;
const limiter = memoryRateLimiter();
const FIXED = Date.parse('2027-01-12T08:00:00.000Z');
const SLOT = '2027-01-13T12:00:00.000Z';
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const gid = () => world.group(0).groupId;
const groupDb = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
const reservations = (index = 0) => groupDb(index).collection('table_reservation');
const eventsCol = (index = 0) => groupDb(index).collection('store_events');
const clock = () => world.office.clock;
const PATH = '/store-context/table-reservations';
const put = (timestampId: string, payload: unknown, k = store.key) => world.asStore(k, 'PUT', `${PATH}/${timestampId}`, payload);
const del = (timestampId: string, k = store.key) => world.asStore(k, 'DELETE', `${PATH}/${timestampId}`);
const list = (k = store.key) => world.asStore(k, 'GET', PATH);
const publicCall = (method: string, path: string, payload?: unknown, headers: Record<string, string> = {}) => world.asKey(key.secret, path, headers, method, payload);
const issues = (reply: { body: { error: { details: Array<{ field: string; issue: string }> } } }): string[] => reply.body.error.details.map((detail) => `${detail.field}/${detail.issue}`);
const storeBody = (extra: Document = {}): Document => ({ dateFrom: SLOT, seats: 4, status: 'confirmed', ...extra });
const stored = async (id: string): Promise<Document> => (await reservations().findOne({ _id: new ObjectId(id) }))!;
let counter = 0;

/** A reservation of the public API, created through the API. */
async function create(extra: Document = {}): Promise<{ id: string; etag: string }> {
  counter += 1;
  const reply = await publicCall('POST', '/table-reservations', { placeId: hex(own()), reference: `REF-${String(counter)}`, dateFrom: SLOT, seats: 4, contact: { name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567' }, ...extra }, { 'idempotency-key': randomUUID() });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return { id: reply.body.data.id, etag: reply.headers.get('etag')! };
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startKeysWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '1000000', RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE: '100000', PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000' } });
  store = await world.activate(own());
  foreignStore = await world.activate(world.group(1).ownPlaceId, 1);
  key = await world.makeKey(0, { name: 'Reservations', permissions: ['tableReservations:read', 'tableReservations:write'] });
  for (const index of [0, 1]) {
    assert.equal(await createStoreEventsIndexes(groupDb(index), world.group(index).groupId, memoryLogger().logger), true);
    assert.equal(await createPublicReservationsIndexes(groupDb(index), world.group(index).groupId, memoryLogger().logger), true);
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
  await Promise.all([0, 1].flatMap((index) => [reservations(index).deleteMany({}), eventsCol(index).deleteMany({}), groupDb(index).collection('store_event_counters').deleteMany({})]));
  await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.rooms': true, publicApi: { enabled: true } } });
  await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { timezone: 'Europe/Rome', 'roomsSettings.reservation': { status: true, timeBlocks: [{ start: '00:00', end: '23:30' }], step: 30 * 60_000 } } });
  const repository = createStoreEventsRepository(ctx.databases);
  await repository.acknowledge(gid(), own(), 0, null, 0, new Date(clock().now()));
  await repository.markSeen(gid(), own(), new Date(clock().now()));
});

describe('the link of a reservation of the public API with `cloudId`', () => {
  it('links the timestampId to the same document, writes no event and no `received`, and shows it as received', async () => {
    const { id } = await create();
    const before = await stored(id);
    const reply = await put('TS-1', storeBody({ cloudId: id, version: 1, tableIds: ['t1'], duration: 3_600_000 }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(await reservations().countDocuments({}), 1, 'never a second document');
    const doc = await stored(id);
    assert.equal('received' in doc, false);
    assert.deepEqual([doc['timestampId'], doc['provider'], doc['reference'], doc['status'], doc['seats'], doc['duration']], ['TS-1', 'flood', before['reference'], 'confirmed', 4, 3_600_000]);
    assert.equal(doc['floodCloud'].key, `${hex(own())}|TS-1`);
    assert.deepEqual([doc['floodCloud'].origin, doc['floodCloud'].version, doc['floodCloud'].revision, doc['floodCloud'].eventSeq, doc['floodCloud'].publicKey, doc['floodCloud'].apiKeyId.equals(before['floodCloud'].apiKeyId)], ['public', 1, 2, 1, before['floodCloud'].publicKey, true]);
    assert.ok(doc['floodCloud'].receivedAt instanceof Date);
    assert.deepEqual(doc['tables'], [{ tableId: 't1' }]);
    assert.equal(await eventsCol().countDocuments({}), 1);
    assert.deepEqual([reply.body.data.origin, reply.body.data.version, reply.body.data.received, reply.body.data.canceledBy, reply.body.data.timestampId, reply.body.data.id], ['public', 1, true, null, 'TS-1', id]);
    const items = (await list()).body.data;
    assert.deepEqual(items.map((item: Document) => [item['id'], item['origin'], item['received']]), [[id, 'public', true]]);
    const read = await publicCall('GET', `/table-reservations/${id}`);
    assert.deepEqual([read.body.data.status, read.body.data.seats], ['confirmed', 4]);
  });

  it('shows the reservation as not received to the store and the backoffice until the store first writes it, and as received after', async () => {
    const { id } = await create();
    const items = (await list()).body.data;
    assert.deepEqual(items.map((item: Document) => [item['id'], item['origin'], item['version'], item['received']]), [[id, 'public', 1, false]]);
    // The sessions of the backoffice were issued at the real time: the clock goes back to it for the reads of the backoffice.
    const detail = (received: boolean) => world.as.call(world.office.cluster.psa, 'GET', `/groups/${hex(gid())}/table-reservations/${id}`).then((reply) => {
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.equal(reply.body.data.received, received);
    });
    clock().advance(Date.now() - clock().now());
    await detail(false);
    assert.equal((await put('TS-D', storeBody({ cloudId: id, version: 1 }))).status, 200);
    await detail(true);
  });

  it('repeats the same link as a 200, sets `receivedAt` only the first time, moves the revision and never the version', async () => {
    const { id } = await create();
    assert.equal((await put('TS-2', storeBody({ cloudId: id, version: 1 }))).status, 200);
    const first = await stored(id);
    clock().advance(60_000);
    const again = await put('TS-2', storeBody({ cloudId: id, version: 1, seats: 6 }));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const second = await stored(id);
    assert.deepEqual([second['floodCloud'].receivedAt, second['floodCloud'].revision, second['floodCloud'].version, second['seats']], [first['floodCloud'].receivedAt, 3, 1, 6]);
    assert.equal(await reservations().countDocuments({}), 1);
    // The same call without `cloudId` finds the document by its key and needs the version all the same.
    assert.deepEqual(issues(await put('TS-2', storeBody({ seats: 5 }))), ['version/required']);
    assert.equal((await put('TS-2', storeBody({ seats: 5, version: 1 }))).status, 200);
  });

  it('refuses the links that are not allowed, and writes nothing', async () => {
    const mine = (await create()).id;
    const otherPlace = new ObjectId();
    await reservations().insertOne({ _id: otherPlace, placeId: world.group(0).otherPlaceId, provider: 'flood', floodCloud: { origin: 'public', version: 1, revision: 1 } });
    const foreignDoc = new ObjectId();
    await reservations(1).insertOne({ _id: foreignDoc, placeId: world.group(1).ownPlaceId, provider: 'flood', floodCloud: { origin: 'public', version: 1, revision: 1 } });
    for (const cloudId of [hex(otherPlace), hex(foreignDoc), hex(new ObjectId())]) {
      assert.equal((await put('TS-3', storeBody({ cloudId, version: 1 }))).status, 404, cloudId);
    }
    assert.equal((await put('TS-3', storeBody({ cloudId: hex(foreignDoc), version: 1 }), foreignStore.key)).status, 200, 'the store of that place can link it');
    assert.equal((await put('TS-3', storeBody({ cloudId: mine, version: 1 }))).status, 200);
    // Linked already: to another timestampId, or by another key.
    const again = await put('TS-4', storeBody({ cloudId: mine, version: 1 }));
    assert.deepEqual([again.status, issues(again)], [409, ['cloudId/alreadyLinked']]);
    // Another document already holds this key.
    const second = (await create()).id;
    const held = await put('TS-3', storeBody({ cloudId: second, version: 1 }));
    assert.deepEqual([held.status, issues(held)], [409, ['timestampId/tableReservationConflict']]);
    assert.equal((await stored(second))['timestampId'], undefined);
    for (const bad of [{ cloudId: 'x' }, { cloudId: { $ne: null } }, { version: 0 }, { version: 1.5 }, { version: '1' }, { version: { $gt: 0 } }]) {
      assert.equal((await put('TS-5', storeBody({ cloudId: second, version: 1, ...bad }))).status, 422, JSON.stringify(bad));
    }
  });

  it('adopts a document of the legacy with the cloudId and ignores the version for a reservation that is not of the public API', async () => {
    const legacy = new ObjectId();
    await reservations().insertOne({ _id: legacy, placeId: own(), provider: 'google', reference: 'G-1', status: 'confirmed', dateFrom: new Date(SLOT), seats: 2, received: false });
    const reply = await put('TS-6', storeBody({ cloudId: hex(legacy) }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const doc = await stored(hex(legacy));
    assert.deepEqual([doc['received'], doc['timestampId'], doc['floodCloud'].origin, doc['floodCloud'].revision, reply.body.data.origin, reply.body.data.version], [true, 'TS-6', undefined, undefined, null, null]);
    assert.equal((await put('TS-6', storeBody({ version: 99 }))).status, 200, 'the version means nothing for another document');
    assert.equal(await reservations().countDocuments({}), 1);
  });
});

describe('the version of a reservation of the public API', () => {
  it('is required, and a stale one is refused with nothing written', async () => {
    const { id, etag } = await create();
    assert.deepEqual(issues(await put('TS-7', storeBody({ cloudId: id }))), ['version/required']);
    assert.equal((await publicCall('PATCH', `/table-reservations/${id}`, { notes: 'x' }, { 'if-match': etag })).status, 200);
    const before = await stored(id);
    const stale = await put('TS-7', storeBody({ cloudId: id, version: 1 }));
    assert.deepEqual([stale.status, issues(stale)], [409, ['version/stale']]);
    assert.deepEqual(await stored(id), before);
    const next = await put('TS-7', storeBody({ cloudId: id, version: 2, seats: 3 }));
    assert.equal(next.status, 200, JSON.stringify(next.body));
    assert.equal((await stored(id))['seats'], 3);
  });

  it('keeps what the integrator wrote: the store never removes the fields of the public API', async () => {
    const { id } = await create();
    await put('TS-8', storeBody({ cloudId: id, version: 1 }));
    const doc = await stored(id);
    for (const field of ['reference', 'provider', 'insertDate']) {
      assert.notEqual(doc[field], undefined, field);
    }
    for (const field of ['origin', 'apiKeyId', 'publicKey', 'version', 'eventSeq', 'revision', 'key', 'receivedAt']) {
      assert.notEqual(doc['floodCloud'][field], undefined, field);
    }
    // The cleanup of the legacy cannot take it, before or after the store wrote it.
    await reservations().updateMany({}, { $set: { insertDate: new Date('2020-01-01') } });
    await reservations().deleteMany({ received: true, insertDate: { $lte: new Date(Date.now() + 86_400_000) } });
    assert.equal(await reservations().countDocuments({}), 1);
  });

  it('keeps the cancellation of the integrator: the store cannot bring the reservation back, and may confirm that it is canceled', async () => {
    const { id } = await create();
    assert.equal((await publicCall('POST', `/table-reservations/${id}/cancellation`, {})).status, 200);
    const brought = await put('TS-9', storeBody({ cloudId: id, version: 2, status: 'confirmed' }));
    assert.deepEqual([brought.status, issues(brought)], [409, ['status/canceled']]);
    assert.equal((await put('TS-9', storeBody({ cloudId: id, version: 2, status: 'deleted' }))).status, 200);
    const doc = await stored(id);
    assert.deepEqual([doc['status'], doc['floodCloud'].canceledBy], ['deleted', 'integrator']);
    assert.equal(await eventsCol().countDocuments({ type: 'tableReservation.canceled' }), 1);
  });

  it('records who canceled: the store when it sets `deleted`, and nobody when it leaves it', async () => {
    const { id } = await create();
    assert.equal((await put('TS-10', storeBody({ cloudId: id, version: 1, status: 'deleted' }))).status, 200);
    let doc = await stored(id);
    assert.deepEqual([doc['status'], doc['floodCloud'].canceledBy, doc['floodCloud'].version, doc['floodCloud'].revision], ['deleted', 'store', 1, 2]);
    assert.deepEqual([(await publicCall('GET', `/table-reservations/${id}`)).body.data.canceledBy, (await list()).body.data[0].canceledBy], ['store', 'store']);
    assert.equal((await put('TS-10', storeBody({ version: 1, status: 'confirmed' }))).status, 200);
    doc = await stored(id);
    assert.deepEqual([doc['status'], 'canceledBy' in doc['floodCloud']], ['confirmed', false]);
  });
});

describe('the deletion of the store', () => {
  it('never deletes a reservation of the public API: it ends it as canceled by the store, once, and still answers 204', async () => {
    const { id } = await create();
    await put('TS-11', storeBody({ cloudId: id, version: 1 }));
    const before = await stored(id);
    const reply = await del('TS-11');
    assert.equal(reply.status, 204);
    const doc = await stored(id);
    assert.deepEqual([doc['status'], doc['floodCloud'].canceledBy, doc['floodCloud'].revision, doc['floodCloud'].version, doc['floodCloud'].receivedAt], ['deleted', 'store', before['floodCloud'].revision + 1, 1, before['floodCloud'].receivedAt]);
    assert.equal(await eventsCol().countDocuments({}), 1, 'no event');
    const again = await del('TS-11');
    assert.equal(again.status, 204);
    assert.equal((await stored(id))['floodCloud'].revision, doc['floodCloud'].revision);
    assert.equal((await del('TS-UNKNOWN')).status, 204);
  });

  it('leaves a reservation in a final state as it is, deletes the documents of the legacy with the same timestampId, and never touches another place', async () => {
    const { id } = await create();
    await put('TS-12', storeBody({ cloudId: id, version: 1 }));
    await reservations().updateOne({ _id: new ObjectId(id) }, { $set: { status: 'arrived' } });
    const legacy = new ObjectId();
    await reservations().insertOne({ _id: legacy, placeId: own(), timestampId: 'TS-12', provider: 'google' });
    assert.equal((await del('TS-12')).status, 204);
    assert.equal(await reservations().countDocuments({ _id: legacy }), 0);
    assert.deepEqual([(await stored(id))['status'], (await stored(id))['floodCloud'].canceledBy], ['arrived', undefined]);
    assert.equal((await del('TS-12', foreignStore.key)).status, 204);
    assert.equal(await reservations().countDocuments({ _id: new ObjectId(id) }), 1);
  });

  it('never takes a reservation of the public API for a duplicate of the legacy', async () => {
    const { id } = await create();
    await put('TS-13', storeBody({ cloudId: id, version: 1 }));
    const legacy = new ObjectId();
    await reservations().insertOne({ _id: legacy, placeId: own(), timestampId: 'TS-13', provider: 'google', status: 'confirmed' });
    assert.equal((await put('TS-13', storeBody({ version: 1, seats: 8 }))).status, 200);
    assert.equal(await reservations().countDocuments({ _id: legacy }), 0, 'the legacy duplicate goes');
    assert.deepEqual([await reservations().countDocuments({ _id: new ObjectId(id) }), (await stored(id))['seats']], [1, 8]);
    // A second public reservation with a timestampId is not a legacy document either.
    const other = (await create()).id;
    await put('TS-14', storeBody({ cloudId: other, version: 1 }));
    await reservations().updateOne({ _id: new ObjectId(other) }, { $unset: { 'floodCloud.key': '' } });
    assert.equal((await put('TS-14', storeBody({ seats: 2 }))).status, 201, 'the document without a key is not found as legacy');
    assert.equal(await reservations().countDocuments({ _id: new ObjectId(other) }), 1);
  });
});

describe('the races between the integrator and the store', () => {
  it('never loses an update: a change of the integrator and the link of the store, together, have exactly one winner', async () => {
    for (let round = 0; round < 12; round += 1) {
      const { id, etag } = await create();
      const [patched, linked] = await Promise.all([
        publicCall('PATCH', `/table-reservations/${id}`, { seats: 7 }, { 'if-match': etag }),
        put(`RACE-${String(round)}`, storeBody({ cloudId: id, version: 1, seats: 4 })),
      ]);
      const doc = await stored(id);
      assert.equal([patched.status === 200, linked.status === 200].filter(Boolean).length, 1, `${String(patched.status)} ${String(linked.status)}`);
      if (patched.status === 200) {
        assert.deepEqual([linked.status, issues(linked), doc['seats'], doc['timestampId'], doc['floodCloud'].version, doc['floodCloud'].revision], [409, ['version/stale'], 7, undefined, 2, 2]);
      } else {
        assert.deepEqual([patched.status, linked.status, doc['seats'], doc['timestampId'], doc['floodCloud'].version, doc['floodCloud'].revision], [412, 200, 4, `RACE-${String(round)}`, 1, 2]);
      }
    }
    const seqs = (await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']);
    assert.deepEqual(seqs, seqs.map((_, index) => index + 1), 'the numbers are contiguous');
  });

  it('ends canceled whatever the order of a cancellation of the integrator and a write of the store', async () => {
    for (let round = 0; round < 12; round += 1) {
      const { id } = await create();
      const [canceled, written] = await Promise.all([publicCall('POST', `/table-reservations/${id}/cancellation`, {}), put(`CANCEL-${String(round)}`, storeBody({ cloudId: id, version: 1, status: 'confirmed' }))]);
      const doc = await stored(id);
      assert.equal(canceled.status, 200);
      assert.ok([200, 409].includes(written.status), String(written.status));
      assert.deepEqual([doc['status'], doc['floodCloud'].canceledBy], ['deleted', 'integrator']);
      if (written.status === 409) {
        assert.deepEqual(issues(written), ['version/stale']);
      }
    }
    const seqs = (await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']);
    assert.deepEqual(seqs, seqs.map((_, index) => index + 1));
  });

  it('writes the same link of the store from many calls without a duplicate or a lost revision', async () => {
    const { id } = await create();
    const replies = await Promise.all(Array.from({ length: 8 }, () => put('PAR-1', storeBody({ cloudId: id, version: 1 }))));
    assert.ok(replies.every((reply) => reply.status === 200), replies.map((reply) => reply.status).join());
    assert.equal(await reservations().countDocuments({}), 1);
    assert.equal((await stored(id))['floodCloud'].revision, 9);
  });
});

describe('the lookups of the store by timestampId on a place with many reservations', () => {
  it('reads only the reservation it looks for, through the index of the key', async () => {
    assert.equal(await createTableReservationsIndexes(groupDb(), gid(), memoryLogger().logger), true);
    await reservations().insertMany(Array.from({ length: 500 }, (_, index) => ({ placeId: own(), timestampId: `T-${String(index)}`, floodCloud: { key: tableReservationKey(own(), `T-${String(index)}`), ...(index % 2 === 0 ? { origin: 'public' } : {}) } })));
    const examined = async (filter: Document) => {
      const stats = (await reservations().find(filter).explain('executionStats'))['executionStats'];
      return [stats.nReturned, stats.totalDocsExamined];
    };
    assert.deepEqual(await examined({ $and: [placeCondition(own()), keyCondition(tableReservationKey(own(), 'T-401'))] }), [1, 1]);
    assert.deepEqual(await examined(publicKeyedFilter(own(), 'T-400')), [1, 1]);
    assert.deepEqual(await examined(removeFilter(own(), 'T-401')), [1, 1]);
  });
});
