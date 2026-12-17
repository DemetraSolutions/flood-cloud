import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createTableQrKeysRepository } from '../../src/modules/table-qr/table-qr.keys.repository.ts';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';
import { randomBytes } from 'node:crypto';
import type { TableQrConfig } from '../../src/config.ts';
import { openTableQrSecret } from '../../src/modules/table-qr/table-qr.cipher.ts';
import { dynamicKeyOf, parseCode } from '../../src/modules/table-qr/table-qr.rule.ts';
import { Secret } from '../../src/shared/security/secret.ts';

const KEK = randomBytes(32).toString('base64url');
const qrConfig: TableQrConfig = { kek: { id: 'test-kek', key: new Secret(KEK) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };

/** The QR codes of the tables (step PG2): the backoffice routes, the read of the till and the events, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const other = () => g().otherPlaceId;
const psa = () => world.office.cluster.psa;
const keysOf = (placeId = own()) => ctx.databases.common().collection('tableQrKeys').find({ placeId }).sort({ createdAt: 1, _id: 1 }).toArray();
/** The copy of the places in the common database: what the QR codes read of a place. */
const placesOf = (_index = 0) => ctx.databases.common().collection('places');
const events = () => ctx.databases.group(g().groupId, 'cluster0').collection('store_events').find({ placeId: own() }).sort({ seq: 1 }).toArray();
const base = (placeId = own(), index = 0) => `/groups/${hex(g(index).groupId)}/places/${hex(placeId)}/table-qr`;
const call = (actor: ObjectId, method: string, path: string, body?: unknown) => world.as.call(actor, method, path, body);
const create = (actor = g().sa, placeId = own()) => call(actor, 'POST', `${base(placeId)}/key`, {});
const rotate = (actor = g().sa, password: unknown = TEST_PASSWORD) => call(actor, 'POST', `${base()}/key/rotation`, { password });
const list = (query = '', actor = g().sa, placeId = own()) => call(actor, 'GET', `${base(placeId)}/tables${query}`);
const regenerate = (tableId: string, actor = g().sa) => call(actor, 'POST', `${base()}/tables/${tableId}/regeneration`, {});
const fetchStore = (query = '', key = store.key) => world.asStore(key, 'GET', `/store-context/table-qr${query}`);
const codeOf = (url: string): string => url.slice(url.lastIndexOf('/') + 1);

/** The configuration of the place the codes read: Flood Pay and the payment by QR code on, two rooms. */
async function configure(type: 'static' | 'dynamic' = 'static', extra: Document = {}): Promise<void> {
  await placesOf().updateOne(
    { _id: own() },
    {
      $set: {
        'integrations.floodPay': { status: true, qrCodePayment: { status: true, type } },
        rooms: [
          { id: 'room1', name: 'Sala', tables: [{ id: 't1', name: '1' }, { id: 't2', name: '2' }] },
          { id: 'room2', name: 'Terrazza', tables: [{ id: 't3', name: '3' }] },
        ],
        trash: false,
        ...extra,
      },
    },
  );
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER: '30', TABLE_QR_KEK: KEK } });
  store = await world.activate(own());
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await ctx.databases.common().collection('tableQrKeys').deleteMany({});
  await ctx.databases.common().collection('groups').updateMany({ _id: { $in: [g(0).groupId, g(1).groupId] } }, { $set: { 'settings.rooms': true, status: true, trash: false } });
  await ctx.databases.group(g().groupId, 'cluster0').collection('store_events').deleteMany({});
  await configure();
  world.office.activity.entries.length = 0;
});

