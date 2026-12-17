import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';
import type { TableQrConfig } from '../../src/config.ts';
import { openTableQrSecret } from '../../src/modules/table-qr/table-qr.cipher.ts';
import { dynamicKeyOf, dynamicTag, encodeCode, staticTag } from '../../src/modules/table-qr/table-qr.rule.ts';
import { Secret } from '../../src/shared/security/secret.ts';

/** The resolution of a code of a table on `/partner/v1` (step PG2): the codes are made the way the till makes them, from the secret of the key. */
const KEK = randomBytes(32).toString('base64url');
const config: TableQrConfig = { kek: { id: 'test-kek', key: new Secret(KEK) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };
/** Strict enough to reach in a test, generous enough for the other tests of this file. */
const MISSES_PER_INTEGRATOR = 20;
const MISSES_PER_KID = 10;
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: PartnerWorld;
let integrator: RegisteredIntegrator;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const common = () => ctx.databases.common();
/** The copy of the places in the common database: what the QR codes read of a place. */
const placesOf = (_index = 0) => ctx.databases.common().collection('places');
const billsOf = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('rooms');
const base = (placeId = own(), index = 0) => `/groups/${hex(g(index).groupId)}/places/${hex(placeId)}/table-qr`;
const call = (actor: ObjectId, method: string, path: string, body?: unknown) => world.as.call(actor, method, path, body);

async function configure(type: 'static' | 'dynamic', placeId = own(), index = 0): Promise<void> {
  await placesOf(index).updateOne(
    { _id: placeId },
    {
      $set: {
        'integrations.floodPay': { status: true, qrCodePayment: { status: true, type } },
        rooms: [{ id: 'room1', name: 'Sala', tables: [{ id: 't1', name: '1' }, { id: 't2', name: '2' }] }, { id: 'room2', name: 'Terrazza', tables: [{ id: 't3', name: '3' }] }],
        trash: false,
      },
    },
  );
}

/** The key of a place and its secret, the way the till would hold it. */
async function keyOf(placeId = own()): Promise<{ kid: Buffer; secret: Buffer; gens: Record<string, number> }> {
  const stored = (await common().collection('tableQrKeys').findOne({ placeId, status: 'active' }))!;
  return { kid: Buffer.from(stored['kid'], 'base64url'), secret: openTableQrSecret(config, stored['secret'], stored['kid'], stored['groupId'], stored['placeId']), gens: stored['gens'] ?? {} };
}
const makeKey = async (index = 0, placeId = own()) => assert.equal([200, 201].includes((await call(g(index).sa, 'POST', base(placeId, index) + '/key', {})).status), true);
const fixedCode = async (tableId: string, placeId = own()) => {
  const { kid, secret, gens } = await keyOf(placeId);
  return encodeCode(kid, staticTag(secret, kid, tableId, Object.hasOwn(gens, tableId) ? gens[tableId]! : 0));
};
const variableCode = async (tableId: string, billId: string, placeId = own()) => {
  const { kid, secret } = await keyOf(placeId);
  return encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, tableId, billId));
};
const openBill = (tableId: string, billId: string | null, extra: Document = {}, placeId = own(), index = 0) =>
  billsOf(index).insertOne({ _id: new ObjectId(), placeId, companyId: new ObjectId(), table: { originalTable: { id: tableId } }, floodCloud: { v: 1, key: `${hex(placeId)}|${tableId}`, billId }, ...extra });

