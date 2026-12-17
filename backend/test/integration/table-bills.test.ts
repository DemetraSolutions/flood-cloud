import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, withPartnerHelpers } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';
import type { TableQrConfig } from '../../src/config.ts';
import { openTableQrSecret } from '../../src/modules/table-qr/table-qr.cipher.ts';
import { billRef, dynamicKeyOf, dynamicTag, encodeCode, lineRef, staticTag } from '../../src/modules/table-qr/table-qr.rule.ts';
import { Secret } from '../../src/shared/security/secret.ts';

/** The read of the bill of a table on `/partner/v1` (step PG3): codes made the way the till makes them, bills written by the store key (PUT) or put in the database as the legacy would leave them. */
const KEK = randomBytes(32).toString('base64url');
const config: TableQrConfig = { kek: { id: 'test-kek', key: new Secret(KEK) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };
const MISSES_PER_INTEGRATOR = 20;
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: StoreWorld & PartnerWorld;
let integrator: RegisteredIntegrator;
let store: ActivatedKey;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const common = () => ctx.databases.common();
const placesOf = () => common().collection('places');
const billsOf = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('rooms');
const base = (placeId = own()) => `/groups/${hex(g().groupId)}/places/${hex(placeId)}/table-qr`;
const TABLE = 'tab1abcdefghijklmnopqrstuv';
const SAVED = 1_764_844_800_000;
const BILL = '1700000000000-a_B';

async function configure(type: 'static' | 'dynamic', placeId = own()): Promise<void> {
  await placesOf().updateOne(
    { _id: placeId },
    { $set: { 'integrations.floodPay': { status: true, qrCodePayment: { status: true, type } }, rooms: [{ id: 'room1', name: 'Sala\u0007Grande', tables: [{ id: TABLE, name: 'Tavolo 1' }, { id: 't2', name: '2' }] }], trash: false } },
  );
}
async function keyOf(placeId = own()): Promise<{ kid: Buffer; secret: Buffer }> {
  const stored = (await common().collection('tableQrKeys').findOne({ placeId, status: 'active' }))!;
  return { kid: Buffer.from(stored['kid'], 'base64url'), secret: openTableQrSecret(config, stored['secret'], stored['kid'], stored['groupId'], stored['placeId']) };
}
const fixedCode = async (tableId = TABLE) => {
  const { kid, secret } = await keyOf();
  return encodeCode(kid, staticTag(secret, kid, tableId, 0));
};
const variableCode = async (billId: string, tableId = TABLE) => {
  const { kid, secret } = await keyOf();
  return encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, tableId, billId));
};

const line = (id: string, taxed: number, qt = 1, extra: Document = {}): Document => ({ _id: hex(new ObjectId()), code: 'PZ', name: { it: id }, type: 'product', price: { price: taxed / 1.1, taxed, discount: 0, tax: 10 }, qt, timestampId: id, sent: false, ...extra });
/** A bill as the point of sale sends it. */
const checkout = (extra: Document = {}, tableId = TABLE): Document => ({
  userId: 'SECRET-OPERATOR',
  customer: { _id: 'c1', name: 'SECRET-CUSTOMER', email: ['secret@example.test'] },
  products: [line('l1', 10, 2), line('l2', 5)],
  refund: [],
  returnedGoods: [],
  returnedGoodsValue: { totalNoTax: 0, taxValue: 0, priceTaxed: 0 },
  payments: [],
  transactions: [],
  metadata: { secret: 'SECRET-METADATA' },
  finalTotalCheckout: 25,
  timestampId: BILL,
  savedTimestamp: SAVED,
  savedCheckoutsNote: 'SECRET-NOTE',
  table: { status: 'BUSY', subtables: [], note: 'SECRET-TABLE-NOTE', userId: 'SECRET-OPERATOR', originalTable: { id: tableId, roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 } },
  ...extra,
});
const put = (extra: Document = {}, savedAt = SAVED, tableId = TABLE) => world.asStore(store.key, 'PUT', `/store-context/table-states/${tableId}`, { savedAt, checkout: checkout(extra, tableId) });
/** A bill straight in the database, the way the legacy or a damaged write leaves it. */
const insertBill = (extra: Document = {}, placeId = own(), tableId = TABLE) => billsOf().insertOne({ _id: new ObjectId(), placeId, companyId: new ObjectId(store.companyId), ...checkout({}, tableId), ...extra });

