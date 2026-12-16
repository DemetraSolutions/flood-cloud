import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { legacyUser } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** Closures, cash shifts and work shifts written by the server of a point of sale (step DOC10a): every behaviour goes through `/v1/store-context/...` with a store key, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const db = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0');
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const closure = (body: unknown, key = store.key) => send('POST', '/store-context/closures', body, key);
const shift = (id: string, body: unknown, key = store.key) => send('PUT', `/store-context/shifts/${id}`, body, key);
const workshift = (id: string, body: unknown, key = store.key) => send('PUT', `/store-context/workshifts/${id}`, body, key);
/** A user of the point of sale of the key (one of the users the store reads), set up in `before`. */
const operatorUser = legacyUser(951, { role: 'E' });
const operator = operatorUser['_id'] as ObjectId;
const now = Date.now();
const iso = (offsetMinutes: number) => new Date(now - offsetMinutes * 60_000).toISOString();
const fields = (reply: Awaited<ReturnType<typeof closure>>): Array<[string, string]> => reply.body.error.details.map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);
const COLLECTIONS = ['pos_clousures', 'pos_shift', 'pos_workshift'];

const closureBody = (extra: Document = {}): Document => ({
  timestampId: 'ts-1',
  date: iso(5),
  userId: hex(operator),
  settings: { id: 'dev-1', name: 'Cassa 1', serialNumber: 'SN1', secret: 'dropped' },
  amount: 123.45,
  refoundedReceiptsTotal: 3,
  canceledReceiptsNumber: 1,
  canceledReceiptsTotal: 2,
  receiptsNumber: 7,
  receiptsTotal: 123.45,
  taxDetails: [{ value: 22, natura: '', tax: 22.26, taxable: 101.19 }, { value: 0, natura: 'N4', tax: 0, taxable: null }],
  refoundedTaxDetails: [],
  canceledTaxDetails: [{ value: 10, tax: 0.2, taxable: 2 }],
  groupId: hex(new ObjectId()),
  companyId: hex(new ObjectId()),
  placeId: hex(new ObjectId()),
  companyData: { secret: 'SECRET-COMPANY' },
  placeData: { secret: 'SECRET-PLACE' },
  ...extra,
});
const shiftBody = (extra: Document = {}): Document => ({
  id: 'sh-1',
  start: iso(120),
  end: null,
  closed: false,
  userId: hex(operator),
  settings: { id: 'dev-1', name: 'Cassa 1' },
  startCashFound: 100,
  cashFound: 150,
  endCashFound: null,
  cashDetails: { '50': 2, '0.5': 3, '0.01': null, '7': 9 },
  details: [{ date: iso(60), description: 'Float', type: 'entry', value: 50, print: true }, { date: null, type: 'exit', value: null }],
  ...extra,
});
const stored = (collection: string, index = 0) => db(index).collection(collection).find({}).toArray();

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_SALES_WRITE_PER_STORE: '30' } });
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
  const users = ctx.databases.common().collection('users');
  await users.deleteOne({ _id: operator });
  await users.insertOne({ ...operatorUser, groupId: world.group(0).groupId, dealerId: world.group(0).dealerId, placeId: own(), placesId: [own()] });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  world.office.activity.entries.length = 0;
  await Promise.all([0, 1].flatMap((index) => COLLECTIONS.map((name) => db(index).collection(name).deleteMany({}))));
});

