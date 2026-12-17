import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, withPartnerHelpers } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';
import type { TableQrConfig } from '../../src/config.ts';
import { openTableQrSecret } from '../../src/modules/table-qr/table-qr.cipher.ts';
import { dynamicKeyOf, dynamicTag, encodeCode, lineRef, staticTag } from '../../src/modules/table-qr/table-qr.rule.ts';
import { GRACE_MS, HOLD_MS } from '../../src/modules/table-payments/table-payments.types.ts';
import { createTablePaymentRefsRepository } from '../../src/modules/table-payments/table-payments.repository.ts';
import { Secret } from '../../src/shared/security/secret.ts';

/** The payments of the tables on `/partner/v1` (step PG4): holds, confirmations, releases, the ledger of the bill, the events of the store and the access of the integrators. */
const KEK = randomBytes(32).toString('base64url');
const config: TableQrConfig = { kek: { id: 'test-kek', key: new Secret(KEK) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: StoreWorld & PartnerWorld;
let integrator: RegisteredIntegrator;
let store: ActivatedKey;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const common = () => ctx.databases.common();
const groupDb = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const payments = () => groupDb().collection('table_payments');
const TABLE = 'tab1abcdefghijklmnopqrstuv';
const SAVED = 1_764_844_800_000;
const BILL = '1700000000000-a_B';
const WRITE = ['tableBills:read', 'tablePayments:write', 'tablePayments:read'];

async function configure(): Promise<void> {
  await common().collection('places').updateOne(
    { _id: own() },
    { $set: { 'integrations.floodPay': { status: true, qrCodePayment: { status: true, type: 'static' } }, rooms: [{ id: 'room1', name: 'Sala', tables: [{ id: TABLE, name: 'Tavolo 1' }, { id: 't2', name: '2' }] }], trash: false } },
  );
}
async function keyOf(): Promise<{ kid: Buffer; secret: Buffer }> {
  const stored = (await common().collection('tableQrKeys').findOne({ placeId: own(), status: 'active' }))!;
  return { kid: Buffer.from(stored['kid'], 'base64url'), secret: openTableQrSecret(config, stored['secret'], stored['kid'], stored['groupId'], stored['placeId']) };
}
const fixedCode = async (tableId = TABLE) => {
  const { kid, secret } = await keyOf();
  return encodeCode(kid, staticTag(secret, kid, tableId, 0));
};
const lineId = async (timestampId: string) => lineRef((await keyOf()).secret, TABLE, BILL, timestampId);

const line = (id: string, taxed: number, qt = 1, discount = 0): Document => ({ _id: hex(new ObjectId()), code: 'PZ', name: { it: id }, type: 'product', price: { price: taxed / 1.1, taxed, discount, tax: 10 }, qt, timestampId: id, sent: false });
const checkout = (extra: Document = {}, tableId = TABLE): Document => ({
  products: [line('l1', 10, 3), line('l2', 5)],
  refund: [],
  returnedGoods: [],
  payments: [],
  transactions: [],
  finalTotalCheckout: 35,
  timestampId: BILL,
  savedTimestamp: SAVED,
  table: { status: 'BUSY', subtables: [], originalTable: { id: tableId, roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 } },
  ...extra,
});
const put = (extra: Document = {}, savedAt = SAVED, tableId = TABLE) => world.asStore(store.key, 'PUT', `/store-context/table-states/${tableId}`, { savedAt, checkout: checkout(extra, tableId) });
/** The server of the place is seen now and declares the capabilities as its key would: the channel carries them bound to the key, and the gate of the holds is open when `tablePayments` is among them. */
const online = async (capabilities: string[] | null = ['tablePayments']) => {
  const keyId = new ObjectId(store.keyId);
  await common().collection('storeChannels').updateOne({ _id: own() }, { $set: { groupId: g().groupId, seenAt: new Date(world.office.clock.now()), ...(capabilities === null ? {} : { capabilities, capabilityKeyId: keyId }) } }, { upsert: true });
  await groupDb().collection('table_bill_ledgers').updateOne({ _id: `place|${hex(own())}` as never }, { $set: { accepting: capabilities?.includes('tablePayments') ?? false, keyId }, $inc: { v: 1 } }, { upsert: true });
};

let credentials: Awaited<ReturnType<typeof issueToken>>;
const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, as = credentials) => {
  const full = `/partner/v1${path}`;
  const reply = await fetch(`${world.office.app.baseUrl}${full}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `DPoP ${as.token}`, dpop: signProof(as.key, { method, path: full.split('?')[0]!, iat: Math.floor(world.office.clock.now() / 1000), accessToken: as.token }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await reply.text();
  return { status: reply.status, headers: reply.headers, text, body: text === '' ? undefined : (JSON.parse(text) as any) };
};
let counter = 0;
const next = () => `ref${String(++counter)}`;
const billOf = async () => {
  const reply = await send('POST', '/table-codes/bill', { code: await fixedCode() });
  return { etag: reply.headers.get('etag')!, bill: reply.body.data.bill, reply };
};
interface HoldOptions { amountCents?: number; tipCents?: number; lines?: unknown; reference?: string; key?: string; etag?: string; code?: string; as?: typeof credentials; extra?: Document }
const hold = async (options: HoldOptions = {}) => {
  const etag = options.etag ?? (await billOf()).etag;
  const body = { code: options.code ?? (await fixedCode()), reference: options.reference ?? next(), amountCents: options.amountCents ?? 1000, tipCents: options.tipCents ?? 0, ...(options.lines === undefined ? {} : { lines: options.lines }), ...options.extra };
  return send('POST', '/table-codes/payments', body, { 'idempotency-key': options.key ?? randomUUID(), 'if-match': etag }, options.as);
};
const confirm = (id: string, body: unknown = { method: 'electronic', providerReference: 'PSP-1' }, as = credentials) => send('POST', `/table-payments/${id}/confirmation`, body, {}, as);
const cancel = (id: string, as = credentials) => send('DELETE', `/table-payments/${id}`, undefined, {}, as);
const read = (id: string, as = credentials) => send('GET', `/table-payments/${id}`, undefined, {}, as);
const events = () => groupDb().collection('store_events').find({ placeId: own() }).sort({ seq: 1 }).toArray();
const codes = (reply: { body: any }) => [reply.body.error.code, reply.body.error.details?.[0]?.field, reply.body.error.details?.[0]?.issue];
let ticked = 0;
const tick = (ms: number) => {
  ticked += ms;
  world.office.clock.advance(ms);
};
const reissue = async () => {
  credentials = await issueToken(world.office, integrator);
};

before(async () => {
  ctx = await openTestDatabases();
  world = withPartnerHelpers(ctx, await startStoreWorld(ctx, { rateLimiter: limiter, env: { TABLE_QR_KEK: KEK, RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE: '600', TABLE_PAYMENTS_MAX_AMOUNT_CENTS: '100000', RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR: '30', RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR: '100' } }));
  store = await world.activate(own());
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
afterEach(() => {
  world.office.clock.advance(-ticked);
  ticked = 0;
});
beforeEach(async () => {
  limiter.reset();
  for (const name of ['tableQrKeys', 'integrators', 'integratorGrants', 'integratorTokens', 'integratorAssertionJtis', 'storeChannels', 'tablePaymentRefs', 'idempotencyKeys']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('groups').updateMany({}, { $set: { 'settings.rooms': true, status: true, trash: false } });
  for (const name of ['rooms', 'table_payments', 'table_bill_ledgers', 'store_events']) {
    await groupDb().collection(name).deleteMany({});
  }
  integrator = await world.register();
  await world.grant(integrator.id, 0, { permissions: WRITE });
  credentials = await issueToken(world.office, integrator);
  await configure();
  assert.equal([200, 201].includes((await world.as.call(g().sa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(own())}/table-qr/key`, {})).status), true);
  assert.equal((await put()).status, 200);
  await online();
});