let credentials: { token: string; key: Awaited<ReturnType<typeof issueToken>>['key'] };
const resolve = async (code: unknown, as = credentials, body: unknown = { code }) => {
  const path = '/partner/v1/table-codes/resolution';
  const reply = await fetch(`${world.office.app.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `DPoP ${as.token}`, dpop: signProof(as.key, { method: 'POST', path, iat: Math.floor(world.office.clock.now() / 1000), accessToken: as.token }) },
    body: JSON.stringify(body),
  });
  const text = await reply.text();
  return { status: reply.status, headers: reply.headers, body: text === '' ? undefined : (JSON.parse(text) as any) };
};
const notFound = (reply: Awaited<ReturnType<typeof resolve>>) => assert.deepEqual([reply.status, reply.body.error.code], [404, 'NOT_FOUND']);

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx, { rateLimiter: limiter, env: { TABLE_QR_KEK: KEK, RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR: String(MISSES_PER_INTEGRATOR), RATE_LIMIT_PARTNER_CODE_MISS_PER_KID: String(MISSES_PER_KID) } });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  for (const name of ['tableQrKeys', 'integrators', 'integratorGrants', 'integratorTokens', 'integratorAssertionJtis']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('groups').updateMany({}, { $set: { 'settings.rooms': true, status: true, trash: false } });
  await billsOf().deleteMany({});
  integrator = await world.register();
  await world.grant(integrator.id, 0);
  credentials = await issueToken(world.office, integrator);
  await configure('static');
  await makeKey();
  world.office.activity.entries.length = 0;
});

describe('the resolution of the fixed code of a table', () => {
  it('tells the place and the table, no-store, and nothing that is not needed', async () => {
    const reply = await resolve(await fixedCode('t3'));
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const place = (await placesOf().findOne({ _id: own() }))!;
    assert.deepEqual(reply.body, { data: { place: { id: hex(own()), name: place['name'] }, table: { name: '3', roomName: 'Terrazza' }, mode: 'static' } });
    assert.equal((await resolve(await fixedCode('t1'))).body.data.table.name, '1');
  });

  it('gives the names of the place, the room and the table without invisible or control characters', async () => {
    await placesOf().updateOne({ _id: own() }, { $set: { name: 'Locale\u202E\u200B Uno', rooms: [{ id: 'r', name: 'Sala\u0007Grande\u3164', tables: [{ id: 't1', name: '\u115FTavolo\u20281\uE000' }] }] } });
    const reply = await resolve(await fixedCode('t1'));
    assert.deepEqual([reply.status, reply.body.data.place.name, reply.body.data.table], [200, 'Locale Uno', { name: 'Tavolo 1', roomName: 'Sala Grande' }]);
  });

  it('stops working for one table when it is reprinted, and for all of them when the key is rotated', async () => {
    const [t1, t2] = [await fixedCode('t1'), await fixedCode('t2')];
    assert.equal((await call(g().sa, 'POST', `${base()}/tables/t1/regeneration`, {})).status, 200);
    notFound(await resolve(t1));
    assert.equal((await resolve(t2)).status, 200);
    const fresh = await fixedCode('t1');
    assert.equal((await resolve(fresh)).status, 200);
    assert.equal((await call(g().sa, 'POST', `${base()}/key/rotation`, { password: TEST_PASSWORD })).status, 200);
    for (const code of [t2, fresh]) {
      notFound(await resolve(code));
    }
    assert.equal((await resolve(await fixedCode('t2'))).status, 200);
  });

  it('is not fooled by a variable code, a code of another table or place, a changed code, or a table that is no longer in the place', async () => {
    const { kid, secret } = await keyOf();
    notFound(await resolve(encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, 't1', '0'))));
    notFound(await resolve(encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, 't1', 'B1'))));
    notFound(await resolve(encodeCode(kid, staticTag(secret, kid, 'nope', 0))));
    const good = await fixedCode('t1');
    notFound(await resolve(`${good.slice(0, -1)}${good.endsWith('A') ? 'Q' : 'A'}`));
    await placesOf().updateOne({ _id: own() }, { $set: { 'rooms.0.tables': [{ id: 't2', name: '2' }] } });
    notFound(await resolve(good));
  });

  it('is 404 when the place has Flood Pay or the payment by QR code off, or is in the trash, whatever the code', async () => {
    const code = await fixedCode('t1');
    for (const set of [{ 'integrations.floodPay.status': false }, { 'integrations.floodPay.qrCodePayment.status': false }, { trash: true }]) {
      await placesOf().updateOne({ _id: own() }, { $set: set });
      notFound(await resolve(code));
      await configure('static');
    }
    assert.equal((await resolve(code)).status, 200);
  });
});

describe('the resolution of the variable code of a table', () => {
  beforeEach(async () => {
    await configure('dynamic');
  });

  it('resolves a code made with the derived key of the till and no longer one made with the secret K of the old rule', async () => {
    const { kid, secret } = await keyOf();
    await openBill('t1', 'bill-derived');
    notFound(await resolve(encodeCode(kid, dynamicTag(secret, kid, 't1', 'bill-derived'))));
    const reply = await resolve(encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, 't1', 'bill-derived')));
    assert.deepEqual([reply.status, reply.body.data.mode], [200, 'dynamic']);
  });

  it('resolves the code of a bill that is open and stops with the bill, with the code of the next bill of the same table different', async () => {
    const bill = await openBill('t1', 'bill-1');
    const code = await variableCode('t1', 'bill-1');
    const reply = await resolve(code);
    assert.deepEqual([reply.status, reply.body.data.mode, reply.body.data.table], [200, 'dynamic', { name: '1', roomName: 'Sala' }]);
    await billsOf().deleteOne({ _id: bill.insertedId });
    notFound(await resolve(code));
    await openBill('t1', 'bill-2');
    notFound(await resolve(code));
    const next = await variableCode('t1', 'bill-2');
    assert.notEqual(next, code);
    assert.equal((await resolve(next)).status, 200);
  });

  it('never resolves a fixed code, and a fixed code never resolves a variable one: the mode of the place decides, in both directions', async () => {
    await openBill('t1', 'bill-1');
    const [fixed, variable] = [await fixedCode('t1'), await variableCode('t1', 'bill-1')];
    notFound(await resolve(fixed));
    assert.equal((await resolve(variable)).status, 200);
    await configure('static');
    notFound(await resolve(variable));
    assert.equal((await resolve(fixed)).status, 200);
    await configure('dynamic');
    assert.equal((await resolve(variable)).status, 200);
    notFound(await resolve(fixed));
  });

  it('does not resolve a bill without a canonical id, a subtable, a table the place does not have, nor a bill of another place', async () => {
    await openBill('t2', null);
    await openBill('t2', 'bad id');
    await openBill('t2-1', 'sub-bill');
    await openBill('ghost', 'ghost-bill');
    await openBill('t3', 'other-bill', {}, g().otherPlaceId);
    await openBill('t3', 'legacy-bill', { floodCloud: undefined });
    await billsOf().insertMany([{ placeId: own(), floodCloud: { billId: 'no-table' } }, { placeId: own(), table: 5, floodCloud: { billId: 'odd-table' } }]);
    for (const [tableId, billId] of [['t2', 'null'], ['t2', 'bad id'], ['t2-1', 'sub-bill'], ['ghost', 'ghost-bill'], ['t3', 'other-bill'], ['t3', 'legacy-bill'], ['t1', 'no-table'], ['t1', 'odd-table']] as const) {
      notFound(await resolve(await variableCode(tableId, billId)));
    }
  });

  it('reads the bills of a place that stores its id as text', async () => {
    await openBill('t1', 'text-bill', { placeId: hex(own()) });
    assert.equal((await resolve(await variableCode('t1', 'text-bill'))).status, 200);
  });
});

describe('a place with more open bills than the read holds', () => {
  it('keeps the most recent ones, whatever the order they were written in, and drops the oldest', async () => {
    await configure('dynamic');
    await makeKey();
    const total = 205;
    // Written from the newest to the oldest, so the order of writing is the opposite of the order of the time.
    for (let index = total - 1; index >= 0; index -= 1) {
      await openBill('t1', `bill-${index}`, { floodCloud: { v: 1, key: `${hex(own())}|t1`, billId: `bill-${index}`, savedAt: 1000 + index } });
    }
    assert.equal((await resolve(await variableCode('t1', `bill-${total - 1}`))).status, 200);
    assert.equal((await resolve(await variableCode('t1', `bill-${total - 200}`))).status, 200);
    notFound(await resolve(await variableCode('t1', `bill-${total - 201}`)));
    notFound(await resolve(await variableCode('t1', 'bill-0')));
  });
});

describe('what is refused, and how', () => {
  it('is 404 for anything that is not a code or whose key is unknown, with the same answer, and counts them', async () => {
    const known = await fixedCode('t1');
    const unknown = encodeCode(randomBytes(8), randomBytes(16));
    const bodies: unknown[] = [{ code: 'x' }, { code: known.slice(1) }, { code: `${known}A` }, { code: unknown }, { code: 'A'.repeat(256) }];
    const answers = [];
    for (const body of bodies) {
      const reply = await resolve(undefined, credentials, body);
      notFound(reply);
      answers.push(JSON.stringify({ ...reply.body, error: { ...reply.body.error, requestId: undefined } }));
    }
    assert.equal(new Set(answers).size, 1);
    assert.equal(world.office.activity.entries.some((entry) => JSON.stringify(entry).includes(known)), false);
    assert.equal(world.office.logEvents.some((event) => JSON.stringify(event).includes(known)), false);
  });

  it('is 429 only on the failure that goes over the limit of the integrator (20 here), and a code that resolves is never refused or counted', async () => {
    const good = await fixedCode('t1');
    const bad = encodeCode(randomBytes(8), randomBytes(16));
    assert.equal((await resolve(good)).status, 200);
    for (let index = 0; index < MISSES_PER_INTEGRATOR; index += 1) {
      assert.equal((await resolve(bad)).status, 404, String(index));
      assert.equal((await resolve(good)).status, 200);
    }
    const limited = await resolve(bad);
    assert.deepEqual([limited.status, limited.body.error.code], [429, 'RATE_LIMITED']);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await resolve(good)).status, 200, 'a code that resolves is answered even over the limit');
    limiter.reset();
    notFound(await resolve(bad));
  });

  it('is 429 on the failures for one key (10 here) whoever sends them, counted only once the key exists, and the right code still resolves', async () => {
    const good = await fixedCode('t1');
    const { kid } = await keyOf();
    const wrong = encodeCode(kid, randomBytes(16));
    const other = await world.register();
    await world.grant(other.id, 0);
    const otherCredentials = await issueToken(world.office, other);
    for (let index = 0; index < MISSES_PER_KID; index += 1) {
      notFound(await resolve(wrong, index % 2 === 0 ? credentials : otherCredentials));
    }
    const limited = await resolve(wrong, otherCredentials);
    assert.deepEqual([limited.status, limited.body.error.code], [429, 'RATE_LIMITED']);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await resolve(good)).status, 200);
    assert.equal((await resolve(good, otherCredentials)).status, 200);
    // A key that does not exist never takes a counter: unknown keys do not fill the table of counters.
    limiter.reset();
    for (let index = 0; index < MISSES_PER_KID; index += 1) {
      notFound(await resolve(encodeCode(randomBytes(8), randomBytes(16))));
    }
    assert.equal((await resolve(good)).status, 200);
  });

  it('is 404 for the tag of the key of one place presented with the key identifier of another place of the same group that the grant covers', async () => {
    const otherPlace = g().otherPlaceId;
    await configure('static', otherPlace);
    await makeKey(0, otherPlace);
    const mine = await keyOf();
    const theirs = await keyOf(otherPlace);
    assert.equal((await resolve(await fixedCode('t1', otherPlace))).status, 200);
    notFound(await resolve(encodeCode(theirs.kid, staticTag(mine.secret, mine.kid, 't1', 0))));
    notFound(await resolve(encodeCode(theirs.kid, staticTag(mine.secret, theirs.kid, 't1', 0))));
  });

  it('reads a table called __proto__, constructor or toString as any other table, with generation 0 and no prototype read', async () => {
    await placesOf().updateOne({ _id: own() }, { $set: { rooms: [{ id: 'r', name: 'R', tables: [{ id: '__proto__', name: 'P' }, { id: 'constructor', name: 'C' }, { id: 'toString', name: 'T' }] }] } });
    for (const [id, name] of [['__proto__', 'P'], ['constructor', 'C'], ['toString', 'T']] as const) {
      const reply = await resolve(await fixedCode(id));
      assert.deepEqual([reply.status, reply.body.data?.table.name], [200, name], id);
    }
    const created = (await call(g().sa, 'POST', `${base()}/tables/__proto__/regeneration`, {})).body.data;
    assert.match(created.url, /^https:\/\/pay\.example\.test\/t\//);
    assert.equal((await resolve(await fixedCode('__proto__'))).status, 200);
    assert.equal((await resolve(await fixedCode('constructor'))).status, 200);
  });

  it('is 422 for a body that is not exactly a text code, 401 without credentials, 403 for an integrator that cannot read the bills', async () => {
    for (const body of [{}, { code: 5 }, { code: '' }, { code: 'x'.repeat(257) }, { code: 'x', extra: 1 }, []]) {
      const reply = await resolve(undefined, credentials, body);
      assert.deepEqual([reply.status, reply.body.error.code], [422, 'VALIDATION_ERROR'], JSON.stringify(body));
    }
    const anonymous = await fetch(`${world.office.app.baseUrl}/partner/v1/table-codes/resolution`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"code":"x"}' });
    assert.equal(anonymous.status, 401);
    const limited = await world.register({ maxPermissions: ['tablePayments:read'] });
    await world.grant(limited.id, 0, { permissions: ['tablePayments:read'] });
    const reply = await resolve(await fixedCode('t1'), await issueToken(world.office, limited));
    assert.deepEqual([reply.status, reply.body.error.code], [403, 'FORBIDDEN']);
  });

  it('is the same 404 for a group or a place the integrator was not granted, a grant without the permission, and a revoked, suspended or expired state', async () => {
    const code = await fixedCode('t1');
    // Granted on another group only.
    const elsewhere = await world.register();
    await world.grant(elsewhere.id, 1);
    notFound(await resolve(code, await issueToken(world.office, elsewhere)));
    // Granted on another place of the same group only.
    const narrow = await world.register();
    await world.grant(narrow.id, 0, { placeIds: [hex(g().otherPlaceId)] });
    notFound(await resolve(code, await issueToken(world.office, narrow)));
    // Granted on this place.
    const wide = await world.register();
    await world.grant(wide.id, 0, { placeIds: [hex(own())] });
    assert.equal((await resolve(code, await issueToken(world.office, wide))).status, 200);
    await common().collection('integratorGrants').updateMany({ integratorId: new ObjectId(wide.id) }, { $set: { status: 'revoked' } });
    notFound(await resolve(code, await issueToken(world.office, wide)));
    // A group that is suspended.
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { status: false } });
    notFound(await resolve(code));
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { status: true } });
    assert.equal((await resolve(code)).status, 200);
    // A place that is in the trash of the group database.
    await placesOf().updateOne({ _id: own() }, { $set: { trash: true } });
    notFound(await resolve(code));
  });

  it('is 404 when the place is gone from the group database, and 503 when the secret cannot be opened', async () => {
    const code = await fixedCode('t1');
    await common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { 'secret.kekId': 'gone' } });
    const broken = await resolve(code);
    assert.deepEqual([broken.status, JSON.stringify(broken.body).includes(KEK)], [503, false]);
    await common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { 'secret.kekId': 'test-kek' } });
    const stash = (await placesOf().findOne({ _id: own() }))!;
    await placesOf().deleteOne({ _id: own() });
    notFound(await resolve(code));
    await placesOf().insertOne(stash);
    assert.equal((await resolve(code)).status, 200);
  });

  it('does not resolve what a revoked key made, and never what another group\'s key made for the same table id', async () => {
    const old = await fixedCode('t1');
    await call(g().sa, 'POST', `${base()}/key/rotation`, { password: TEST_PASSWORD });
    notFound(await resolve(old));
    await configure('static', g(1).ownPlaceId, 1);
    await makeKey(1, g(1).ownPlaceId);
    const foreign = await fixedCode('t1', g(1).ownPlaceId);
    notFound(await resolve(foreign));
  });
});