let credentials: { token: string; key: Awaited<ReturnType<typeof issueToken>>['key'] };
const call = async (path: string, code: unknown, as = credentials, body: unknown = { code }) => {
  const reply = await fetch(`${world.office.app.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `DPoP ${as.token}`, dpop: signProof(as.key, { method: 'POST', path, iat: Math.floor(world.office.clock.now() / 1000), accessToken: as.token }) },
    body: JSON.stringify(body),
  });
  const text = await reply.text();
  return { status: reply.status, headers: reply.headers, text, body: text === '' ? undefined : (JSON.parse(text) as any) };
};
const bill = (code: unknown, as = credentials, body?: unknown) => call('/partner/v1/table-codes/bill', code, as, body);
const resolution = (code: unknown, as = credentials, body?: unknown) => call('/partner/v1/table-codes/resolution', code, as, body);
const notFound = (reply: Awaited<ReturnType<typeof bill>>) => assert.deepEqual([reply.status, reply.body.error.code], [404, 'NOT_FOUND']);
const online = () => common().collection('storeChannels').updateOne({ _id: own() }, { $set: { groupId: g().groupId, seenAt: new Date(world.office.clock.now()) } }, { upsert: true });

const BILL_KEYS = ['ref', 'currency', 'lines', 'totalCents', 'linesTotalCents', 'adjustmentCents', 'paidCents', 'heldCents', 'remainingCents', 'linesAvailable', 'acceptingPayments', 'reason', 'savedAt'];
const LINE_KEYS = ['lineId', 'kind', 'name', 'quantity', 'unitPriceCents', 'discountPercent', 'totalCents', 'paidQuantity', 'heldQuantity', 'selectable', 'children'];

before(async () => {
  ctx = await openTestDatabases();
  world = withPartnerHelpers(ctx, await startStoreWorld(ctx, { rateLimiter: limiter, env: { TABLE_QR_KEK: KEK, RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR: String(MISSES_PER_INTEGRATOR), RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE: '600' } }));
  store = await world.activate(own());
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  for (const name of ['tableQrKeys', 'integrators', 'integratorGrants', 'integratorTokens', 'integratorAssertionJtis', 'storeChannels']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('groups').updateMany({}, { $set: { 'settings.rooms': true, status: true, trash: false } });
  await billsOf().deleteMany({});
  integrator = await world.register();
  await world.grant(integrator.id, 0);
  credentials = await issueToken(world.office, integrator);
  await configure('static');
  assert.equal([200, 201].includes((await world.as.call(g().sa, 'POST', `${base()}/key`, {})).status), true);
  world.office.activity.entries.length = 0;
});

describe('the revision of the bill', () => {
  it('starts at 1 on the first write of a table and moves one up at every write that is accepted, never on a stale one', async () => {
    const rev = async () => ((await billsOf().findOne({ 'floodCloud.key': `${hex(own())}|${TABLE}` }))!['floodCloud'] as Document)['rev'];
    assert.equal((await put({}, SAVED)).status, 200);
    assert.equal(await rev(), 1);
    assert.equal((await put({}, SAVED + 1)).body.data.status, 'saved');
    assert.equal(await rev(), 2);
    assert.equal((await put({}, SAVED + 1)).body.data.status, 'stale');
    assert.equal((await put({}, SAVED)).body.data.status, 'stale');
    assert.equal(await rev(), 2);
    const stored = (await billsOf().find({ 'floodCloud.key': `${hex(own())}|${TABLE}` }).toArray());
    assert.equal(stored.length, 1);
    assert.deepEqual(Object.keys(stored[0]!['floodCloud']).sort(), ['billId', 'key', 'rev', 'savedAt', 'storeKeyId', 'v']);
    assert.equal(stored[0]!['floodCloud'].savedAt, SAVED + 1);
  });

  it('counts per table, and starts at 1 again for a table that was closed and opened again', async () => {
    await put({}, SAVED, TABLE);
    await put({}, SAVED + 1, TABLE);
    await put({}, SAVED, 't2');
    const revs = async () => Object.fromEntries((await billsOf().find({}).toArray()).map((doc) => [doc['table'].originalTable.id, doc['floodCloud'].rev]));
    assert.deepEqual(await revs(), { [TABLE]: 2, t2: 1 });
    assert.equal((await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`)).status, 204);
    await put({}, SAVED + 5, TABLE);
    assert.deepEqual(await revs(), { [TABLE]: 1, t2: 1 });
  });

  it('goes from none to 1 over a document written before the revisions existed, and ignores a rev that is not a number', async () => {
    await put({}, SAVED);
    const key = { 'floodCloud.key': `${hex(own())}|${TABLE}` };
    await billsOf().updateOne(key, { $unset: { 'floodCloud.rev': '' } });
    await put({}, SAVED + 1);
    assert.equal((await billsOf().findOne(key))!['floodCloud'].rev, 1);
    await billsOf().updateOne(key, { $set: { 'floodCloud.rev': 'x' } });
    await put({}, SAVED + 2);
    assert.equal((await billsOf().findOne(key))!['floodCloud'].rev, 1);
  });

  it('writes text that looks like an expression as text', async () => {
    await put({ savedCheckoutsNote: '$floodCloud.rev', metadata: { a: '$_id' } });
    const doc = (await billsOf().findOne({ 'floodCloud.key': `${hex(own())}|${TABLE}` }))!;
    assert.deepEqual([doc['savedCheckoutsNote'], doc['metadata']], ['$floodCloud.rev', { a: '$_id' }]);
  });
});