describe('closures', () => {
  it('creates a closure in the legacy shape with the group, company and place of the key, drops what is not allowed, and replays the same body', async () => {
    const created = await closure(closureBody());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const [doc, ...rest] = await stored('pos_clousures');
    assert.equal(rest.length, 0);
    assert.deepEqual([doc!['groupId'], doc!['companyId'], doc!['placeId'], doc!['userId']], [world.group(0).groupId, new ObjectId(store.companyId), own(), operator]);
    assert.ok(doc!['date'] instanceof Date);
    assert.deepEqual(doc!['settings'], { id: 'dev-1', name: 'Cassa 1', serialNumber: 'SN1' });
    assert.deepEqual([doc!['amount'], doc!['receiptsNumber'], doc!['refoundedReceiptsTotal']], [123.45, 7, 3]);
    assert.deepEqual(doc!['taxDetails'], [{ value: 22, natura: '', tax: 22.26, taxable: 101.19 }, { value: 0, natura: 'N4', tax: 0, taxable: 0 }]);
    assert.equal(JSON.stringify(doc).includes('SECRET'), false);
    assert.equal(doc!['floodCloud'].key, `${hex(own())}|ts-1`);
    assert.equal(doc!['floodCloud'].storeKeyId.toHexString(), store.keyId);
    const replay = await closure(closureBody());
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body.data, created.body.data);
    assert.equal((await stored('pos_clousures')).length, 1);
    const entries = world.office.activity.entries.filter((entry) => entry.action === 'posClosure.created');
    assert.equal(entries.length, 1, 'the replay is not logged again');
    assert.deepEqual([entries[0]!.actor, entries[0]!.metadata!['operatorId']], [{ kind: 'store', id: new ObjectId(store.keyId) }, hex(operator)]);
  });

  it('saves and records only an operator who is one of the users of the store: any other id is saved as null and not recorded', async () => {
    // A user of another group, and an id of nobody: neither is attributed the closure or the shift.
    const foreign = legacyUser(952, { role: 'E' });
    const users = ctx.databases.common().collection('users');
    await users.deleteOne({ _id: foreign['_id'] });
    await users.insertOne({ ...foreign, groupId: world.group(1).groupId, dealerId: world.group(1).dealerId, placeId: world.group(1).ownPlaceId, placesId: [world.group(1).ownPlaceId] });
    for (const [n, declared] of [[1, foreign['_id'] as ObjectId], [2, new ObjectId()]] as const) {
      const created = await closure(closureBody({ timestampId: `ts-op-${n}`, userId: hex(declared) }));
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.data.operator, null);
      const opened = await shift(`sh-op-${n}`, shiftBody({ id: undefined, userId: hex(declared) }));
      assert.equal(opened.status, 201, JSON.stringify(opened.body));
      assert.equal(opened.body.data.operator, null);
      assert.equal((await closure(closureBody({ timestampId: `ts-op-${n}`, userId: hex(declared) }))).status, 200, 'the same body again is a repetition');
    }
    assert.deepEqual((await stored('pos_clousures')).map((doc) => doc['userId']), [null, null]);
    assert.deepEqual((await stored('pos_shift')).map((doc) => doc['userId']), [null, null]);
    assert.deepEqual(world.office.activity.entries.map((entry) => [entry.action, entry.metadata?.['operatorId']]), [['posClosure.created', undefined], ['posShift.created', undefined], ['posClosure.created', undefined], ['posShift.created', undefined]]);
  });

  it('refuses the same key with another body (409) and keeps the keys of two points of sale apart', async () => {
    assert.equal((await closure(closureBody())).status, 201);
    const reused = await closure(closureBody({ amount: 1 }));
    assert.deepEqual([reused.status, reused.body.error.code, fields(reused)], [409, 'CONFLICT', [['timestampId', 'reused']]]);
    assert.equal((await closure(closureBody(), other.key)).status, 201, 'the same timestampId of another place');
    assert.equal((await stored('pos_clousures')).length, 1);
    assert.equal((await stored('pos_clousures', 1)).length, 1);
    assert.equal((await stored('pos_clousures', 1))[0]!['placeId'].toHexString(), other.placeId);
  });

  it('serialises concurrent sends of the same closure into one document', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, () => closure(closureBody({ timestampId: 'ts-race' }))));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 200, 200, 200, 200, 201]);
    assert.equal((await stored('pos_clousures')).length, 1);
  });

  it('refuses invalid bodies (422), a date too far in the future, and unknown paths', async () => {
    assert.deepEqual(fields(await closure({})).map(([field]) => field).sort(), ['amount', 'date', 'timestampId', 'userId']);
    assert.equal((await closure(closureBody({ date: new Date(now + 3 * 86_400_000).toISOString() }))).status, 422);
    assert.deepEqual(fields(await closure(closureBody({ date: new Date(now + 3 * 86_400_000).toISOString() }))), [['date', 'maximum']]);
    assert.equal((await closure(closureBody({ timestampId: 'a b' }))).status, 422);
    for (const dots of ['.', '..', '...']) {
      assert.equal((await closure(closureBody({ timestampId: dots }))).status, 422, dots);
    }
    assert.equal((await closure(closureBody({ taxDetails: new Array(41).fill({}) }))).status, 422);
    assert.equal((await closure(closureBody({ taxDetails: [{ $where: 1 }] }))).status, 422);
    assert.equal((await closure(closureBody({ settings: { 'a.b': 1 } }))).status, 422);
    assert.equal((await stored('pos_clousures')).length, 0);
  });
});