describe('the key of the QR codes of a place', () => {
  it('is made once: 201 the first time, 200 and the same key after, and it shows neither its identifier nor its secret', async () => {
    const first = await create();
    assert.equal(first.status, 201);
    assert.deepEqual(Object.keys(first.body.data).sort(), ['createdAt', 'keyState', 'rotatedAt']);
    assert.deepEqual([first.body.data.keyState, first.body.data.rotatedAt], ['ready', null]);
    const second = await create(psa());
    assert.equal(second.status, 200);
    assert.equal(second.body.data.createdAt, first.body.data.createdAt);
    const [stored, ...rest] = await keysOf();
    assert.equal(rest.length, 0);
    assert.deepEqual([stored!['status'], stored!['groupId'], stored!['revokedAt']], ['active', g().groupId, null]);
    assert.match(stored!['kid'], /^[A-Za-z0-9_-]{11}$/);
    assert.deepEqual([stored!['secret'].v, stored!['secret'].kekId, Object.keys(stored!['secret']).sort()], [1, 'test-kek', ['data', 'iv', 'kekId', 'tag', 'v']]);
    for (const text of [JSON.stringify(first.body), JSON.stringify(second.body)]) {
      assert.equal(text.includes(stored!['kid']), false);
      assert.equal(text.includes(stored!['secret'].data), false);
    }
    const created = world.office.activity.entries.filter((entry) => entry.action === 'tableQrKey.created');
    assert.equal(created.length, 1);
    assert.deepEqual([created[0]!.category, created[0]!.metadata], ['security', { placeId: hex(own()), kid: stored!['kid'] }]);
    assert.equal(JSON.stringify(created[0]).includes(stored!['secret'].data), false);
  });

  it('is made once even when several requests arrive together', async () => {
    const replies = await Promise.all([1, 2, 3, 4, 5, 6].map(() => create()));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 200, 200, 200, 200, 201]);
    assert.equal((await keysOf()).length, 1);
  });

  it('is for the PSA, the dealer and the group administrator, and for nobody else, and only inside the perimeter', async () => {
    for (const actor of [g().ca, g().pa]) {
      const reply = await create(actor);
      assert.deepEqual([reply.status, reply.body.error.code], [403, 'FORBIDDEN']);
    }
    assert.equal((await create(g(1).sa)).status, 404);
    assert.equal((await create(g(2).sa, own())).status, 404);
    assert.equal((await call(g().sa, 'POST', `${base(own(), 1)}/key`, {})).status, 404);
    assert.equal((await create(world.office.cluster.dealerB)).status, 404);
    assert.equal((await create(world.office.cluster.dealerA)).status, 201);
    assert.equal((await world.office.call('POST', `${base()}/key`, undefined, {})).status, 401);
    assert.equal((await keysOf()).length, 1);
  });

  it('is 404 for a place that does not exist, is in the trash or is not one of the group, and 403 without the feature', async () => {
    assert.equal((await create(g().sa, new ObjectId())).status, 404);
    assert.equal((await create(g().sa, g(1).ownPlaceId)).status, 404);
    await configure('static', { trash: true });
    assert.equal((await create()).status, 404);
    await configure();
    await ctx.databases.common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.rooms': false } });
    assert.deepEqual([(await create()).status, (await create()).body.error.code], [403, 'FEATURE_DISABLED']);
    assert.equal((await keysOf()).length, 0);
  });

  it('is refused with 422 for a place that is not an id or a body that is not empty-object shaped', async () => {
    assert.equal((await call(g().sa, 'POST', `/groups/${hex(g().groupId)}/places/nope/table-qr/key`, {})).status, 422);
    assert.equal((await call(g().sa, 'POST', `${base()}/tables/${'x'.repeat(65)}/regeneration`, {})).status, 422);
    assert.equal((await call(g().sa, 'POST', `${base()}/tables/a.b/regeneration`, {})).status, 422);
  });
});