describe('the bill of a table with a fixed code', () => {
  it('is open: false, with the place and the table, when the table has no bill', async () => {
    const reply = await bill(await fixedCode());
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('etag'), null);
    const place = (await placesOf().findOne({ _id: own() }))!;
    assert.deepEqual(reply.body, { data: { place: { id: hex(own()), name: place['name'] }, table: { name: 'Tavolo 1', roomName: 'Sala Grande' }, mode: 'static', open: false, bill: null } });
  });

  it('reads the bill the store wrote, with an ETag made of the reference and the revision, and exactly the fields of the contract', async () => {
    await online();
    assert.equal((await put()).status, 200);
    const { secret } = await keyOf();
    const ref = billRef(secret, TABLE, BILL);
    const reply = await bill(await fixedCode());
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('etag'), `"${ref}.1"`);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(reply.body.data), ['place', 'table', 'mode', 'open']  .concat(['bill']));
    const data = reply.body.data;
    assert.deepEqual(Object.keys(data.bill), BILL_KEYS);
    assert.deepEqual(data.bill.lines.map((l: Document) => Object.keys(l)), [LINE_KEYS, LINE_KEYS]);
    assert.deepEqual({ ...data.bill, lines: undefined }, { ref, currency: 'EUR', lines: undefined, totalCents: 2500, linesTotalCents: 2500, adjustmentCents: 0, paidCents: 0, heldCents: 0, remainingCents: 2500, linesAvailable: true, acceptingPayments: false, reason: 'notAccepting', savedAt: new Date(SAVED).toISOString() });
    assert.deepEqual(data.bill.lines.map((l: Document) => [l.lineId, l.name, l.quantity, l.unitPriceCents, l.totalCents, l.selectable, l.children]), [[lineRef(secret, TABLE, BILL, 'l1'), 'l1', 2, 1000, 2000, true, []], [lineRef(secret, TABLE, BILL, 'l2'), 'l2', 1, 500, 500, true, []]]);
    assert.equal(ref.length, 22);
    assert.equal(reply.text.includes(BILL), false, 'the id of the bill never leaves');
    for (const secretText of ['SECRET', 'timestampId', 'userId', 'floodCloud', 'storeKeyId', '"lineId":"l1"', '"lineId":"l2"']) {
      assert.equal(reply.text.includes(secretText), false, secretText);
    }
  });

  it('changes the ETag at every write of the store and keeps the reference', async () => {
    await put({}, SAVED);
    const first = await bill(await fixedCode());
    await put({ products: [line('l1', 10, 2), line('l2', 5), line('l3', 1)], finalTotalCheckout: 26 }, SAVED + 1);
    const second = await bill(await fixedCode());
    const [ref1, rev1] = first.headers.get('etag')!.slice(1, -1).split('.');
    const [ref2, rev2] = second.headers.get('etag')!.slice(1, -1).split('.');
    assert.deepEqual([ref1 === ref2, rev1, rev2], [true, '1', '2']);
    assert.equal(second.body.data.bill.totalCents, 2600);
    assert.equal(second.body.data.bill.lines.length, 3);
    await put({}, SAVED + 1);
    assert.equal((await bill(await fixedCode())).headers.get('etag'), second.headers.get('etag'), 'a stale write changes nothing');
  });

  it('gives opaque line ids: stable across reads of the same bill, different for another bill with the same lines, and never the timestampId', async () => {
    await put({}, SAVED);
    const idsOf = async () => (await bill(await fixedCode())).body.data.bill.lines.map((l: Document) => l.lineId);
    const first = await idsOf();
    assert.deepEqual(await idsOf(), first);
    await put({ finalTotalCheckout: 25 }, SAVED + 1);
    assert.deepEqual(await idsOf(), first, 'a write of the same bill keeps the ids');
    assert.equal(first.every((id: string) => /^[A-Za-z0-9_-]{22}$/.test(id) && !['l1', 'l2'].includes(id)), true);
    await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`);
    await put({ timestampId: 'another-bill' }, SAVED + 10);
    const second = await idsOf();
    assert.equal(second.some((id: string) => first.includes(id)), false);
  });

  it('refuses the lines of a bill whose line has an id of another shape', async () => {
    await online();
    await put({ products: [line('has space', 10)], finalTotalCheckout: 10 });
    const data = (await bill(await fixedCode())).body.data.bill;
    assert.deepEqual([data.lines, data.linesAvailable, data.totalCents, data.acceptingPayments], [[], false, 1000, false]);
  });

  it('changes the reference with a new bill of the same table', async () => {
    await put({}, SAVED);
    const first = (await bill(await fixedCode())).body.data.bill.ref;
    await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`);
    await put({ timestampId: 'another-bill' }, SAVED + 10);
    const second = (await bill(await fixedCode())).body.data.bill.ref;
    assert.notEqual(first, second);
  });

  it('takes the currency of the company of the bill and falls back to the euro', async () => {
    await put();
    await common().collection('companies').updateOne({ _id: new ObjectId(store.companyId) }, { $set: { currencyCode: 'USD' } });
    assert.equal((await bill(await fixedCode())).body.data.bill.currency, 'USD');
    await common().collection('companies').updateOne({ _id: new ObjectId(store.companyId) }, { $set: { currencyCode: 'dollar' } });
    assert.equal((await bill(await fixedCode())).body.data.bill.currency, 'EUR');
    await common().collection('companies').updateOne({ _id: new ObjectId(store.companyId) }, { $set: { currencyCode: 'EUR' } });
  });

  it('presents the bill with variants, a menu, a bill discount, what was paid and no lines when a payment was registered', async () => {
    await put({
      products: [line('burger', 8, 2), line('cheese', 1, 2, { variantParentId: 'burger' }), line('menu', 15), line('drink', 2, 1, { menuParentId: 'menu' }), line('svc', 3, 1, { code: '000-service' })],
      finalTotalCheckout: 38,
      payments: [{ amount: 10, type: 'cash', metadata: { mac: 'SECRET-MAC' } }, { amount: 50, metadata: { status: 'pending' } }],
    });
    const data = (await bill(await fixedCode())).body.data.bill;
    assert.deepEqual([data.totalCents, data.linesTotalCents, data.adjustmentCents, data.paidCents, data.remainingCents, data.linesAvailable], [3800, 1600 + 200 + 1500 + 200 + 300, 0, 1000, 2800, false]);
    const { secret } = await keyOf();
    const id = (timestampId: string) => lineRef(secret, TABLE, BILL, timestampId);
    assert.deepEqual(data.lines.map((l: Document) => [l.lineId, l.kind, l.totalCents, l.selectable, (l.children as Document[]).map((c) => c.lineId)]), [[id('burger'), 'product', 1800, false, [id('cheese')]], [id('menu'), 'product', 1700, false, [id('drink')]], [id('svc'), 'service', 300, false, []]]);
    await put({ finalTotalCheckout: 36 }, SAVED + 1);
    const discounted = (await bill(await fixedCode())).body.data.bill;
    assert.deepEqual([discounted.adjustmentCents, discounted.linesAvailable, discounted.paidCents], [0, true, 0].map((_, i) => [discounted.adjustmentCents, discounted.linesAvailable, discounted.paidCents][i]));
  });
});