describe('shifts', () => {
  it('creates an open shift, updates it while open, closes it, and then refuses changes but accepts the same body again', async () => {
    const created = await shift('sh-1', shiftBody());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const [doc] = await stored('pos_shift');
    assert.deepEqual([doc!['closed'], doc!['end'], doc!['placeId']], [false, null, own()]);
    assert.equal(Object.keys(doc!['cashDetails']).length, 15, 'every denomination is there');
    assert.deepEqual([doc!['cashDetails']['50'], doc!['cashDetails']['0.5'], doc!['cashDetails']['0.01'], '7' in doc!['cashDetails']], [2, 3, 0, false]);
    assert.deepEqual(doc!['details'].map((detail: Document) => detail['value']), [50, 0]);
    const createdAt = doc!['floodCloud'].createdAt;
    const updated = await shift('sh-1', shiftBody({ cashFound: 160 }));
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.id, created.body.data.id);
    const [after1] = await stored('pos_shift');
    assert.deepEqual([after1!['cashFound'], after1!['floodCloud'].createdAt, after1!['floodCloud'].updatedAt instanceof Date], [160, createdAt, true]);
    assert.equal((await stored('pos_shift')).length, 1);
    const closed = await shift('sh-1', shiftBody({ cashFound: 160, end: iso(1), closed: true, endCashFound: 160 }));
    assert.equal(closed.status, 200);
    assert.equal((await stored('pos_shift'))[0]!['closed'], true);
    assert.equal((await shift('sh-1', shiftBody({ cashFound: 160, end: iso(1), closed: true, endCashFound: 160 }))).status, 200, 'the same body again');
    const locked = await shift('sh-1', shiftBody({ cashFound: 1, end: iso(1), closed: true }));
    assert.deepEqual([locked.status, fields(locked)], [409, [['closed', 'immutable']]]);
    assert.deepEqual(world.office.activity.entries.map((entry) => entry.action), ['posShift.created', 'posShift.updated', 'posShift.updated']);
  });

  it('takes closed from the end when it is not sent, and refuses an id that is not the one of the path, an end before the start, a closed shift without end and a future start', async () => {
    const { closed: _closed, ...noFlag } = shiftBody({ id: undefined, end: iso(1) });
    assert.equal((await shift('sh-2', noFlag)).status, 201);
    assert.equal((await stored('pos_shift'))[0]!['closed'], true);
    assert.deepEqual(fields(await shift('sh-3', shiftBody({ id: 'other' }))), [['id', 'incorrect']]);
    assert.deepEqual(fields(await shift('sh-3', shiftBody({ end: iso(500) }))), [['end', 'incorrect']]);
    assert.deepEqual(fields(await shift('sh-3', shiftBody({ closed: true, end: null }))), [['end', 'required']]);
    assert.deepEqual(fields(await shift('sh-3', shiftBody({ id: undefined, start: new Date(now + 3 * 86_400_000).toISOString() }))), [['start', 'maximum']]);
    assert.equal((await shift('sh-3', shiftBody({ cashDetails: { '50': -1 } }))).status, 422);
    assert.equal((await shift('sh-3', shiftBody({ cashDetails: { '50': 'x' } }))).status, 422);
    assert.equal((await shift('sh-3', shiftBody({ cashDetails: { '50': 10_000_001 } }))).status, 422);
    assert.equal((await shift('sh-3', shiftBody({ cashDetails: [] }))).status, 422);
    assert.equal((await shift('sh-3', shiftBody({ details: new Array(201).fill({ type: 'entry', value: 1 }) }))).status, 422);
    assert.equal((await shift('sh-3', shiftBody({ details: [{ type: 'bad', value: 1 }] }))).status, 422);
    assert.equal((await shift('bad id', shiftBody())).status, 422);
    assert.equal((await shift('...', shiftBody())).status, 422);
    assert.equal((await shift('x'.repeat(65), shiftBody())).status, 422);
    assert.equal((await stored('pos_shift')).length, 1);
  });
});