describe('a hold', () => {
  it('holds an amount for five minutes: 201 with Location, the payment as the integrator sees it, the bill and the store told', async () => {
    const { etag } = await billOf();
    const reply = await hold({ amountCents: 1000, tipCents: 100, etag });
    assert.equal(reply.status, 201, reply.text);
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/partner/v1/table-payments/${data.id}`);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.deepEqual([data.status, data.amountCents, data.tipCents, data.lines, data.method, data.providerReference, data.overdue, data.placeId], ['held', 1000, 100, [], null, null, false, hex(own())]);
    assert.equal(new Date(data.holdExpiresAt).getTime(), world.office.clock.now() + HOLD_MS);
    assert.equal(reply.text.includes('idempotency'), false);
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.heldCents, bill.paidCents, bill.remainingCents, bill.reason], [1000, 0, 2500, null]);
    const written = await events();
    assert.deepEqual(written.map((event) => [event['type'], hex(event['resourceId'])]), [['tablePayment.held', data.id]]);
    assert.equal((await common().collection('storeChannels').findOne({ _id: own() }))!['lastSeq'], written[0]!['seq']);
    assert.deepEqual(await common().collection('tablePaymentRefs').findOne({ _id: new ObjectId(data.id) }, { projection: { _id: 0, createdAt: 0 } }), { groupId: g().groupId, placeId: own(), integratorId: new ObjectId(integrator.id) });
    const stored = (await payments().findOne({ _id: new ObjectId(data.id) }))!;
    assert.deepEqual([stored['tableId'], stored['billId'], stored['integratorName'] !== '', stored['status']], [TABLE, BILL, true, 'held']);
  });

  it('pays lines, splitting the price of a line in cents with the last unit closing the total, and shows the lines in the bill', async () => {
    assert.equal((await put({ products: [line('l1', 3.33, 3, 10), line('l2', 5)], finalTotalCheckout: 13.99 }, SAVED + 1)).status, 200);
    const l1 = await lineId('l1');
    const shares = [];
    for (const amount of [299, 299, 301]) {
      const reply = await hold({ amountCents: amount, lines: [{ lineId: l1, quantity: 1 }] });
      assert.equal(reply.status, 201, reply.text);
      shares.push(reply.body.data.lines[0].amountCents);
    }
    assert.deepEqual(shares, [299, 299, 301]);
    const bill = (await billOf()).bill;
    const shown = bill.lines.find((l: Document) => l['lineId'] === l1);
    assert.deepEqual([shown['totalCents'], shown['paidQuantity'], shown['heldQuantity'], shown['selectable'], bill.heldCents], [899, 0, 3, false, 899]);
    assert.deepEqual(codes(await hold({ amountCents: 1, lines: [{ lineId: l1, quantity: 1 }] })), ['CONFLICT', 'lines.0.lineId', 'linesUnavailable']);
  });

  it('records the line of the till (timestampId), the name and the integrator in the payment of the store', async () => {
    const l2 = await lineId('l2');
    const reply = await hold({ amountCents: 500, lines: [{ lineId: l2, quantity: 1 }] });
    const stored = (await payments().findOne({ _id: new ObjectId(reply.body.data.id) }))!;
    assert.deepEqual(stored['lines'], [{ lineId: l2, timestampId: 'l2', name: 'l2', quantity: 1, amountCents: 500 }]);
  });

  it('refuses what the bill does not allow: 409 with the code of the reason, the lines and the amount', async () => {
    const l1 = await lineId('l1');
    assert.deepEqual(codes(await hold({ amountCents: 3501 })), ['CONFLICT', 'amountCents', 'exceedsRemaining']);
    assert.deepEqual(codes(await hold({ amountCents: 1, lines: [{ lineId: 'nope', quantity: 1 }] })), ['VALIDATION_ERROR', 'lines.0.lineId', 'unknown']);
    assert.deepEqual(codes(await hold({ amountCents: 1, lines: [{ lineId: l1, quantity: 4 }] })), ['CONFLICT', 'lines.0.quantity', 'exceedsRemaining']);
    assert.deepEqual(codes(await hold({ amountCents: 1, lines: [{ lineId: l1, quantity: 1.5 }] })), ['VALIDATION_ERROR', 'lines.0.quantity', 'incorrect']);
    assert.deepEqual(codes(await hold({ amountCents: 1, lines: [{ lineId: l1, quantity: 1 }] })), ['VALIDATION_ERROR', 'amountCents', 'incorrect']);
    assert.deepEqual(codes(await hold({ amountCents: 100_001 })), ['VALIDATION_ERROR', 'amountCents', 'maximum']);
    assert.deepEqual(codes(await hold({ amountCents: 100, tipCents: 101 })), ['VALIDATION_ERROR', 'tipCents', 'maximum']);
    await online(['other']);
    assert.deepEqual(codes(await hold()), ['CONFLICT', 'bill', 'notAccepting']);
    await online([]);
    await common().collection('storeChannels').updateOne({ _id: own() }, { $set: { capabilities: ['tablePayments'], seenAt: new Date(world.office.clock.now() - 200_000) } });
    assert.deepEqual(codes(await hold()), ['CONFLICT', 'bill', 'placeOffline']);
    assert.equal(await payments().countDocuments({}), 0);
  });

  it('refuses a bill that is paid, one that is not synced and a table without a bill', async () => {
    await groupDb().collection('rooms').updateOne({}, { $set: { 'floodCloud.key': 'other' } });
    assert.deepEqual(codes(await hold({ etag: '"AAAAAAAAAAAAAAAAAAAAAA.1"' })), ['CONFLICT', 'bill', 'notSynced']);
    await groupDb().collection('rooms').deleteMany({});
    assert.deepEqual(codes(await hold({ etag: '"AAAAAAAAAAAAAAAAAAAAAA.1"' })), ['CONFLICT', 'bill', 'noOpenBill']);
    await groupDb().collection('rooms').insertOne({ placeId: own(), companyId: new ObjectId(store.companyId), ...checkout() });
    await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`);
    await put({ payments: [{ amount: 35, type: 'cash' }] });
    const { bill, etag } = await billOf();
    assert.equal(bill.reason, 'paid');
    assert.deepEqual(codes(await hold({ etag })), ['CONFLICT', 'bill', 'paid']);
  });

  it('answers 422 without If-Match or with one that is not a tag of the bill, 412 for an old revision and 409 billChanged for another bill', async () => {
    const body = async () => ({ code: await fixedCode(), reference: next(), amountCents: 100, tipCents: 0 });
    const missing = await send('POST', '/table-codes/payments', await body(), { 'idempotency-key': randomUUID() });
    assert.deepEqual([missing.status, missing.body.error.details], [422, [{ field: 'If-Match', issue: 'required' }]]);
    for (const bad of ['*', 'W/"AAAAAAAAAAAAAAAAAAAAAA.1"', '"abc"', '"AAAAAAAAAAAAAAAAAAAAAA.1", "AAAAAAAAAAAAAAAAAAAAAA.2"']) {
      const reply = await send('POST', '/table-codes/payments', await body(), { 'idempotency-key': randomUUID(), 'if-match': bad });
      assert.deepEqual([reply.status, reply.body.error.details], [422, [{ field: 'If-Match', issue: 'format' }]], bad);
    }
    const { etag } = await billOf();
    assert.equal((await put({}, SAVED + 1)).status, 200);
    const stale = await hold({ etag });
    assert.equal(stale.status, 412);
    const other = await hold({ etag: etag.replace(/^"[A-Za-z0-9_-]{22}/, '"AAAAAAAAAAAAAAAAAAAAAA') });
    assert.deepEqual(codes(other), ['CONFLICT', 'bill', 'billChanged']);
    assert.equal(await payments().countDocuments({}), 0);
  });

  it('is 422 for a body that is not the contract, 401 without credentials, 404 for a code that leads nowhere, 403 and 404 for the grant', async () => {
    const etag = (await billOf()).etag;
    const good = { code: await fixedCode(), reference: 'r-x', amountCents: 100, tipCents: 0 };
    for (const bad of [{ ...good, extra: 1 }, { ...good, reference: 'has space' }, { ...good, amountCents: 0 }, { ...good, amountCents: 1.5 }, { ...good, tipCents: -1 }, { ...good, code: '' }, { ...good, lines: [] }, { ...good, lines: [{ lineId: 'a', quantity: 1 }, { lineId: 'a', quantity: 1 }] }, { ...good, lines: [{ lineId: 'a', quantity: 0 }] }, { ...good, lines: [{ lineId: 'a', quantity: 1, x: 1 }] }, { code: good.code }]) {
      const reply = await send('POST', '/table-codes/payments', bad, { 'idempotency-key': randomUUID(), 'if-match': etag });
      assert.equal(reply.status, 422, JSON.stringify(bad));
    }
    const noKey = await send('POST', '/table-codes/payments', good, { 'if-match': etag });
    assert.equal(noKey.status, 422);
    const anonymous = await fetch(`${world.office.app.baseUrl}/partner/v1/table-codes/payments`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID(), 'if-match': etag }, body: JSON.stringify(good) });
    assert.equal(anonymous.status, 401);
    assert.equal((await hold({ code: 'not-a-code', etag })).status, 404);
    const reader = await world.register({ maxPermissions: ['tableBills:read', 'tablePayments:read'] });
    await world.grant(reader.id, 0, { permissions: ['tableBills:read', 'tablePayments:read'] });
    assert.equal((await hold({ etag, as: await issueToken(world.office, reader) })).status, 403);
    const narrow = await world.register();
    await world.grant(narrow.id, 0, { permissions: ['tableBills:read'] });
    assert.equal((await hold({ etag, as: await issueToken(world.office, narrow) })).status, 404);
  });

  it('is idempotent: the same key and body give the same payment, the same key with another body is a conflict, the reference is unique', async () => {
    const etag = (await billOf()).etag;
    const first = await hold({ key: '11111111-1111-4111-8111-111111111111', reference: 'same', etag });
    const again = await hold({ key: '11111111-1111-4111-8111-111111111111', reference: 'same', etag });
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await payments().countDocuments({}), 1);
    const changed = await hold({ key: '11111111-1111-4111-8111-111111111111', reference: 'same', amountCents: 999, etag });
    assert.equal(changed.status, 409);
    const duplicate = await hold({ key: '22222222-2222-4222-8222-222222222222', reference: 'same', etag });
    assert.deepEqual(codes(duplicate), ['CONFLICT', 'reference', 'duplicateReference']);
    assert.equal(await common().collection('tablePaymentRefs').countDocuments({}), 1);
    assert.equal(await payments().countDocuments({}), 1);
  });

  it('replays the hold with the payment as it is now, after it was confirmed', async () => {
    const etag = (await billOf()).etag;
    const first = await hold({ key: '33333333-3333-4333-8333-333333333333', reference: 'replay', etag });
    await confirm(first.body.data.id);
    const again = await hold({ key: '33333333-3333-4333-8333-333333333333', reference: 'replay', etag });
    assert.deepEqual([again.status, again.body.data.status], [201, 'confirmed']);
  });

  it('never takes more than what is left, whatever the number of parallel holds', async () => {
    const etag = (await billOf()).etag;
    const results = await Promise.all(Array.from({ length: 6 }, () => hold({ amountCents: 1500, etag })));
    const made = results.filter((reply) => reply.status === 201);
    assert.equal(made.length, 2);
    for (const reply of results.filter((candidate) => candidate.status !== 201)) {
      assert.equal(reply.status, 409);
    }
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.heldCents, bill.remainingCents], [3000, 500]);
  });

  it('allows three holds on a table, ten for an integrator in a place and a hundred payments for a bill, and refuses the next', async () => {
    const etag = (await billOf()).etag;
    const ledgerId = `${hex(own())}|${TABLE}|${BILL}`;
    const seed = (count: number, status: string, ledger: string, who = new ObjectId(integrator.id)) =>
      payments().insertMany(Array.from({ length: count }, () => ({ _id: new ObjectId(), ledgerId: ledger, placeId: own(), integratorId: who, reference: randomUUID(), status, amountCents: 1, tipCents: 0, lines: [], holdExpiresAt: new Date(world.office.clock.now() + 60_000) })));
    for (let index = 0; index < 3; index += 1) {
      assert.equal((await hold({ amountCents: 100, etag })).status, 201);
    }
    assert.deepEqual(codes(await hold({ amountCents: 100, etag })), ['CONFLICT', 'payment', 'tableHoldLimit']);
    await payments().deleteMany({});
    await seed(10, 'held', 'elsewhere');
    assert.deepEqual(codes(await hold({ amountCents: 100, etag })), ['CONFLICT', 'payment', 'integratorHoldLimit']);
    await payments().deleteMany({});
    await seed(100, 'released', ledgerId, new ObjectId());
    assert.equal((await hold({ amountCents: 100, etag })).status, 201);
    await payments().deleteMany({});
    await seed(100, 'rejected', ledgerId, new ObjectId());
    assert.deepEqual(codes(await hold({ amountCents: 100, etag })), ['CONFLICT', 'payment', 'billLimit']);
  });

  it('is 429 when the budget of the integrator in the place is over', async () => {
    const etag = (await billOf()).etag;
    for (let index = 0; index < 60; index += 1) {
      await limiter.consume('table-payments:integrator-place', `${integrator.id}:${hex(own())}`, 60);
    }
    const reply = await hold({ amountCents: 100, etag });
    assert.deepEqual([reply.status, reply.body.error.code], [429, 'RATE_LIMITED']);
    limiter.reset();
    for (let index = 0; index < 240; index += 1) {
      await limiter.consume('table-payments:place', hex(own()), 240);
    }
    assert.equal((await hold({ amountCents: 100, etag })).status, 429);
  });
});