describe('the bill with a variable code', () => {
  beforeEach(async () => {
    await configure('dynamic');
  });

  it('is the bill the code was made for, and the code stops with it', async () => {
    await put();
    const code = await variableCode(BILL);
    const reply = await bill(code);
    assert.deepEqual([reply.status, reply.body.data.mode, reply.body.data.open, reply.body.data.bill.totalCents], [200, 'dynamic', true, 2500]);
    assert.ok(reply.headers.get('etag'));
    await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`);
    notFound(await bill(code));
    await put({ timestampId: 'next-bill' }, SAVED + 5);
    notFound(await bill(code));
    assert.equal((await bill(await variableCode('next-bill'))).status, 200);
  });

  it('does not read a fixed code, in the mode of the place', async () => {
    await put();
    notFound(await bill(await fixedCode()));
  });
});

describe('a bill that is not one of the new store', () => {
  const unsynced = (reply: Awaited<ReturnType<typeof bill>>) => {
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('etag'), null);
    assert.equal(reply.body.data.open, true);
    assert.deepEqual(Object.keys(reply.body.data.bill), BILL_KEYS);
    assert.deepEqual(reply.body.data.bill, { ref: null, currency: 'EUR', lines: [], totalCents: 0, linesTotalCents: 0, adjustmentCents: 0, paidCents: 0, heldCents: 0, remainingCents: 0, linesAvailable: false, acceptingPayments: false, reason: 'notSynced', savedAt: null });
    assert.equal(reply.text.includes('SECRET'), false);
  };

  it('is notSynced for a document of the legacy, without the key of the store', async () => {
    await insertBill();
    unsynced(await bill(await fixedCode()));
  });

  it('is notSynced for a bill the store saved without a canonical id', async () => {
    await put({ timestampId: 'not canonical!' });
    unsynced(await bill(await fixedCode()));
  });

  it('is notSynced for a table with two documents, the new one and a legacy one', async () => {
    await put();
    await insertBill({ _id: new ObjectId(), placeId: hex(own()) as never });
    unsynced(await bill(await fixedCode()));
  });

  it('is notSynced for a document that carries the key of another table', async () => {
    await insertBill({ floodCloud: { v: 1, key: `${hex(own())}|t2`, billId: BILL, savedAt: SAVED, rev: 1 } });
    unsynced(await bill(await fixedCode()));
  });

  it('is notSynced with the whole bill withheld when the total of the till is not a number', async () => {
    await put();
    await billsOf().updateOne({ 'floodCloud.key': `${hex(own())}|${TABLE}` }, { $set: { finalTotalCheckout: 'x' } });
    const reply = await bill(await fixedCode());
    assert.deepEqual([reply.status, reply.body.data.bill.reason, reply.body.data.bill.totalCents, reply.body.data.bill.linesAvailable, reply.body.data.bill.acceptingPayments], [200, 'notSynced', 0, false, false]);
    assert.ok(reply.headers.get('etag'));
  });
});

describe('what a bill says about taking payments', () => {
  it('is notAccepting for an online place until the store can declare the capability, placeOffline for one that is not seen, and offline after 150 seconds', async () => {
    await put();
    const code = await fixedCode();
    assert.equal((await bill(code)).body.data.bill.reason, 'placeOffline', 'a store that was never seen');
    await online();
    const seen = (await bill(code)).body.data.bill;
    assert.deepEqual([seen.reason, seen.acceptingPayments, seen.linesAvailable], ['notAccepting', false, true]);
    world.office.clock.advance(149_000);
    credentials = await issueToken(world.office, integrator);
    assert.equal((await bill(code)).body.data.bill.reason, 'notAccepting');
    world.office.clock.advance(2_000);
    credentials = await issueToken(world.office, integrator);
    const stale = (await bill(code)).body.data.bill;
    assert.deepEqual([stale.reason, stale.acceptingPayments], ['placeOffline', false]);
    await online();
    assert.equal((await bill(code)).body.data.bill.reason, 'notAccepting');
  });

  it('is billSplit for subtables, separation, partition and groups of separation', async () => {
    await online();
    const code = await fixedCode();
    const cases: Document[] = [
      { table: { status: 'BUSY', subtables: [{ id: `${TABLE}-1` }], originalTable: { id: TABLE } } },
      { separation: true },
      { partition: true },
      { groupsSeparation: [{ id: 1 }] },
      { table: { status: 'BUSY', subtables: [], partition: { quantity: 3 }, originalTable: { id: TABLE } } },
    ];
    let savedAt = SAVED;
    for (const extra of cases) {
      savedAt += 1;
      await put(extra, savedAt);
      const split = (await bill(code)).body.data.bill;
      assert.deepEqual([split.reason, split.acceptingPayments, split.linesAvailable], ['billSplit', false, false], JSON.stringify(extra));
    }
    savedAt += 1;
    await put({ separation: false, partition: false, groupsSeparation: null }, savedAt);
    assert.equal((await bill(code)).body.data.bill.reason, 'notAccepting');
  });

  it('is paid when nothing is left, whatever the store says', async () => {
    await online();
    await put({ payments: [{ amount: 25, type: 'cash' }] });
    const paid = (await bill(await fixedCode())).body.data.bill;
    assert.deepEqual([paid.reason, paid.remainingCents, paid.paidCents, paid.linesAvailable], ['paid', 0, 2500, false]);
  });

  it('answers a bill with the lines it cannot trust with the amount only', async () => {
    await online();
    await put({ products: [line('l1', 10, 2), { ...line('l2', 5), timestampId: undefined }] });
    const data = (await bill(await fixedCode())).body.data.bill;
    assert.deepEqual([data.lines, data.linesTotalCents, data.adjustmentCents, data.totalCents, data.linesAvailable], [[], 0, 2500, 2500, false]);
  });
});

describe('the isolation of the read', () => {
  it('never reads the bill of the same table of another place, nor of another group', async () => {
    await insertBill({ finalTotalCheckout: 99, floodCloud: { v: 1, key: `${hex(g().otherPlaceId)}|${TABLE}`, billId: 'other-place-bill', savedAt: SAVED, rev: 1 } }, g().otherPlaceId);
    assert.equal((await bill(await fixedCode())).body.data.open, false);
    await ctx.databases.group(g(1).groupId, 'cluster0').collection('rooms').insertOne({ _id: new ObjectId(), placeId: own(), ...checkout(), floodCloud: { v: 1, key: `${hex(own())}|${TABLE}`, billId: 'other-group-bill', savedAt: SAVED, rev: 1 } });
    assert.equal((await bill(await fixedCode())).body.data.open, false);
    await ctx.databases.group(g(1).groupId, 'cluster0').collection('rooms').deleteMany({});
  });

  it('reads a place whose documents keep the place as text', async () => {
    await insertBill({ placeId: hex(own()) as never, floodCloud: { v: 1, key: `${hex(own())}|${TABLE}`, billId: BILL, savedAt: SAVED, rev: 4 } });
    const reply = await bill(await fixedCode());
    assert.deepEqual([reply.status, reply.body.data.open, reply.body.data.bill.reason !== 'notSynced'], [200, true, true]);
    assert.ok(reply.headers.get('etag')!.endsWith('.4"'));
  });

  it('is the same 404 for a group or a place the integrator was not granted, and for a place that is not in order', async () => {
    await put();
    const code = await fixedCode();
    const elsewhere = await world.register();
    await world.grant(elsewhere.id, 1);
    notFound(await bill(code, await issueToken(world.office, elsewhere)));
    const narrow = await world.register();
    await world.grant(narrow.id, 0, { placeIds: [hex(g().otherPlaceId)] });
    notFound(await bill(code, await issueToken(world.office, narrow)));
    for (const set of [{ 'integrations.floodPay.status': false }, { 'integrations.floodPay.qrCodePayment.status': false }, { trash: true }]) {
      await placesOf().updateOne({ _id: own() }, { $set: set });
      notFound(await bill(code));
      await configure('static');
    }
    assert.equal((await bill(code)).status, 200);
  });
});

describe('what is refused, as the resolution refuses it', () => {
  it('answers the same 404 as the resolution to every code that is not valid, and counts them on the same counter', async () => {
    await put();
    const known = await fixedCode();
    const unknown = encodeCode(randomBytes(8), randomBytes(16));
    const bodies: unknown[] = [{ code: 'x' }, { code: known.slice(1) }, { code: unknown }, { code: 'A'.repeat(256) }];
    const normalize = (text: string) => JSON.stringify({ ...JSON.parse(text), error: { ...JSON.parse(text).error, requestId: undefined } });
    for (const body of bodies) {
      const fromBill = await bill(undefined, credentials, body);
      const fromResolution = await resolution(undefined, credentials, body);
      notFound(fromBill);
      assert.equal(normalize(fromBill.text), normalize(fromResolution.text));
    }
    // 4 misses on each route above: 8 on the one counter of the integrator; the rest of its 20 is spent on either route.
    const bad = encodeCode(randomBytes(8), randomBytes(16));
    for (let index = 0; index < MISSES_PER_INTEGRATOR - 2 * bodies.length; index += 1) {
      assert.equal((index % 2 === 0 ? await bill(bad) : await resolution(bad)).status, 404, String(index));
    }
    const limited = await bill(bad);
    assert.deepEqual([limited.status, limited.body.error.code], [429, 'RATE_LIMITED']);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await resolution(bad)).status, 429);
    assert.equal((await bill(known)).status, 200, 'a code that is valid is answered even over the limit');
    assert.equal(world.office.logEvents.some((event) => JSON.stringify(event).includes(known)), false);
  });

  it('is 422 for a body that is not exactly a text code, 401 without credentials, 403 without the permission to read bills', async () => {
    for (const body of [{}, { code: 5 }, { code: '' }, { code: 'x'.repeat(257) }, { code: 'x', extra: 1 }, []]) {
      const reply = await bill(undefined, credentials, body);
      assert.deepEqual([reply.status, reply.body.error.code], [422, 'VALIDATION_ERROR'], JSON.stringify(body));
    }
    const anonymous = await fetch(`${world.office.app.baseUrl}/partner/v1/table-codes/bill`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"code":"x"}' });
    assert.equal(anonymous.status, 401);
    const limited = await world.register({ maxPermissions: ['tablePayments:read'] });
    await world.grant(limited.id, 0, { permissions: ['tablePayments:read'] });
    const reply = await bill(await fixedCode(), await issueToken(world.office, limited));
    assert.deepEqual([reply.status, reply.body.error.code], [403, 'FORBIDDEN']);
  });

  it('is 404 for a revoked grant and for a key that was rotated, and the key that rotated reads again with the new code', async () => {
    await put();
    const old = await fixedCode();
    assert.equal((await bill(old)).status, 200);
    await world.as.call(g().sa, 'POST', `${base()}/key/rotation`, { password: (await import('../helpers/backoffice.ts')).TEST_PASSWORD });
    notFound(await bill(old));
    assert.equal((await bill(await fixedCode())).status, 200);
    await common().collection('integratorGrants').updateMany({ integratorId: new ObjectId(integrator.id) }, { $set: { status: 'revoked' } });
    notFound(await bill(await fixedCode()));
  });

  it('is 503 when the secret of the key cannot be opened, with no secret in the answer', async () => {
    const code = await fixedCode();
    await common().collection('tableQrKeys').updateOne({ placeId: own() }, { $set: { 'secret.kekId': 'gone' } });
    const broken = await bill(code);
    assert.deepEqual([broken.status, broken.text.includes(KEK)], [503, false]);
  });
});