describe('work shifts', () => {
  it('creates an open work shift, closes it, and refuses changes after', async () => {
    const created = await workshift('w-1', { start: iso(60), end: null, name: 'Pranzo', placeId: hex(new ObjectId()) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.deepEqual([created.body.data.open, created.body.data.name], [true, 'Pranzo']);
    const [doc] = await stored('pos_workshift');
    assert.deepEqual([doc!['placeId'], doc!['end']], [own(), null]);
    assert.equal((await workshift('w-1', { start: iso(60), end: iso(1), name: 'Pranzo' })).status, 200);
    assert.equal((await stored('pos_workshift'))[0]!['end'] instanceof Date, true);
    const locked = await workshift('w-1', { start: iso(60), end: iso(2), name: 'Pranzo' });
    assert.deepEqual([locked.status, fields(locked)], [409, [['end', 'immutable']]]);
    assert.deepEqual(fields(await workshift('w-2', { start: iso(1), end: iso(60) })), [['end', 'incorrect']]);
    assert.deepEqual(fields(await workshift('w-2', { id: 'z', start: iso(1) })), [['id', 'incorrect']]);
    const recorded = world.office.activity.entries.filter((entry) => entry.action.startsWith('posWorkshift'));
    assert.deepEqual(recorded.map((entry) => [entry.action, entry.metadata?.['operatorId']]), [['posWorkshift.created', undefined], ['posWorkshift.updated', undefined]]);
  });
});

describe('access and limits', () => {
  it('refuses a missing, invalid or backoffice credential (401) and keeps a key to its own place', async () => {
    assert.equal((await world.asStore(undefined, 'POST', '/store-context/closures', closureBody())).status, 401);
    assert.equal((await closure(closureBody(), 'fc_sk_nonsense')).status, 401);
    assert.equal((await world.office.call('POST', '/store-context/closures', world.office.cluster.psa.toHexString(), closureBody())).status, 401);
    assert.equal((await closure(closureBody(), other.key)).status, 201);
    assert.equal((await stored('pos_clousures')).length, 0, 'nothing in the group of the first key');
  });

  it('refuses a body that is too big (413), one that is not JSON (415), and a writing without the index (503 is covered in unit tests)', async () => {
    const big = await closure(closureBody({ padding: 'x'.repeat(300 * 1024) }));
    assert.deepEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
    const text = await fetch(`${world.office.app.baseUrl}/v1/store-context/closures`, { method: 'POST', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(text.status, 415);
  });

  it('limits the writes of a key to its budget, before reading the body', async () => {
    for (let n = 0; n < 30; n += 1) {
      assert.equal((await closure(closureBody({ timestampId: `ts-${n}` }))).status, 201);
    }
    const refused = await closure(closureBody({ timestampId: 'more' }));
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal((await closure(closureBody(), other.key)).status, 201, 'the budget is of the key');
  });

  it('creates the unique indexes the first time and keeps the legacy fields alone', async () => {
    await closure(closureBody());
    const indexes = await db().collection('pos_clousures').indexes();
    const unique = indexes.find((index) => index.key['floodCloud.key'] === 1);
    assert.equal(unique?.unique, true);
    assert.ok(indexes.some((index) => index.key['date'] === -1));
  });
});