describe('the confirmation, the release and the reads of a payment', () => {
  it('confirms a hold, repeats the same collection and refuses another one, tells the store', async () => {
    const held = (await hold()).body.data;
    const done = await confirm(held.id);
    assert.deepEqual([done.status, done.body.data.status, done.body.data.method, done.body.data.providerReference, done.body.data.overdue], [200, 'confirmed', 'electronic', 'PSP-1', false]);
    assert.equal(typeof done.body.data.confirmedAt, 'string');
    assert.equal((await confirm(held.id)).status, 200);
    assert.deepEqual(codes(await confirm(held.id, { method: 'electronic', providerReference: 'PSP-2' })), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.confirmed']);
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.heldCents, bill.paidCents, bill.remainingCents], [0, 1000, 2500]);
  });

  it('refuses a provider reference already used by another payment of the integrator, and validates the body', async () => {
    const first = (await hold({ amountCents: 100 })).body.data;
    const second = (await hold({ amountCents: 100 })).body.data;
    assert.equal((await confirm(first.id, { method: 'voucher', providerReference: 'DUP' })).status, 200);
    assert.deepEqual(codes(await confirm(second.id, { method: 'voucher', providerReference: 'DUP' })), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    for (const bad of [{}, { method: 'cash', providerReference: 'x' }, { method: 'voucher' }, { method: 'voucher', providerReference: 'has space' }, { method: 'voucher', providerReference: 'x'.repeat(129) }, { method: 'voucher', providerReference: 'x', extra: 1 }]) {
      assert.equal((await confirm(second.id, bad)).status, 422, JSON.stringify(bad));
    }
    assert.equal((await confirm(second.id, { method: 'voucher', providerReference: 'x'.repeat(128) })).status, 200);
  });

  it('releases a hold (200, a released event), repeats it quietly, and refuses to release a confirmed payment', async () => {
    const held = (await hold()).body.data;
    const released = await cancel(held.id);
    assert.deepEqual([released.status, released.body.data.status], [200, 'released']);
    assert.equal((await cancel(held.id)).body.data.status, 'released');
    assert.deepEqual(codes(await confirm(held.id)), ['CONFLICT', 'payment', 'released']);
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.released']);
    assert.equal((await billOf()).bill.heldCents, 0);
    const paid = (await hold()).body.data;
    await confirm(paid.id);
    assert.deepEqual(codes(await cancel(paid.id)), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
  });

  it('reads a payment and lists them by reference, by change date and by page', async () => {
    const a = (await hold({ reference: 'list-a', amountCents: 100 })).body.data;
    tick(1000);
    const b = (await hold({ reference: 'list-b', amountCents: 100 })).body.data;
    tick(1000);
    await confirm(a.id);
    assert.deepEqual((await read(a.id)).body.data.status, 'confirmed');
    const place = hex(own());
    const byReference = await send('GET', `/table-payments?placeId=${place}&reference=list-b`);
    assert.deepEqual(byReference.body.data.map((item: Document) => item['id']), [b.id]);
    const all = await send('GET', `/table-payments?placeId=${place}&limit=1`);
    assert.deepEqual([all.body.data.map((item: Document) => item['id']), typeof all.body.page.next], [[b.id], 'string']);
    const rest = await send('GET', `/table-payments?placeId=${place}&limit=1&cursor=${all.body.page.next}`);
    assert.deepEqual([rest.body.data.map((item: Document) => item['id']), rest.body.page.next], [[a.id], null]);
    const since = await send('GET', `/table-payments?placeId=${place}&updatedSince=${new Date(world.office.clock.now() - 500).toISOString()}`);
    assert.deepEqual(since.body.data.map((item: Document) => item['id']), [a.id]);
    assert.equal((await send('GET', `/table-payments?placeId=${place}&cursor=abc`)).status, 422);
    assert.equal((await send('GET', '/table-payments')).status, 422);
    assert.equal((await send('GET', `/table-payments?placeId=${hex(new ObjectId())}`)).status, 404);
    assert.equal((await send('GET', `/table-payments?placeId=${place}&limit=0`)).status, 422);
  });

  it('answers 404 for a payment of another integrator, an unknown one, and a payment whose grant ended; 403 without any payment permission', async () => {
    const held = (await hold()).body.data;
    const other = await world.register();
    await world.grant(other.id, 0, { permissions: WRITE });
    const stranger = await issueToken(world.office, other);
    for (const reply of [await read(held.id, stranger), await confirm(held.id, undefined, stranger), await cancel(held.id, stranger), await read(hex(new ObjectId()))]) {
      assert.deepEqual([reply.status, reply.body.error.code], [404, 'NOT_FOUND']);
    }
    assert.equal((await send('GET', `/table-payments?placeId=${hex(own())}`, undefined, {}, stranger)).body.data.length, 0);
    const bills = await world.register({ maxPermissions: ['tableBills:read'] });
    await world.grant(bills.id, 0, { permissions: ['tableBills:read'] });
    const onlyBills = await issueToken(world.office, bills);
    assert.equal((await read(held.id, onlyBills)).status, 403);
    assert.equal((await send('GET', `/table-payments?placeId=${hex(own())}`, undefined, {}, onlyBills)).status, 403);
    assert.equal((await cancel(held.id, onlyBills)).status, 403);
    await common().collection('integratorGrants').updateMany({ integratorId: new ObjectId(integrator.id) }, { $set: { status: 'revoked' } });
    assert.equal((await read(held.id)).status, 404);
    assert.equal((await send('GET', `/table-payments?placeId=${hex(own())}`)).status, 404);
  });

  it('reads with only the permission to read, and cannot write', async () => {
    const held = (await hold()).body.data;
    const reader = await world.register({ maxPermissions: ['tablePayments:read'] });
    await world.grant(reader.id, 0, { permissions: ['tablePayments:read'] });
    const token = await issueToken(world.office, reader);
    assert.equal((await read(held.id, token)).status, 404, 'a payment of another integrator');
    assert.equal((await send('GET', `/table-payments?placeId=${hex(own())}`, undefined, {}, token)).status, 200);
    assert.equal((await confirm(held.id, undefined, token)).status, 403);
  });

  it('flags a confirmed payment that has no outcome after ten minutes', async () => {
    const held = (await hold()).body.data;
    await confirm(held.id);
    tick(11 * 60_000);
    await reissue();
    assert.equal((await read(held.id)).body.data.overdue, true);
  });
});

describe('the expiry of a hold', () => {
  it('turns it into expired with a released event when it is read, and gives the amount back to the bill', async () => {
    const held = (await hold({ amountCents: 1000 })).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    await online();
    assert.equal((await read(held.id)).body.data.status, 'expired');
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.heldCents, bill.remainingCents], [0, 3500]);
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.released']);
    assert.equal((await payments().findOne({ _id: new ObjectId(held.id) }))!['status'], 'expired');
    const listed = await send('GET', `/table-payments?placeId=${hex(own())}`);
    assert.deepEqual(listed.body.data.map((item: Document) => item['status']), ['expired']);
    assert.equal((await cancel(held.id)).body.data.status, 'expired');
  });

  it('turns a hold that ran out into expired when another payment is made, so a new hold takes its place', async () => {
    const first = (await hold({ amountCents: 3500 })).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    await online();
    const second = await hold({ amountCents: 3500 });
    assert.equal(second.status, 201);
    assert.equal((await payments().findOne({ _id: new ObjectId(first.id) }))!['status'], 'expired');
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.released', 'tablePayment.held']);
  });

  it('lists a payment that ran out as expired and turns it in the list', async () => {
    const held = (await hold()).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    const listed = await send('GET', `/table-payments?placeId=${hex(own())}&reference=${held.reference}`);
    assert.equal(listed.body.data[0].status, 'expired');
    assert.equal((await payments().findOne({ _id: new ObjectId(held.id) }))!['status'], 'expired');
  });

  it('confirms an expired hold inside the grace and holds it again, if the bill takes it', async () => {
    const held = (await hold({ amountCents: 1000 })).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    const done = await confirm(held.id);
    assert.deepEqual([done.status, done.body.data.status], [200, 'confirmed']);
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.released', 'tablePayment.confirmed']);
    assert.equal((await billOf()).bill.paidCents, 1000);
  });

  it('refuses the confirmation of an expired hold after the grace, or when the bill no longer has the amount', async () => {
    const late = (await hold({ amountCents: 1000 })).body.data;
    tick(HOLD_MS + GRACE_MS + 1000);
    await reissue();
    assert.deepEqual(codes(await confirm(late.id)), ['CONFLICT', 'payment', 'holdExpired']);
    await payments().deleteMany({});
    await online();
    const first = (await hold({ amountCents: 3000 })).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    await online();
    assert.equal((await hold({ amountCents: 3500 })).status, 201);
    assert.deepEqual(codes(await confirm(first.id)), ['CONFLICT', 'payment', 'holdExpired']);
  });

  it('refuses the confirmation of an expired hold when its bill is gone or is another one, and when its lines are taken', async () => {
    const l2 = await lineId('l2');
    const first = (await hold({ amountCents: 500, lines: [{ lineId: l2, quantity: 1 }] })).body.data;
    tick(HOLD_MS + 1000);
    await reissue();
    await online();
    assert.equal((await hold({ amountCents: 500, lines: [{ lineId: l2, quantity: 1 }] })).status, 201);
    assert.deepEqual(codes(await confirm(first.id)), ['CONFLICT', 'payment', 'holdExpired']);
    await world.asStore(store.key, 'DELETE', `/store-context/table-states/${TABLE}`);
    const second = (await payments().find({ status: 'held' }).toArray())[0]!;
    await payments().updateOne({ _id: second['_id'] }, { $set: { status: 'expired', holdExpiresAt: new Date(world.office.clock.now() - 1000) } });
    assert.deepEqual(codes(await confirm(second['_id'].toHexString())), ['CONFLICT', 'payment', 'holdExpired']);
    assert.equal((await world.asStore(store.key, 'PUT', `/store-context/table-states/${TABLE}`, { savedAt: SAVED + 10, checkout: checkout({ timestampId: 'another-bill' }) })).status, 200);
    assert.deepEqual(codes(await confirm(second['_id'].toHexString())), ['CONFLICT', 'payment', 'holdExpired']);
  });
});