describe('the list of the fixed codes', () => {
  it('has no code before the key, and the fixed code of every table after it, valid for the base URL', async () => {
    const before = await list();
    assert.equal(before.status, 200);
    assert.equal(before.headers.get('cache-control'), 'no-store');
    assert.deepEqual([before.body.data.mode, before.body.data.enabled, before.body.data.keyState, before.body.data.tables.map((row: Document) => row['url'])], ['static', true, 'missing', [null, null, null]]);
    await create();
    const reply = await list();
    const { tables } = reply.body.data;
    assert.deepEqual(tables.map((row: Document) => [row['roomId'], row['roomName'], row['tableId'], row['tableName']]), [['room1', 'Sala', 't1', '1'], ['room1', 'Sala', 't2', '2'], ['room2', 'Terrazza', 't3', '3']]);
    const [stored] = await keysOf();
    for (const row of tables) {
      assert.match(row.url, /^https:\/\/pay\.example\.test\/t\/[A-Za-z0-9_-]{34}$/);
      assert.equal(parseCode(codeOf(row.url))!.kid.toString('base64url'), stored!['kid']);
    }
    assert.equal(new Set(tables.map((row: Document) => row['url'])).size, 3);
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    assert.equal(JSON.stringify(reply.body).includes('"kid"'), false);
    assert.equal(JSON.stringify(reply.body).includes(stored!['secret'].data), false);
  });

  it('pages by position, by room and by size, and refuses what it does not know', async () => {
    await create();
    const first = await list('?limit=2');
    assert.deepEqual([first.body.data.tables.length, first.body.page], [2, { limit: 2, next: '2' }]);
    const second = await list(`?limit=2&cursor=${first.body.page.next as string}`);
    assert.deepEqual([second.body.data.tables.map((row: Document) => row['tableId']), second.body.page.next], [['t3'], null]);
    assert.deepEqual((await list('?roomId=room2')).body.data.tables.map((row: Document) => row['tableId']), ['t3']);
    assert.deepEqual((await list('?roomId=nope')).body.data.tables, []);
    for (const query of ['?limit=0', '?limit=201', '?cursor=0', '?cursor=x', '?roomId=a.b', '?other=1']) {
      assert.equal((await list(query)).status, 422, query);
    }
  });

  it('is empty in the dynamic mode, where the codes are made by the till, and tells whether the payment by QR code is on', async () => {
    await create();
    await configure('dynamic');
    const dynamic = await list();
    assert.deepEqual([dynamic.body.data.mode, dynamic.body.data.tables, dynamic.body.data.keyState], ['dynamic', [], 'ready']);
    await placesOf().updateOne({ _id: own() }, { $set: { 'integrations.floodPay.qrCodePayment.status': false } });
    assert.equal((await list()).body.data.enabled, false);
    await placesOf().updateOne({ _id: own() }, { $set: { 'integrations.floodPay.status': false, 'integrations.floodPay.qrCodePayment.status': true } });
    assert.equal((await list()).body.data.enabled, false);
  });

  it('is for who works in the group inside the perimeter, and never across groups or places', async () => {
    await create();
    for (const actor of [psa(), g().sa, g().ca, g().pa, world.office.cluster.dealerA]) {
      assert.equal((await list('', actor)).status, 200);
    }
    assert.equal((await list('', g().ca, other())).status, 404);
    assert.equal((await list('', g().pa, other())).status, 404);
    assert.equal((await list('', g(1).sa)).status, 404);
    assert.equal((await list('', world.office.cluster.dealerB)).status, 404);
    assert.equal((await world.office.call('GET', `${base()}/tables`, undefined)).status, 401);
  });

  it('answers 429 over the limit of the administration of the keys', async () => {
    const statuses: number[] = [];
    let limited: Awaited<ReturnType<typeof create>> | undefined;
    for (let index = 0; index < 40 && limited === undefined; index += 1) {
      const reply = await create();
      statuses.push(reply.status);
      limited = reply.status === 429 ? reply : undefined;
    }
    assert.ok(limited !== undefined && statuses.length === 31, statuses.join());
    assert.equal(limited.body.error.code, 'RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
  });
});

describe('the reading of a place that is not as the till writes it', () => {
  it('uses only the rooms and the tables that have a usable id, at most a thousand tables, and reads a place without Flood Pay as off', async () => {
    await create();
    const many = Array.from({ length: 1100 }, (_, index) => ({ id: `m${String(index)}`, name: index % 2 === 0 ? 5 : `T${String(index)}` }));
    await placesOf().updateOne({ _id: own() }, { $set: { rooms: ['junk', null, { id: 'bad id', tables: [{ id: 'x' }] }, { id: 'r1', name: 5, tables: [7, null, { id: 'a.b' }, { id: 'ok', name: null }, ...many] }, { id: 'r2', tables: 'no' }] } });
    const rows = (await list('?limit=200&cursor=1')).body.data.tables as Document[];
    assert.deepEqual([rows[0]!['tableId'], rows[0]!['tableName'], rows[0]!['roomName']], ['m0', '', '']);
    const last = await list('?limit=200&cursor=900');
    assert.deepEqual([last.body.data.tables.length, last.body.page.next], [100, null]);
    assert.deepEqual((await list('?roomId=r2')).body.data.tables, []);
    for (const floodPay of [undefined, {}, { status: true }, { status: true, qrCodePayment: {} }, { status: true, qrCodePayment: { status: true, type: 'other' } }]) {
      await placesOf().updateOne({ _id: own() }, floodPay === undefined ? { $unset: { integrations: '' } } : { $set: { integrations: { floodPay } } });
      const reply = await list();
      assert.deepEqual([reply.status, reply.body.data.mode, reply.body.data.enabled], [200, 'static', JSON.stringify(floodPay) === JSON.stringify({ status: true, qrCodePayment: { status: true, type: 'other' } })]);
    }
  });
});

describe('the reprint of a table', () => {
  it('changes the fixed code of that table and of no other, tells the till and writes the audit', async () => {
    await create();
    const before = new Map((await list()).body.data.tables.map((row: Document) => [row['tableId'], row['url']]));
    const reply = await regenerate('t2');
    assert.equal(reply.status, 200);
    assert.deepEqual(Object.keys(reply.body.data).sort(), ['storeNotified', 'url']);
    assert.equal(reply.body.data.storeNotified, true);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const after = new Map((await list()).body.data.tables.map((row: Document) => [row['tableId'], row['url']]));
    assert.deepEqual([after.get('t1'), after.get('t3')], [before.get('t1'), before.get('t3')]);
    assert.notEqual(after.get('t2'), before.get('t2'));
    assert.equal(after.get('t2'), reply.body.data.url);
    const second = await regenerate('t2');
    assert.notEqual(second.body.data.url, reply.body.data.url);
    const [stored] = await keysOf();
    assert.deepEqual(stored!['gens'], { t2: 2 });
    assert.deepEqual((await events()).map((event) => [event['seq'], event['type'], event['resourceKind'], event['resourceId']]), [[1, 'tableQr.tableRegenerated', 'tableQr', own()], [2, 'tableQr.tableRegenerated', 'tableQr', own()]]);
    const audit = world.office.activity.entries.filter((entry) => entry.action === 'tableQr.tableRegenerated');
    assert.deepEqual(audit.map((entry) => entry.metadata), [{ placeId: hex(own()), kid: stored!['kid'], tableId: 't2', gen: 1, storeNotified: true }, { placeId: hex(own()), kid: stored!['kid'], tableId: 't2', gen: 2, storeNotified: true }]);
  });

  it('is 404 for a table that is not the place\'s and for a place without a key, 409 in the dynamic mode and when the key holds the most tables', async () => {
    assert.equal((await regenerate('t1')).status, 404);
    await create();
    assert.equal((await regenerate('nope')).status, 404);
    const gens = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`z${String(index)}`, 1]));
    await ctx.databases.common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { gens } });
    const full = await regenerate('t1');
    assert.deepEqual([full.status, full.body.error.code], [409, 'CONFLICT']);
    await ctx.databases.common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { gens: {} } });
    assert.equal((await regenerate('t1')).status, 200);
    await configure('dynamic');
    const dynamic = await regenerate('t1');
    assert.deepEqual([dynamic.status, dynamic.body.error.code], [409, 'CONFLICT']);
    assert.equal((await events()).length, 1);
  });

  it('is for the PSA, the dealer and the group administrator only', async () => {
    await create();
    for (const actor of [g().ca, g().pa]) {
      assert.equal((await regenerate('t1', actor)).status, 403);
    }
    assert.equal((await regenerate('t1', g(1).sa)).status, 404);
    assert.equal((await regenerate('t1', psa())).status, 200);
    assert.equal((await keysOf()).length, 1);
  });

  it('keeps the code of a table that a gone key cannot reprint: 404 once the key was revoked behind its back', async () => {
    await create();
    await ctx.databases.common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { status: 'revoked' } });
    assert.equal((await regenerate('t1')).status, 404);
  });
});

