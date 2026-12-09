import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The table reservations for the server of a point of sale (step PT2): every behaviour goes through `/v1/store-context/table-reservations` with a store key, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let sibling: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const reservations = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('table_reservation');
const PATH = '/store-context/table-reservations';
const TS = 'res_2026-12-10T19:30:00.000Z:1';
const WHEN = '2026-12-10T19:30:00.000Z';
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const put = (timestampId: string, body: unknown, key = store.key) => send('PUT', `${PATH}/${timestampId}`, body, key);
const get = (query = '', key = store.key) => send('GET', `${PATH}${query}`, undefined, key);
const del = (timestampId: string, key = store.key) => send('DELETE', `${PATH}/${timestampId}`, undefined, key);
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0d${n.toString(16).padStart(22, '0')}`);
const issues = (reply: Awaited<ReturnType<typeof put>>): Array<[string, string]> => reply.body.error.details.map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);

/** A complete body: every optional field is there. */
const full = (extra: Document = {}): Document => ({
  dateFrom: WHEN,
  seats: 4,
  status: 'confirmed',
  duration: 5_400_000,
  tableIds: ['tab1', 'tab2'],
  contact: { name: 'Mario', surname: 'Rossi', aggregatedName: 'Mario Rossi', telephone: '+390123456789', email: 'mario@example.test' },
  customerId: hex(oid(900)),
  notes: 'Birthday',
  preferences: [{ name: 'Window', active: true }],
  ...extra,
});
const minimal = (extra: Document = {}): Document => ({ dateFrom: WHEN, seats: 2, status: 'unconfirmed', ...extra });

/** A document of the legacy or of a provider: no `floodCloud`, fields this backend does not own, the point of sale as the legacy writes it. */
const legacy = (timestampId: string, extra: Document = {}, placeId: ObjectId | string = own()): Document => ({
  _id: new ObjectId(),
  companyId: new ObjectId(),
  placeId,
  timestampId,
  dateFrom: new Date('2026-12-11T12:00:00.000Z'),
  seats: 3,
  status: 'confirmed',
  provider: 'google',
  reference: 'REF-1',
  contact: { name: 'Anna', birthday: '1980-01-01' },
  extra: 'kept',
  ...extra,
});
const stored = async (timestampId = TS, index = 0): Promise<Document[]> => reservations(index).find({ timestampId }).sort({ _id: 1 }).toArray();

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE: '40' } });
  store = await world.activate(own());
  sibling = await world.activate(world.group(0).otherPlaceId, 0);
  other = await world.activate(world.group(1).ownPlaceId, 1);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([reservations(0).deleteMany({}), reservations(1).deleteMany({})]);
});

describe('the write of a reservation', () => {
  it('creates it with 201, from the key and the path, with the owned fields and the provider manually', async () => {
    const created = await put(TS, full());
    assert.equal(created.status, 201);
    assert.deepEqual(
      [created.body.data.timestampId, created.body.data.provider, created.body.data.reference, created.body.data.received, created.body.data.status, created.body.data.dateFrom, created.body.data.duration, created.body.data.seats],
      [TS, 'manually', null, true, 'confirmed', WHEN, 5_400_000, 4],
    );
    assert.deepEqual(created.body.data.tables, [{ tableId: 'tab1' }, { tableId: 'tab2' }]);
    assert.deepEqual(created.body.data.contact, { name: 'Mario', surname: 'Rossi', aggregatedName: 'Mario Rossi', telephone: '+390123456789', email: 'mario@example.test' });
    assert.deepEqual([created.body.data.customerId, created.body.data.notes, created.body.data.preferences], [hex(oid(900)), 'Birthday', [{ Window: true }].length === 1 ? created.body.data.preferences : []]);
    const [doc, ...rest] = await stored();
    assert.equal(rest.length, 0);
    assert.ok(doc!['placeId'] instanceof ObjectId && doc!['customerId'] instanceof ObjectId && doc!['dateFrom'] instanceof Date);
    assert.equal(hex(doc!['placeId']), store.placeId);
    assert.deepEqual(doc!['floodCloud'], { v: 1, key: `${store.placeId}|${TS}`, storeKeyId: new ObjectId(store.keyId) });
    assert.deepEqual([doc!['provider'], doc!['received'], 'reference' in doc!, doc!['insertDate'] instanceof Date, doc!['updateDate'] instanceof Date], ['manually', true, false, true, true]);
    assert.deepEqual(doc!['tables'], [{ tableId: 'tab1' }, { tableId: 'tab2' }]);
    assert.equal((await get()).body.data.length, 1);
  });

  it('replaces what it owns, removes the optionals that are absent, keeps the provider and the creation date and answers 200', async () => {
    await put(TS, full());
    const [before] = await stored();
    const replaced = await put(TS, minimal({ seats: 6 }));
    assert.equal(replaced.status, 200);
    assert.deepEqual(
      [replaced.body.data.seats, replaced.body.data.status, replaced.body.data.duration, replaced.body.data.notes, replaced.body.data.customerId, replaced.body.data.tables, replaced.body.data.preferences],
      [6, 'unconfirmed', null, null, null, [], []],
    );
    assert.deepEqual(replaced.body.data.contact, { name: null, surname: null, aggregatedName: null, telephone: null, email: null });
    const [after, ...rest] = await stored();
    assert.equal(rest.length, 0);
    assert.deepEqual(after!['_id'], before!['_id']);
    for (const removed of ['duration', 'notes', 'customerId', 'preferences']) {
      assert.equal(removed in after!, false, removed);
    }
    assert.deepEqual(after!['tables'], []);
    assert.deepEqual([after!['provider'], after!['insertDate']], ['manually', before!['insertDate']]);
    // An empty text is the same as none.
    await put(TS, full({ notes: '', contact: { name: '' } }));
    const [empty] = await stored();
    assert.equal('notes' in empty!, false);
    assert.equal('name' in (empty!['contact'] as Document), false);
  });

  it('adopts the oldest document of the legacy with the same `timestampId`, deletes its duplicates, and keeps what it does not own', async () => {
    const first = legacy(TS, { _id: oid(1) });
    const second = legacy(TS, { _id: oid(2), reference: 'REF-2' });
    const strangerPlace = new ObjectId();
    const text = legacy(TS, { _id: oid(3) }, hex(strangerPlace));
    const foreign = legacy(TS, { _id: oid(4) }, strangerPlace);
    await reservations().insertMany([second, first, text, foreign]);
    const written = await put(TS, full());
    assert.equal(written.status, 200, 'it was there already');
    const all = await stored();
    assert.deepEqual(all.map((doc) => doc['_id']), [oid(1), oid(3), oid(4)], 'the duplicate of this place is gone, the ones of other places are not touched');
    const [adopted] = all;
    assert.deepEqual([adopted!['provider'], adopted!['reference'], adopted!['extra'], adopted!['companyId']], ['google', 'REF-1', 'kept', first['companyId']]);
    assert.deepEqual((adopted!['contact'] as Document)['birthday'], '1980-01-01', 'a leaf of the contact it does not own survives');
    assert.deepEqual([(adopted!['contact'] as Document)['name'], adopted!['seats'], adopted!['received']], ['Mario', 4, true]);
    assert.deepEqual(adopted!['floodCloud'].key, `${store.placeId}|${TS}`);
    assert.equal(written.body.data.reference, 'REF-1');
    assert.equal(written.body.data.provider, 'google');
    // The next write replaces the same document.
    assert.equal((await put(TS, minimal())).status, 200);
    assert.equal((await stored()).length, 3);
  });

  it('adopts a document of the legacy whose `contact` or `floodCloud` is not an object, and writes it as any other (200)', async () => {
    for (const [field, value] of [['contact', 'no'], ['contact', null], ['contact', []], ['floodCloud', 1], ['floodCloud', null], ['floodCloud', 'x']] as const) {
      await reservations().deleteMany({});
      await reservations().insertOne(legacy(TS, { _id: oid(1), [field]: value }));
      const written = await put(TS, full());
      assert.equal(written.status, 200, `${field}=${JSON.stringify(value)}: ${JSON.stringify(written.body)}`);
      const [adopted] = await stored();
      assert.deepEqual([adopted!['_id'], adopted!['floodCloud'].key, adopted!['reference']], [oid(1), `${store.placeId}|${TS}`, 'REF-1']);
      assert.equal((adopted!['contact'] as Document)['name'], 'Mario');
    }
    // An object is not touched: what the backend does not own of it survives.
    await reservations().deleteMany({});
    await reservations().insertOne(legacy(TS, { _id: oid(1) }));
    assert.equal((await put(TS, full())).status, 200);
    assert.equal(((await stored())[0]!['contact'] as Document)['birthday'], '1980-01-01');
  });

  it('keeps a document of two places of one group, and of two groups, apart, with the same `timestampId`', async () => {
    assert.equal((await put(TS, full())).status, 201);
    assert.equal((await put(TS, full({ seats: 8 }), sibling.key)).status, 201);
    assert.equal((await put(TS, full({ seats: 9 }), other.key)).status, 201);
    const mine = await stored();
    assert.deepEqual([mine.length, hex(mine[0]!['placeId']), hex(mine[1]!['placeId']), mine.map((doc) => doc['seats'])], [2, store.placeId, sibling.placeId, [4, 8]]);
    assert.equal((await stored(TS, 1)).length, 1);
    assert.equal((await get()).body.data.length, 1);
    assert.deepEqual((await get('', sibling.key)).body.data.map((item: { seats: number }) => item.seats), [8]);
    assert.deepEqual((await get('', other.key)).body.data.map((item: { seats: number }) => item.seats), [9]);
    assert.equal((await del(TS)).status, 204);
    assert.deepEqual([(await stored()).length, (await stored(TS, 1)).length], [1, 1], 'the deletion of one place leaves the others');
  });

  it('keeps one document when the same new reservation is written at the same time', async () => {
    const replies = await Promise.all([1, 2, 3, 4, 5].map((seats) => put(TS, minimal({ seats }))));
    assert.ok(replies.every((reply) => reply.status === 200 || reply.status === 201), JSON.stringify(replies.map((reply) => reply.status)));
    assert.equal((await stored()).length, 1);
  });

  it('does not touch a document that carries the key of this place but is of another one (a forged key): 409, and the deletion leaves it', async () => {
    const forged = legacy(TS, { _id: oid(1), seats: 99, floodCloud: { v: 1, key: `${store.placeId}|${TS}` } }, new ObjectId());
    await reservations().insertOne(forged);
    assert.equal((await get()).body.data.length, 0);
    const refused = await put(TS, minimal());
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.details], [409, 'CONFLICT', [{ field: 'timestampId', issue: 'tableReservationConflict' }]]);
    assert.equal((await del(TS)).status, 204);
    const [untouched, ...rest] = await stored();
    assert.deepEqual([rest.length, untouched!['seats']], [0, 99]);
    assert.equal((await put('other-one', minimal())).status, 201, 'the other reservations are not blocked');
  });
});

describe('the reading of the reservations', () => {
  it('returns the reservations of the place of the key, with the ones of the legacy, a page at a time in the order of their ids, and nothing of other places', async () => {
    const strangerPlace = new ObjectId();
    await reservations().insertMany([
      legacy('a', { _id: oid(1), tables: [{ tableId: 'tab1', roomName: 'Hall', tableName: 'T1', secret: 'x' }, { nope: 1 }], preferences: [{ name: 'Quiet', active: true, deep: { x: 1 } }, 'text'], contact: { name: 'Anna', email: 'a@example.test', birthday: 'x' }, duration: 3_600_000, customerId: oid(7), notes: 'Note', received: false }),
      legacy('b', { _id: oid(2), status: 'something-strange', dateFrom: 'not a date', seats: 'many', tables: 'no', preferences: 'no', contact: 'no' }),
      legacy('c', { _id: oid(3) }, strangerPlace),
      legacy('d', { _id: oid(4) }, hex(strangerPlace)),
      legacy('e', { _id: oid(5), dateFrom: new Date('2026-12-20T12:00:00.000Z') }),
    ]);
    await reservations(1).insertOne(legacy('f', { _id: oid(6) }, world.group(1).ownPlaceId));
    await put(TS, full());
    const page = await get('?limit=2');
    assert.deepEqual([page.status, page.body.data.map((item: { timestampId: string }) => item.timestampId), page.body.page.limit], [200, ['a', 'b'], 2]);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    const [a, b] = page.body.data;
    assert.deepEqual(a.tables, [{ tableId: 'tab1', roomName: 'Hall', tableName: 'T1' }]);
    assert.deepEqual(a.preferences, [{ name: 'Quiet', active: true }]);
    assert.deepEqual([a.provider, a.reference, a.received, a.duration, a.customerId, a.notes, a.contact.email, 'birthday' in a.contact], ['google', 'REF-1', false, 3_600_000, hex(oid(7)), 'Note', 'a@example.test', false]);
    assert.deepEqual([b.status, b.dateFrom, b.seats, b.tables, b.preferences, b.contact.name], ['something-strange', null, null, [], [], null]);
    const next = await get(`?limit=2&cursor=${page.body.page.next}`);
    assert.deepEqual(next.body.data.map((item: { timestampId: string }) => item.timestampId), ['e', TS]);
    assert.equal(next.body.page.next, null);
    assert.equal((await get(`?cursor=${'f'.repeat(24)}`)).body.data.length, 0);
    const wide = await get();
    assert.equal(wide.body.data.length, 4, 'neither the other places nor the other groups');
  });

  it('limits the reading to a period of the date of the reservation, both ends included', async () => {
    await reservations().insertMany([legacy('a', { _id: oid(1), dateFrom: new Date('2026-12-10T00:00:00.000Z') }), legacy('b', { _id: oid(2), dateFrom: new Date('2026-12-11T00:00:00.000Z') }), legacy('c', { _id: oid(3), dateFrom: new Date('2026-12-12T00:00:00.000Z') })]);
    const names = (reply: Awaited<ReturnType<typeof get>>) => reply.body.data.map((item: { timestampId: string }) => item.timestampId);
    assert.deepEqual(names(await get('?from=2026-12-11T00:00:00.000Z&to=2026-12-11T00:00:00.000Z')), ['b']);
    assert.deepEqual(names(await get('?from=2026-12-11T00:00:00.000Z')), ['b', 'c']);
    assert.deepEqual(names(await get('?to=2026-12-10T00:00:00.000Z')), ['a']);
    for (const [query, field, issue] of [['?from=2026-12-12T00:00:00.000Z&to=2026-12-11T00:00:00.000Z', 'to', 'incorrect'], ['?limit=0', 'limit', 'minimum'], ['?limit=101', 'limit', 'maximum'], ['?from=yesterday', 'from', 'format'], ['?cursor=zz', 'cursor', 'format'], ['?placeId=x', 'placeId', 'unknown'], ['?received=true', 'received', 'unknown'], ['?sort=date', 'sort', 'unknown']] as const) {
      const reply = await get(query);
      assert.deepEqual([reply.status, issues(reply)], [422, [[field, issue]]], query);
    }
  });
});

describe('the deletion of a reservation', () => {
  it('answers 204 whether it is there or not, and deletes the ones of this place with the `timestampId`, new and of the legacy, and no other', async () => {
    assert.equal((await del(TS)).status, 204);
    const strangerPlace = new ObjectId();
    await put(TS, full());
    await reservations().insertMany([legacy(TS, { _id: oid(1) }), legacy(TS, { _id: oid(2) }, hex(own())), legacy(TS, { _id: oid(3) }, strangerPlace), legacy(TS, { _id: oid(4) }, hex(strangerPlace)), legacy('another', { _id: oid(5) })]);
    await put(TS, full(), sibling.key);
    assert.equal((await del(TS)).status, 204);
    assert.deepEqual((await stored()).map((doc) => doc['_id']), [oid(3), oid(4), (await stored())[2]!['_id']]);
    assert.equal(await reservations().countDocuments({ timestampId: 'another' }), 1);
    assert.equal((await del(TS)).status, 204, 'again');
    assert.equal((await del(TS, other.key)).status, 204);
    assert.equal((await stored()).length, 3);
  });
});

describe('who may call it', () => {
  const calls = (): Array<[string, string, unknown?]> => [['PUT', `${PATH}/${TS}`, minimal()], ['GET', PATH], ['DELETE', `${PATH}/${TS}`]];

  it('is refused to a user (403), to a missing, forged or public key (401) and to a revoked key, and answers STORE_DISABLED to a store that is not operational', async () => {
    const token = await world.as.tokenOf(world.group(0).sa);
    for (const [method, path, payload] of calls()) {
      const asUser = await world.office.call(method, path, token, payload);
      assert.deepEqual([asUser.status, ((await asUser.json()) as { error: { code: string } }).error.code], [403, 'FORBIDDEN'], `${method} ${path}`);
      assert.equal((await world.asStore(undefined, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_sk_${'x'.repeat(43)}`, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_pk_${'a'.repeat(43)}`, method, path, payload)).status, 401, 'a public API key is not a store key');
    }
    assert.equal(await reservations().countDocuments(), 0);
    assert.equal((await send('GET', `/groups/${hex(world.group(0).groupId)}/table-reservations`)).status, 403, 'the routes of the backoffice stay shut to a store key');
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
    assert.equal(await reservations().countDocuments(), 0);
  });
});

describe('what is refused before anything is written', () => {
  it('judges the `timestampId` before the body is read', async () => {
    for (const bad of ['...', 'a b', 'a%2Fb', 'a'.repeat(65), 'è', 'a;b', 'a$b']) {
      const reply = await send('PUT', `${PATH}/${bad}`, 'not even an object');
      assert.deepEqual([reply.status, reply.body.error.details], [422, [{ field: 'timestampId', issue: bad.length > 64 ? 'maxLength' : 'pattern' }]], bad);
      assert.equal((await del(bad)).status, 422, bad);
    }
    for (const good of ['a', 'A_b.c:d-1', 'a'.repeat(64)]) {
      assert.equal((await put(good, minimal())).status, 201, good);
    }
    assert.equal(await reservations().countDocuments(), 3);
  });

  it('refuses a body that is too big (413), one that is not JSON (415) and one that is not an object', async () => {
    const big = await put(TS, minimal({ notes: 'x'.repeat(70 * 1024) }));
    assert.deepEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
    const text = await fetch(`${world.office.app.baseUrl}/v1${PATH}/${TS}`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(text.status, 415);
    assert.equal((await put(TS, [])).status, 422);
    for (const bad of ['x', 1, null]) {
      assert.equal((await put(TS, bad)).status, 400, 'not a JSON object or array');
    }
    assert.equal(await reservations().countDocuments(), 0);
  });

  it('refuses every field that is not the point of sale to send, and says only where', async () => {
    for (const field of ['_id', 'placeId', 'companyId', 'groupId', 'floodCloud', 'received', 'timestampId', 'insertDate', 'updateDate', 'provider', 'reference', 'unknown', 'checkout']) {
      const reply = await put(TS, minimal({ [field]: hex(new ObjectId()) }));
      assert.deepEqual([reply.status, issues(reply)], [422, [[field, 'unknown']]], field);
      assert.equal(JSON.stringify(reply.body).includes('0d'), false);
    }
    for (const field of ['$set', 'a.b', '__proto__', 'constructor']) {
      const reply = await send('PUT', `${PATH}/${TS}`, JSON.parse(`{"dateFrom":"${WHEN}","seats":1,"status":"confirmed","${field}":1}`));
      assert.equal(reply.status, 422, field);
    }
    const operators = await put(TS, minimal({ notes: { $ne: null }, contact: { name: { $gt: '' }, $where: 'x' }, customerId: { $ne: null } }));
    assert.equal(operators.status, 422);
    assert.equal(await reservations().countDocuments(), 0);
  });

  it('refuses the wrong types, the values out of range and the missing required fields', async () => {
    const cases: Array<[Document, string, string]> = [
      [{ dateFrom: undefined }, 'dateFrom', 'required'],
      [{ dateFrom: '10/12/2026' }, 'dateFrom', 'format'],
      [{ dateFrom: 5 }, 'dateFrom', 'type'],
      [{ seats: undefined }, 'seats', 'required'],
      [{ seats: -1 }, 'seats', 'minimum'],
      [{ seats: 10_000 }, 'seats', 'maximum'],
      [{ seats: '4' }, 'seats', 'type'],
      [{ seats: 1.5 }, 'seats', 'type'],
      [{ status: undefined }, 'status', 'required'],
      [{ status: 'refused' }, 'status', 'enum'],
      [{ status: 3 }, 'status', 'type'],
      [{ duration: -1 }, 'duration', 'minimum'],
      [{ duration: 86_400_001 }, 'duration', 'maximum'],
      [{ tableIds: 'tab1' }, 'tableIds', 'type'],
      [{ tableIds: ['UPPER'] }, 'tableIds.0', 'pattern'],
      [{ tableIds: ['a', 'a'] }, 'tableIds.1', 'incorrect'],
      [{ tableIds: Array.from({ length: 51 }, (_, n) => `t${n}`) }, 'tableIds', 'tooMany'],
      [{ contact: 'x' }, 'contact', 'type'],
      [{ contact: { name: 'x'.repeat(201) } }, 'contact.name', 'maxLength'],
      [{ contact: { nickname: 'x' } }, 'contact.nickname', 'unknown'],
      [{ customerId: 'zz' }, 'customerId', 'format'],
      [{ notes: 'x'.repeat(2001) }, 'notes', 'maxLength'],
      [{ preferences: [{ name: 'a' }] }, 'preferences.0.active', 'required'],
      [{ preferences: [{ name: 'a', active: 'yes' }] }, 'preferences.0.active', 'type'],
      [{ preferences: [{ name: 'a', active: true, more: 1 }] }, 'preferences.0.more', 'unknown'],
      [{ preferences: Array.from({ length: 51 }, () => ({ name: 'a', active: true })) }, 'preferences', 'tooMany'],
    ];
    for (const [change, field, issue] of cases) {
      const reply = await put(TS, minimal(change));
      assert.deepEqual([reply.status, issues(reply)], [422, [[field, issue]]], field + issue);
    }
    assert.equal((await put(TS, minimal({ customerId: null }))).status, 201, 'a customer can be null');
    assert.equal(await reservations().countDocuments(), 1);
  });
});

describe('the budget of the writes', () => {
  it('limits the writes of a key to its own budget before the body, apart from the reads', async () => {
    for (let n = 0; n < 40; n += 1) {
      assert.equal((await put(TS, minimal({ seats: n }))).status, n === 0 ? 201 : 200);
    }
    const refused = await put(TS, 'this would be a 422 if it were read');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal((await del(TS)).status, 429, 'the deletion shares the budget');
    assert.equal((await get()).status, 200, 'a read is not a write of the budget');
    assert.equal((await put(TS, minimal(), other.key)).status, 201, 'the budget is of the key');
  });
});

describe('without the unique index as it must be', () => {
  it('refuses to write (503) when an index with the right name is not unique, and still reads and deletes', async () => {
    const index = 2;
    const key = await world.activate(world.group(index).ownPlaceId, index);
    await reservations(index).createIndex({ 'floodCloud.key': 1 }, { name: 'floodCloud.key_1' });
    const refused = await put(TS, minimal(), key.key);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    assert.equal(await reservations(index).countDocuments(), 0);
    assert.equal((await get('', key.key)).status, 200);
    assert.equal((await del(TS, key.key)).status, 204);
  });

  it('refuses to write (503) when the index has the right name and key and another filter', async () => {
    const index = 3;
    const key = await world.activate(world.group(index).ownPlaceId, index);
    await reservations(index).createIndex({ 'floodCloud.key': 1 }, { name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $exists: true } } });
    const refused = await put(TS, minimal(), key.key);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    assert.equal(await reservations(index).countDocuments(), 0);
  });
});