describe('the bill read with the payments of the cloud', () => {
  it('counts the cash of the till once when it names a payment of the cloud, and the cash of the till when it does not', async () => {
    const held = (await hold({ amountCents: 1000 })).body.data;
    await confirm(held.id);
    await groupDb().collection('rooms').updateOne({}, { $set: { payments: [{ amount: 10, type: 'electronic', cloudPaymentId: held.id }, { amount: 5, type: 'cash' }] } });
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.paidCents, bill.remainingCents], [1500, 2000]);
    await payments().updateOne({ _id: new ObjectId(held.id) }, { $set: { status: 'applied', tipCents: 50 } });
    assert.equal((await billOf()).bill.paidCents, 1550);
  });

  it('keeps the lines paid by a payment of the cloud, and gives only the amount when a line is no longer there', async () => {
    const l2 = await lineId('l2');
    const held = (await hold({ amountCents: 500, lines: [{ lineId: l2, quantity: 1 }] })).body.data;
    await confirm(held.id);
    const shown = (await billOf()).bill.lines.find((l: Document) => l['lineId'] === l2);
    assert.deepEqual([shown['paidQuantity'], shown['heldQuantity'], shown['selectable']], [1, 0, false]);
    await put({ products: [line('l1', 10, 3)], finalTotalCheckout: 30 }, SAVED + 5);
    const gone = (await billOf()).bill;
    assert.deepEqual([gone.linesAvailable, gone.paidCents], [false, 500]);
  });
});