describe('the rotation of the key', () => {
  it('asks the password again, revokes the old key for good, makes another one, tells the till and writes the audit', async () => {
    await create();
    const before = (await list()).body.data.tables.map((row: Document) => row['url']);
    const [old] = await keysOf();
    for (const password of ['wrong-password', '', 5]) {
      const refused = await rotate(g().sa, password);
      assert.ok([403, 422].includes(refused.status), `${String(password)} ${String(refused.status)} ${JSON.stringify(refused.body)}`);
    }
    assert.equal((await call(g().sa, 'POST', `${base()}/key/rotation`, {})).status, 422);
    assert.equal((await keysOf()).length, 1);
    const reply = await rotate();
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.body.data.keyState, reply.body.data.storeNotified, typeof reply.body.data.rotatedAt], ['ready', true, 'string']);
    const all = await keysOf();
    const stored = [all.find((key) => key['status'] === 'revoked')!, all.find((key) => key['status'] === 'active')!];
    assert.equal(all.length, 2);
    assert.notEqual(stored[1]!['kid'], old!['kid']);
    assert.deepEqual([stored[0]!['revokedAt'] instanceof Date, stored[0]!['revokedBy'], stored[1]!['rotatedAt'] instanceof Date], [true, { kind: 'user', id: g().sa }, true]);
    const after = (await list()).body.data.tables.map((row: Document) => row['url']);
    assert.equal(after.some((url: string) => before.includes(url)), false);
    assert.deepEqual((await events()).map((event) => event['type']), ['tableQrKey.rotated']);
    const audit = world.office.activity.entries.find((entry) => entry.action === 'tableQrKey.rotated')!;
    assert.deepEqual(audit.metadata, { placeId: hex(own()), kid: stored[1]!['kid'], previousKid: old!['kid'], storeNotified: true });
    assert.equal(JSON.stringify(audit).includes(old!['secret'].data), false);
    assert.equal(JSON.stringify(reply.body).includes(stored[1]!['kid']), false);
  });

  it('is 404 for a place that has no key, 403 to who may not, 404 across groups', async () => {
    assert.equal((await rotate()).status, 404);
    await create();
    // The rotation makes every printed code useless: not for a dealer, nor for the roles below the group administrator.
    for (const actor of [g().ca, g().pa, world.office.cluster.dealerA]) {
      assert.equal((await rotate(actor)).status, 403);
    }
    assert.equal((await rotate(g(1).sa)).status, 404);
    assert.equal((await keysOf()).length, 1);
  });
});