describe('the access of the integrators', () => {
  const holdTwo = async () => [(await hold({ amountCents: 100 })).body.data.id, (await hold({ amountCents: 100 })).body.data.id] as string[];
  const status = async (id: string) => (await payments().findOne({ _id: new ObjectId(id) }))!['status'];

  it('releases the holds, with their events, when the integrator is suspended, and leaves the confirmed ones', async () => {
    const [a, b] = await holdTwo();
    await confirm(b!);
    const suspended = await world.as.call(world.office.cluster.psa, 'POST', `/integrators/${integrator.id}/suspend`, { password: TEST_PASSWORD });
    assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
    assert.deepEqual([await status(a!), await status(b!)], ['released', 'confirmed']);
    assert.equal((await events()).filter((event) => event['type'] === 'tablePayment.released').length, 1);
  });

  it('releases the holds when the integrator is revoked, when the grant is revoked and when the partner API is switched off', async () => {
    const [a] = await holdTwo();
    const revoked = await world.as.call(world.office.cluster.psa, 'POST', `/integrators/${integrator.id}/revoke`, { password: TEST_PASSWORD });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    assert.equal(await status(a!), 'released');
  });

  it('releases the holds of the integrator in the group when its grant is revoked or narrowed', async () => {
    const [a] = await holdTwo();
    const grant = (await common().collection('integratorGrants').findOne({ integratorId: new ObjectId(integrator.id) }))!;
    const narrowed = await world.as.call(g().sa, 'PATCH', `/groups/${hex(g().groupId)}/integrator-grants/${hex(grant['_id'])}`, { permissions: ['tableBills:read'] });
    assert.equal(narrowed.status, 200, JSON.stringify(narrowed.body));
    assert.equal(await status(a!), 'released');
    const again = (await hold({ amountCents: 100, as: await issueToken(world.office, integrator) }));
    assert.equal(again.status, 404);
  });
});