describe('what the till reads', () => {
  it('is nothing while Flood Pay or the payment by QR code is off', async () => {
    for (const set of [{ 'integrations.floodPay.status': false }, { 'integrations.floodPay.qrCodePayment.status': false }]) {
      await placesOf().updateOne({ _id: own() }, { $set: set });
      const reply = await fetchStore();
      assert.deepEqual([reply.status, reply.body.data], [200, { mode: 'off' }]);
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      await configure();
    }
    assert.equal((await keysOf()).length, 0);
  });

  const makeStoreKey = () => world.asStore(store.key, 'POST', '/store-context/table-qr/key', {});

  it('is no key and no secret in the dynamic mode while the place has none: a read never makes one', async () => {
    await configure('dynamic');
    const reply = await fetchStore();
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reply.body.data, { mode: 'dynamic', keyMissing: true, baseUrl: 'https://pay.example.test/t' });
    assert.equal((await keysOf()).length, 0);
    assert.equal(world.office.activity.entries.some((entry) => entry.action === 'tableQrKey.created'), false);
  });

  it('is made by the till with POST /store-context/table-qr/key (201, then 200 and the same key) and read as the same secret afterwards', async () => {
    await configure('dynamic');
    const first = await makeStoreKey();
    assert.equal(first.status, 201);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(first.body.data).sort(), ['baseUrl', 'keyMissing', 'kid', 'mode', 'secret']);
    assert.deepEqual([first.body.data.mode, first.body.data.keyMissing, first.body.data.baseUrl], ['dynamic', false, 'https://pay.example.test/t']);
    assert.match(first.body.data.secret, /^[A-Za-z0-9_-]{43}$/);
    const [stored, ...rest] = await keysOf();
    assert.equal(rest.length, 0);
    // The till gets the derived key K_dyn, never the secret K of the place.
    const secret = openTableQrSecret(qrConfig, stored!['secret'], stored!['kid'], stored!['groupId'], stored!['placeId']);
    assert.notEqual(first.body.data.secret, secret.toString('base64url'));
    assert.equal(first.body.data.secret, dynamicKeyOf(secret).toString('base64url'));
    assert.equal(first.body.data.kid, stored!['kid']);
    assert.deepEqual(stored!['createdBy'], { kind: 'store', id: new ObjectId(store.keyId) });
    assert.ok(stored!['secretDelivered'] instanceof Date);
    const second = await makeStoreKey();
    assert.equal(second.status, 200);
    assert.deepEqual(second.body.data, first.body.data);
    const read = await fetchStore();
    assert.deepEqual(read.body.data, first.body.data);
    const fetched = world.office.activity.entries.filter((entry) => entry.action === 'store.tableQrKey.fetched');
    assert.deepEqual(fetched.map((entry) => entry.metadata), [{ placeId: hex(own()), kid: stored!['kid'], mode: 'dynamic', created: true }, { placeId: hex(own()), kid: stored!['kid'], mode: 'dynamic', created: false }, { placeId: hex(own()), kid: stored!['kid'], mode: 'dynamic', created: false }]);
    assert.deepEqual(world.office.activity.entries.filter((entry) => entry.action === 'tableQrKey.created').map((entry) => entry.actor.kind), ['store']);
    assert.equal(JSON.stringify(world.office.activity.entries).includes(first.body.data.secret), false);
    assert.equal(world.office.logEvents.some((event) => JSON.stringify(event).includes(first.body.data.secret)), false);
    // The date of the first delivery stays the first one.
    assert.equal(new Date((await keysOf())[0]!['secretDelivered']).getTime(), stored!['secretDelivered'].getTime());
    // Rotation gives the till another secret.
    await rotate();
    const third = await fetchStore();
    assert.deepEqual([third.body.data.keyMissing, third.body.data.secret === first.body.data.secret, third.body.data.kid === first.body.data.kid], [false, false, false]);
  });

  it('is refused to make the key unless the place is in the dynamic mode with the payment by QR code on, to a user and to nobody', async () => {
    const wrongMode = await makeStoreKey();
    assert.deepEqual([wrongMode.status, wrongMode.body.error.code, wrongMode.body.error.details], [409, 'CONFLICT', [{ field: 'mode', issue: 'incorrect' }]]);
    await placesOf().updateOne({ _id: own() }, { $set: { 'integrations.floodPay.qrCodePayment.status': false } });
    assert.equal((await makeStoreKey()).status, 409);
    await configure('dynamic');
    assert.equal((await world.asStore(undefined, 'POST', '/store-context/table-qr/key', {})).status, 401);
    assert.equal((await world.as.call(psa(), 'POST', '/store-context/table-qr/key', {})).body.error.code, 'FORBIDDEN');
    assert.equal((await keysOf()).length, 0);
  });

  it('keeps one key when the till asks twice at the same time', async () => {
    await configure('dynamic');
    const replies = await Promise.all([makeStoreKey(), makeStoreKey(), makeStoreKey()]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 200, 201]);
    assert.equal(new Set(replies.map((reply) => reply.body.data.kid)).size, 1);
    assert.equal((await keysOf()).length, 1);
  });

  it('advises a rotation only in the static mode of a place whose secret was given to a till', async () => {
    await configure('dynamic');
    await makeStoreKey();
    assert.equal((await list()).body.data.rotationAdvised, false);
    await configure('static');
    const advised = await list();
    assert.deepEqual([advised.body.data.mode, advised.body.data.rotationAdvised], ['static', true]);
    await rotate();
    assert.equal((await list()).body.data.rotationAdvised, false);
    await placesOf().updateOne({ _id: other() }, { $set: { 'integrations.floodPay': { status: true, qrCodePayment: { status: true, type: 'static' } }, rooms: [{ id: 'r', name: 'R', tables: [{ id: 'x', name: 'x' }] }], trash: false } });
    await create(g().sa, other());
    assert.equal((await list('', g().sa, other())).body.data.rotationAdvised, false);
  });

  it('is the fixed URLs in the static mode, paged, and never the secret, and makes no key', async () => {
    const missing = await fetchStore();
    assert.deepEqual([missing.status, missing.body.data.mode, missing.body.data.keyMissing, missing.body.data.tables.map((row: Document) => row['url'])], [200, 'static', true, [null, null, null]]);
    assert.equal((await keysOf()).length, 0);
    await create();
    const reply = await fetchStore('?limit=2');
    assert.deepEqual(Object.keys(reply.body.data).sort(), ['baseUrl', 'keyMissing', 'mode', 'tables']);
    assert.deepEqual(reply.body.page, { limit: 2, next: '2' });
    const backoffice = (await list('?limit=2')).body.data.tables;
    assert.deepEqual(reply.body.data.tables, backoffice);
    const [stored] = await keysOf();
    assert.equal(JSON.stringify(reply.body).includes(stored!['secret'].data), false);
    assert.equal(world.office.activity.entries.filter((entry) => entry.action === 'store.tableQrKey.fetched').length, 1);
    assert.deepEqual((await fetchStore('?roomId=room2')).body.data.tables.map((row: Document) => row['tableId']), ['t3']);
    assert.equal((await fetchStore('?limit=0')).status, 422);
  });

  it('is refused to a user, to nobody and to a store that is not operational', async () => {
    assert.equal((await world.asStore(undefined, 'GET', '/store-context/table-qr')).status, 401);
    assert.equal((await world.as.call(psa(), 'GET', '/store-context/table-qr')).body.error.code, 'FORBIDDEN');
    assert.equal((await fetchStore('', 'fc_sk_nothing')).status, 401);
    await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { status: false } });
    assert.equal((await fetchStore()).body.error.code, 'STORE_DISABLED');
    await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { status: true } });
    assert.equal((await fetchStore()).status, 200);
  });

  it('is 503 when the secret of the key cannot be opened with the keys of this server, without a value in the answer or the log', async () => {
    await configure('dynamic');
    await makeStoreKey();
    await ctx.databases.common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { 'secret.kekId': 'gone-kek' } });
    const reply = await fetchStore();
    assert.equal(reply.status, 503);
    const [stored] = await keysOf();
    assert.equal(JSON.stringify(reply.body).includes(stored!['secret'].data), false);
    const logged = world.office.logEvents.filter((event) => event['msg'] === 'the secret of a table QR key could not be opened');
    assert.equal(logged.length, 1);
    assert.equal(JSON.stringify(logged).includes(stored!['secret'].data), false);
  });
});

describe('a table that is called like a member of Object.prototype', () => {
  const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
  const table = (id: string) => ({ id, name: id.toUpperCase() });

  it('is listed, reprinted and counted like any other table, one generation at a time', async () => {
    await configure('static', { rooms: [{ id: 'r', name: 'R', tables: names.map(table) }] });
    await create();
    const before = (await list()).body.data.tables.map((row: Document) => row['url']);
    assert.equal(new Set(before).size, 4);
    for (const name of names) {
      const reply = await regenerate(name);
      assert.equal(reply.status, 200, name);
    }
    const after = (await list()).body.data.tables.map((row: Document) => row['url']);
    assert.equal(after.some((url: string, index: number) => url === before[index]), false);
    const [stored] = await keysOf();
    assert.deepEqual(Object.keys(stored!['gens']).sort(), [...names].sort());
    for (const name of names) {
      assert.equal(Object.hasOwn(stored!['gens'], name) ? stored!['gens'][name] : 0, 1, name);
    }
    // Reprinting one again does not touch the others.
    await regenerate('constructor');
    const [again] = await keysOf();
    assert.deepEqual(names.map((name) => again!['gens'][name]), [1, 2, 1, 1]);
  });

  it('is at generation 0 when nothing was reprinted: the URL of a table never comes from the prototype', async () => {
    await configure('static', { rooms: [{ id: 'r', name: 'R', tables: names.map(table) }] });
    await create();
    const urls = (await list()).body.data.tables.map((row: Document) => row['url']);
    assert.equal(urls.every((url: unknown) => typeof url === 'string'), true);
    const [stored] = await keysOf();
    assert.deepEqual(stored!['gens'], {});
  });
});