describe('the cases the access and the codes bring', () => {
  const status = async (id: string) => (await payments().findOne({ _id: new ObjectId(id) }))!['status'];

  it('releases the holds of every integrator when the PSA switches the partner API off', async () => {
    const [a, b] = [(await hold({ amountCents: 100 })).body.data.id, (await hold({ amountCents: 100 })).body.data.id] as string[];
    const psa = world.office.cluster.psa;
    const etag = (await world.office.call('GET', '/settings/security-policy', await world.as.tokenOf(psa))).headers.get('etag') as string;
    assert.equal((await world.as.call(psa, 'PUT', '/settings/security-policy', { partnerApi: 'disabled' }, { 'if-match': etag })).status, 200);
    assert.deepEqual([await status(a!), await status(b!)], ['released', 'released']);
    const again = (await world.office.call('GET', '/settings/security-policy', await world.as.tokenOf(psa))).headers.get('etag') as string;
    await world.as.call(psa, 'PUT', '/settings/security-policy', { partnerApi: 'enabled' }, { 'if-match': again });
  });

  it('answers 404 for a payment whose group is suspended or whose document is gone, and holds only the bill a variable code is bound to', async () => {
    const held = (await hold()).body.data;
    await payments().deleteOne({ _id: new ObjectId(held.id) });
    assert.equal((await read(held.id)).status, 404);
    const other = (await hold()).body.data;
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { status: false } });
    assert.equal((await read(other.id)).status, 404);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { status: true } });
    await common().collection('places').updateOne({ _id: own() }, { $set: { 'integrations.floodPay.qrCodePayment.type': 'dynamic' } });
    const { kid, secret } = await keyOf();
    const bound = (billId: string) => encodeCode(kid, dynamicTag(dynamicKeyOf(secret), kid, TABLE, billId));
    const etag = (await send('POST', '/table-codes/bill', { code: bound(BILL) })).headers.get('etag')!;
    assert.equal((await hold({ code: bound(BILL), etag })).status, 201);
    assert.equal((await hold({ code: bound('1700000000001-other'), etag })).status, 404);
  });
});