describe('the repository of the keys over the real collection', () => {
  const repository = () => createTableQrKeysRepository(ctx.databases);

  it('notes the first delivery of the secret only', async () => {
    await create();
    const [stored] = await keysOf();
    assert.equal(stored!['secretDelivered'], null);
    await repository().markSecretDelivered(stored!['kid'], new Date(1000));
    await repository().markSecretDelivered(stored!['kid'], new Date(2000));
    assert.equal((await keysOf())[0]!['secretDelivered'].getTime(), 1000);
    const found = await repository().findActiveByKid(stored!['kid']);
    assert.equal(found!.secretDelivered!.getTime(), 1000);
  });

  it('replaces the encrypted secret only if the stored one is still the one that was read', async () => {
    await create();
    const [stored] = await keysOf();
    const sealed = { ...stored!['secret'], kekId: 'kek-2' };
    assert.equal(await repository().resealSecret(stored!['kid'], 'not-the-one', sealed), false);
    assert.equal((await keysOf())[0]!['secret'].kekId, stored!['secret'].kekId);
    assert.equal(await repository().resealSecret(stored!['kid'], stored!['secret'].kekId, sealed), true);
    assert.equal((await keysOf())[0]!['secret'].kekId, 'kek-2');
    assert.equal(await repository().resealSecret(stored!['kid'], stored!['secret'].kekId, sealed), false);
  });
});