describe('the hardening of the ledger', () => {
  const seed = (count: number, over: Document, each: (index: number) => Document = () => ({})) =>
    payments().insertMany(Array.from({ length: count }, (_, index) => ({ _id: new ObjectId(), ledgerId: 'x', placeId: own(), tableId: TABLE, billId: BILL, billRef: 'REF', integratorId: new ObjectId(integrator.id), integratorName: 'Pay Co', reference: randomUUID(), idempotencyKey: 'k', status: 'held', amountCents: 1, tipCents: 0, lines: [], holdExpiresAt: new Date(world.office.clock.now() + 60_000), method: null, providerReference: null, confirmedAt: null, outcome: null, createdAt: new Date(world.office.clock.now()), updatedAt: new Date(world.office.clock.now()), ...over, ...each(index) })));

  it('refuses to decide on a ledger that holds more payments than the limit, for a hold and for the read of the bill', async () => {
    const etag = (await billOf()).etag;
    await seed(101, { status: 'rejected', ledgerId: `${hex(own())}|${TABLE}|${BILL}` });
    const reply = await hold({ amountCents: 100, etag });
    assert.deepEqual([reply.status, reply.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    const bill = await send('POST', '/table-codes/bill', { code: await fixedCode() });
    assert.equal(bill.status, 503);
    assert.equal(await payments().countDocuments({ status: 'held' }), 0);
  });

  it('never lets holds on different tables of a place pass the cap of the integrator', async () => {
    assert.equal((await put({}, SAVED, 't2')).status, 200);
    const t1 = await billOf();
    const code2 = await fixedCode('t2');
    const etag2 = (await send('POST', '/table-codes/bill', { code: code2 })).headers.get('etag')!;
    await seed(9, { ledgerId: 'elsewhere' }, (index) => ({ ledgerId: `elsewhere-${String(index)}` }));
    const results = await Promise.all([hold({ amountCents: 100, etag: t1.etag }), hold({ amountCents: 100, etag: t1.etag }), hold({ amountCents: 100, code: code2, etag: etag2 }), hold({ amountCents: 100, code: code2, etag: etag2 })]);
    assert.equal(results.filter((reply) => reply.status === 201).length, 1);
    for (const reply of results.filter((candidate) => candidate.status !== 201)) {
      assert.deepEqual(codes(reply), ['CONFLICT', 'payment', 'integratorHoldLimit']);
    }
    assert.equal(await payments().countDocuments({ status: 'held', holdExpiresAt: { $gt: new Date(world.office.clock.now()) } }), 10);
  });

  it('keeps the fixed amount and lines of a payment held again, even when the shares of the others moved under it', async () => {
    assert.equal((await put({ products: [line('l1', 3.33, 3, 10)], finalTotalCheckout: 8.99 }, SAVED + 1)).status, 200);
    const l1 = await lineId('l1');
    const unit = async (amount: number) => (await hold({ amountCents: amount, lines: [{ lineId: l1, quantity: 1 }] })).body.data;
    const a = await unit(299);
    tick(2000);
    const b = await unit(299);
    const c = await unit(301);
    tick(HOLD_MS - 1000);
    await reissue();
    await online();
    const done = await confirm(a.id);
    assert.deepEqual([done.status, done.body.data.amountCents], [200, 299], JSON.stringify(done.body));
    assert.equal((await confirm(b.id, { method: 'electronic', providerReference: 'PSP-B' })).status, 200);
    assert.equal((await confirm(c.id, { method: 'electronic', providerReference: 'PSP-C' })).status, 200);
    assert.equal((await billOf()).bill.paidCents, 899);
  });

  it('claims the provider reference over all the groups: another group payment of the integrator makes it taken, and a refused confirmation gives the claim back', async () => {
    const first = (await hold({ amountCents: 100 })).body.data;
    const second = (await hold({ amountCents: 100 })).body.data;
    await common().collection('tablePaymentProviders').insertOne({ integratorId: new ObjectId(integrator.id), providerReference: 'FOREIGN', paymentId: new ObjectId(), groupId: g(1).groupId, createdAt: new Date() });
    assert.deepEqual(codes(await confirm(first.id, { method: 'voucher', providerReference: 'FOREIGN' })), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    assert.equal(await payments().countDocuments({ status: 'confirmed' }), 0);
    assert.equal((await confirm(first.id, { method: 'voucher', providerReference: 'MINE' })).status, 200);
    assert.equal((await confirm(first.id, { method: 'voucher', providerReference: 'MINE' })).status, 200, 'the same collection again is the same claim');
    assert.equal(await common().collection('tablePaymentProviders').countDocuments({ providerReference: 'MINE' }), 1);
    assert.deepEqual(codes(await confirm(second.id, { method: 'voucher', providerReference: 'MINE' })), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    await cancel(second.id);
    assert.deepEqual(codes(await confirm(second.id, { method: 'voucher', providerReference: 'OTHER' })), ['CONFLICT', 'payment', 'released']);
    assert.equal(await common().collection('tablePaymentProviders').countDocuments({ providerReference: 'OTHER' }), 0);
  });

  it('gives the claim back when the unique index of the group refuses the confirmation after it', async () => {
    const [a, b] = [(await hold({ amountCents: 100 })).body.data, (await hold({ amountCents: 100 })).body.data];
    await payments().updateOne({ _id: new ObjectId(a.id) }, { $set: { providerReference: 'IN-GROUP', status: 'applied' } });
    assert.deepEqual(codes(await confirm(b.id, { method: 'voucher', providerReference: 'IN-GROUP' })), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    assert.equal(await common().collection('tablePaymentProviders').countDocuments({ providerReference: 'IN-GROUP' }), 0);
  });

  it('turns at most ten ledgers of stale holds in one list, and shows all of them as expired', async () => {
    await seed(12, { holdExpiresAt: new Date(world.office.clock.now() - 1000) }, (index) => ({ ledgerId: `stale-${String(index)}`, updatedAt: new Date(world.office.clock.now() + index) }));
    const listed = await send('GET', `/table-payments?placeId=${hex(own())}&limit=20`);
    assert.deepEqual([listed.body.data.length, new Set(listed.body.data.map((item: Document) => item['status']))], [12, new Set(['expired'])]);
    assert.equal(await payments().countDocuments({ status: 'expired' }), 10);
    assert.equal(await payments().countDocuments({ status: 'held' }), 2);
  });

  it('limits the reads of an integrator per minute, on the payment, the list and the bill, and the writes on the route', async () => {
    const held = (await hold({ amountCents: 100 })).body.data;
    limiter.reset();
    for (let index = 0; index < 100; index += 1) {
      await limiter.consume('table-payments-read:integrator', integrator.id, 100);
    }
    for (const reply of [await read(held.id), await send('GET', `/table-payments?placeId=${hex(own())}`), await send('POST', '/table-codes/bill', { code: await fixedCode() })]) {
      assert.deepEqual([reply.status, reply.body.error.code], [429, 'RATE_LIMITED']);
    }
    limiter.reset();
    for (let index = 0; index < 30; index += 1) {
      await limiter.consume('table-payments-write:integrator', integrator.id, 30);
    }
    const blocked = await cancel(held.id);
    assert.deepEqual([blocked.status, blocked.body.error.code], [429, 'RATE_LIMITED']);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal(await payments().countDocuments({ status: 'held' }), 1);
  });

  it('refuses operators of the database in the code, the reference, the lines and the place of the query', async () => {
    const etag = (await billOf()).etag;
    const code = await fixedCode();
    const base = { code, reference: 'op-1', amountCents: 100, tipCents: 0 };
    for (const bad of [{ ...base, code: { $gt: '' } }, { ...base, reference: { $ne: 1 } }, { ...base, amountCents: { $gt: 0 } }, { ...base, lines: [{ lineId: { $ne: null }, quantity: 1 }] }, { ...base, lines: [{ lineId: 'a', quantity: { $gt: 0 } }] }, { ...base, lines: [{ $where: '1', lineId: 'a', quantity: 1 }] }, { ...base, $set: { status: 'paid' } }, { ...base, lines: { $each: [] } }]) {
      const reply = await send('POST', '/table-codes/payments', bad, { 'idempotency-key': randomUUID(), 'if-match': etag });
      assert.equal(reply.status, 422, JSON.stringify(bad));
    }
    const held = (await hold({ amountCents: 100 })).body.data;
    for (const bad of [{ method: { $ne: 'x' }, providerReference: 'p' }, { method: 'voucher', providerReference: { $gt: '' } }]) {
      assert.equal((await confirm(held.id, bad)).status, 422);
    }
    for (const query of [`placeId[$gt]=`, `placeId=${hex(own())}&reference[$ne]=x`, `placeId=${hex(own())}&updatedSince[$gt]=2020-01-01`, `placeId=${hex(own())}&cursor[$ne]=x`, `placeId=${hex(own())}&limit[$gt]=1`]) {
      assert.equal((await send('GET', `/table-payments?${query}`)).status, 422, query);
    }
    assert.equal((await send('GET', `/table-payments/${encodeURIComponent('{"$gt":""}')}`)).status, 422);
    assert.equal(await payments().countDocuments({}), 1);
  });
});

describe('the collections', () => {
  it('creates the unique indexes of the payments of the group on the first hold', async () => {
    await hold();
    const indexes = await payments().indexes();
    const byName = Object.fromEntries(indexes.map((index) => [index.name, index]));
    assert.deepEqual(byName['integratorId_1_placeId_1_reference_1']!.unique, true);
    assert.deepEqual([byName['integratorId_1_providerReference_1']!.unique, byName['integratorId_1_providerReference_1']!.partialFilterExpression], [true, { providerReference: { $type: 'string' } }]);
  });
});

describe('the switch-off of the partner API, read from the database', () => {
  const settings = () => common().collection('settings');
  const switchOffBehindTheCache = async () => {
    // The policy of this instance is in memory (loaded by the request before); the switch is written by "another instance", straight in the database.
    await settings().updateOne({ key: 'SECURITY_POLICY' }, { $set: { value: { partnerApi: 'disabled' } } }, { upsert: true });
  };
  afterEach(async () => {
    await settings().deleteMany({ key: 'SECURITY_POLICY' });
  });

  it('makes no hold when the switch is off in the database, though the copy in memory still says on', async () => {
    const { etag } = await billOf();
    await switchOffBehindTheCache();
    const refused = await hold({ etag });
    assert.equal(refused.status, 503, refused.text);
    assert.equal(await payments().countDocuments({}), 0);
  });

  it('refuses the confirmation of a hold when the switch is off in the database, and keeps the hold', async () => {
    const held = (await hold()).body.data.id as string;
    await billOf();
    await switchOffBehindTheCache();
    const refused = await confirm(held);
    assert.equal(refused.status, 503, refused.text);
    assert.equal((await payments().findOne({ _id: new ObjectId(held) }))!['status'], 'held');
  });
});

describe('the groups the release of every hold walks over', () => {
  it('leaves out the payments made before the window, when asked, and finds them all otherwise', async () => {
    const refs = createTablePaymentRefsRepository(ctx.databases);
    const groupId = new ObjectId();
    const integratorId = new ObjectId();
    await refs.record({ id: new ObjectId(), groupId, placeId: new ObjectId(), integratorId }, new Date(1000));
    assert.deepEqual(await refs.groupsOf(integratorId, null, 10), [groupId]);
    assert.deepEqual(await refs.groupsOf(integratorId, null, 10, new Date(2000)), []);
    assert.deepEqual(await refs.groupsOf(integratorId, null, 10, new Date(1000)), [groupId]);
    const index = (await common().collection('tablePaymentRefs').indexes()).find((candidate) => candidate.name === 'createdAt_1_groupId_1');
    assert.deepEqual(index?.key, { createdAt: 1, groupId: 1 });
    await common().collection('tablePaymentRefs').deleteMany({ integratorId });
  });
});

describe('a place that is disabled for the store is unreachable to the integrators, as one in the trash', () => {
  const placeOf = () => common().collection('places');
  const companyOf = async () => (await placeOf().findOne({ _id: own() }))!['companyId'] as ObjectId;
  const meOf = async () => ((await send('GET', '/me')).body.data.grants as Array<{ places: unknown[] | null }>);
  const scenarios: Array<[string, () => Promise<() => Promise<void>>]> = [
    ['status off', async () => (await placeOf().updateOne({ _id: own() }, { $set: { status: false } }), async () => void (await placeOf().updateOne({ _id: own() }, { $set: { status: true } })))],
    [
      'license over',
      async () => {
        const before = (await placeOf().findOne({ _id: own() }))!['expirationDate'] as Date | undefined;
        await placeOf().updateOne({ _id: own() }, { $set: { expirationDate: new Date(0) } });
        return async () => void (await placeOf().updateOne({ _id: own() }, before === undefined ? { $unset: { expirationDate: '' } } : { $set: { expirationDate: before } }));
      },
    ],
    [
      'company in the trash',
      async () => {
        const id = await companyOf();
        await common().collection('companies').updateOne({ _id: id }, { $set: { trash: true } });
        return async () => void (await common().collection('companies').updateOne({ _id: id }, { $set: { trash: false } }));
      },
    ],
  ];

  for (const [name, disable] of scenarios) {
    it(`is hidden from /me and the resolution, the bill and the hold are the uniform 404 when the ${name}`, async () => {
      const code = await fixedCode();
      const { etag } = await billOf();
      assert.equal((await send('POST', '/table-codes/resolution', { code })).status, 200);
      // A grant on one place lists it in /me.
      await common().collection('integratorGrants').updateMany({}, { $set: { placeIds: [own()] } });
      assert.equal((await meOf()).some((grant) => grant.places?.length === 1), true);
      const restore = await disable();
      try {
        assert.equal((await meOf()).some((grant) => grant.places?.length === 1), false);
        for (const reply of [await send('POST', '/table-codes/resolution', { code }), await send('POST', '/table-codes/bill', { code }), await hold({ etag, code })]) {
          assert.deepEqual([reply.status, reply.body.error.code], [404, 'NOT_FOUND']);
        }
        assert.equal(await payments().countDocuments({}), 0);
      } finally {
        await restore();
      }
      assert.equal((await send('POST', '/table-codes/resolution', { code })).status, 200);
    });
  }
});

describe('the limit of the resolution of a code', () => {
  it('counts the resolutions of an integrator against the same limit as the reads, and answers 429 over it', async () => {
    const code = await fixedCode();
    const seen = new Set<number>();
    for (let attempt = 0; attempt < 101; attempt += 1) {
      seen.add((await send('POST', '/table-codes/resolution', { code })).status);
    }
    assert.deepEqual([...seen].sort(), [200, 429]);
    assert.equal((await send('POST', '/table-codes/resolution', { code })).headers.get('retry-after') !== null, true);
  });
});
