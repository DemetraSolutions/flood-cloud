import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { encodeCode, lineRef, staticTag } from '../../src/modules/table-qr/table-qr.rule.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { createTablePaymentRefsRepository } from '../../src/modules/table-payments/table-payments.repository.ts';
import { HOLD_MS, OVERDUE_MS } from '../../src/modules/table-payments/table-payments.types.ts';
import { Secret } from '../../src/shared/security/secret.ts';

/** The payments of the tables for the server of a point of sale (step PG5): the capability, the events with the current state, the reads, the outcome, and the whole way from the capability to a paid bill. */
const KEK = randomBytes(32).toString('base64url');
const config: TableQrConfig = { kek: { id: 'test-kek', key: new Secret(KEK) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: StoreWorld & PartnerWorld;
let integrator: RegisteredIntegrator;
let store: ActivatedKey;
let sibling: ActivatedKey;
let stranger: ActivatedKey;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const common = () => ctx.databases.common();
const groupDb = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const payments = () => groupDb().collection('table_payments');
const ledgers = () => groupDb().collection('table_bill_ledgers');
const TABLE = 'tab1abcdefghijklmnopqrstuv';
const SAVED = 1_764_844_800_000;
const BILL = '1700000000000-a_B';
const WRITE = ['tableBills:read', 'tablePayments:write', 'tablePayments:read'];
const PAYMENTS = '/store-context/table-payments';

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
const fixedCode = async () => {
  const { kid, secret } = await keyOf();
  return encodeCode(kid, staticTag(secret, kid, TABLE, 0));
};
const lineId = async (timestampId: string) => lineRef((await keyOf()).secret, TABLE, BILL, timestampId);
const line = (id: string, taxed: number, qt = 1): Document => ({ _id: hex(new ObjectId()), code: 'PZ', name: { it: id }, type: 'product', price: { price: taxed / 1.1, taxed, discount: 0, tax: 10 }, qt, timestampId: id, sent: false });
const checkout = (extra: Document = {}): Document => ({
  products: [line('l1', 10, 3), line('l2', 5)],
  refund: [],
  returnedGoods: [],
  payments: [],
  transactions: [],
  finalTotalCheckout: 35,
  timestampId: BILL,
  savedTimestamp: SAVED,
  table: { status: 'BUSY', subtables: [], originalTable: { id: TABLE, roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 } },
  ...extra,
});
const putBill = (extra: Document = {}, savedAt = SAVED) => world.asStore(store.key, 'PUT', `/store-context/table-states/${TABLE}`, { savedAt, checkout: checkout(extra) });
/** The server of the place is seen now (the capability is declared through the API, never written here). */
const seen = (at = world.office.clock.now()) => common().collection('storeChannels').updateOne({ _id: own() }, { $set: { groupId: g().groupId, seenAt: new Date(at) } }, { upsert: true });

let credentials: Awaited<ReturnType<typeof issueToken>>;
const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const full = `/partner/v1${path}`;
  const reply = await fetch(`${world.office.app.baseUrl}${full}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `DPoP ${credentials.token}`, dpop: signProof(credentials.key, { method, path: full.split('?')[0]!, iat: Math.floor(world.office.clock.now() / 1000), accessToken: credentials.token }), ...headers },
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
const hold = async (options: { amountCents?: number; tipCents?: number; lines?: unknown } = {}) => {
  const { etag } = await billOf();
  const body = { code: await fixedCode(), reference: next(), amountCents: options.amountCents ?? 1000, tipCents: options.tipCents ?? 0, ...(options.lines === undefined ? {} : { lines: options.lines }) };
  return send('POST', '/table-codes/payments', body, { 'idempotency-key': randomUUID(), 'if-match': etag });
};
const confirm = (id: string, providerReference = `PSP-${randomUUID()}`) => send('POST', `/table-payments/${id}/confirmation`, { method: 'electronic', providerReference });
const cancel = (id: string) => send('DELETE', `/table-payments/${id}`);
const read = (id: string) => send('GET', `/table-payments/${id}`);
/** A held payment, or a confirmed one. */
const made = async (confirmed = false, options: Parameters<typeof hold>[0] = {}): Promise<string> => {
  const reply = await hold(options);
  assert.equal(reply.status, 201, reply.text);
  if (confirmed) {
    assert.equal((await confirm(reply.body.data.id)).status, 200);
  }
  return reply.body.data.id as string;
};
const events = () => groupDb().collection('store_events').find({ placeId: own() }).sort({ seq: 1 }).toArray();
const codes = (reply: { body: any }) => [reply.body.error.code, reply.body.error.details?.[0]?.field, reply.body.error.details?.[0]?.issue];
const asStore = (method: string, path: string, body?: unknown, key: ActivatedKey = store) => world.asStore(key.key, method, path, body);
const capability = (enabled: boolean, key: ActivatedKey = store) => asStore('PUT', `${PAYMENTS}/capability`, { enabled }, key);
const outcome = (id: string, body: unknown, key: ActivatedKey = store) => asStore('PUT', `${PAYMENTS}/${id}/outcome`, body, key);
const stored = async (id: string) => (await payments().findOne({ _id: new ObjectId(id) }))!;
let ticked = 0;
const tick = async (ms: number) => {
  ticked += ms;
  world.office.clock.advance(ms);
  credentials = await issueToken(world.office, integrator);
};

before(async () => {
  ctx = await openTestDatabases();
  world = withPartnerHelpers(ctx, await startStoreWorld(ctx, { rateLimiter: limiter, env: { TABLE_QR_KEK: KEK, RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE: '600', RATE_LIMIT_STORE_TABLE_PAYMENTS_WRITE_PER_STORE: '40', TABLE_PAYMENTS_MAX_AMOUNT_CENTS: '100000', RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR: '60', RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR: '200' } }));
  store = await world.activate(own());
  sibling = await world.activate(g(0).otherPlaceId, 0);
  stranger = await world.activate(g(1).ownPlaceId, 1);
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
  for (const name of ['tableQrKeys', 'integrators', 'integratorGrants', 'integratorTokens', 'integratorAssertionJtis', 'storeChannels', 'tablePaymentRefs', 'tablePaymentProviders', 'idempotencyKeys']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('groups').updateMany({}, { $set: { 'settings.rooms': true, status: true, trash: false } });
  for (const name of ['rooms', 'table_payments', 'table_bill_ledgers', 'store_events', 'store_event_counters']) {
    await groupDb().collection(name).deleteMany({});
  }
  integrator = await world.register();
  await world.grant(integrator.id, 0, { permissions: WRITE });
  credentials = await issueToken(world.office, integrator);
  await configure();
  assert.equal([200, 201].includes((await world.as.call(g().sa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(own())}/table-qr/key`, {})).status), true);
  assert.equal((await putBill()).status, 200);
  await seen();
  assert.equal((await capability(true)).status, 200);
});

describe('the capability', () => {
  it('is declared and withdrawn by the store, read back, and idempotent', async () => {
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: true } });
    const off = await capability(false);
    assert.deepEqual([off.status, off.body, off.headers.get('cache-control')], [200, { data: { enabled: false } }, 'no-store']);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: false } });
    assert.equal((await capability(false)).status, 200);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: own() }))!['capabilities'], []);
    assert.equal((await capability(true)).status, 200);
    assert.equal((await capability(true)).status, 200);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: own() }))!['capabilities'], ['tablePayments']);
    assert.equal((await billOf()).bill.acceptingPayments, true);
  });

  it('is false for a place whose channel does not exist, and the withdrawal creates it', async () => {
    await common().collection('storeChannels').deleteMany({});
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: false } });
    assert.equal((await capability(false)).status, 200);
    const channel = (await common().collection('storeChannels').findOne({ _id: own() }))!;
    assert.deepEqual([channel['groupId'].equals(g().groupId), channel['capabilities'] ?? []], [true, []]);
  });

  it('closes the bill to the integrators when withdrawn: no hold is taken without it', async () => {
    assert.equal((await capability(false)).status, 200);
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.acceptingPayments, bill.reason], [false, 'notAccepting']);
    assert.deepEqual(codes(await hold()), ['CONFLICT', 'bill', 'notAccepting']);
  });

  it('releases the live holds of the place when withdrawn, with their events, and leaves the confirmed ones and the other places alone', async () => {
    const heldA = await made(false, { amountCents: 500 });
    const heldB = await made(false, { amountCents: 500 });
    const confirmed = await made(true, { amountCents: 500 });
    const released = await made(false, { amountCents: 500 });
    assert.equal((await cancel(released)).status, 200);
    const other = new ObjectId();
    await payments().insertOne({ _id: other, ledgerId: 'x', placeId: g().otherPlaceId, tableId: 't', billId: 'b', billRef: 'R', integratorId: new ObjectId(integrator.id), integratorName: 'Pay', reference: 'zz', idempotencyKey: 'k', status: 'held', amountCents: 1, tipCents: 0, lines: [], holdExpiresAt: new Date(world.office.clock.now() + HOLD_MS), method: null, providerReference: null, confirmedAt: null, outcome: null, createdAt: new Date(), updatedAt: new Date() });
    assert.equal((await capability(false)).status, 200);
    assert.deepEqual([(await stored(heldA))['status'], (await stored(heldB))['status'], (await stored(confirmed))['status']], ['released', 'released', 'confirmed']);
    assert.equal((await payments().findOne({ _id: other }))!['status'], 'held');
    const types = (await events()).map((event) => [event['type'], hex(event['resourceId'])]);
    assert.deepEqual(types.filter(([type]) => type === 'tablePayment.released').map(([, id]) => id).sort(), [heldA, heldB, released].sort());
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.heldCents, bill.paidCents], [0, 500]);
    assert.equal((await capability(false)).status, 200);
  });

  it('is forgotten at every activation, the first one included, in the transaction that stores the key', async () => {
    const fresh = g().otherPlaceId;
    await common().collection('storeChannels').updateOne({ _id: fresh }, { $set: { groupId: g().groupId, capabilities: ['tablePayments', 'other'] } }, { upsert: true });
    const first = await world.activate(fresh, 0);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: fresh }))!['capabilities'], []);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`, undefined, first)).body, { data: { enabled: false } });
    assert.equal((await capability(true, first)).status, 200);
    const again = await world.activate(fresh, 0);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: fresh }))!['capabilities'], []);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`, undefined, again)).body, { data: { enabled: false } });
    sibling = again;
    // A place that never had a channel: the activation writes nothing there.
    await common().collection('storeChannels').deleteOne({ _id: fresh });
    sibling = await world.activate(fresh, 0);
    assert.equal(await common().collection('storeChannels').countDocuments({ _id: fresh }), 0);
  });

  it('is forgotten when the key is revoked, and the old key can no longer declare it', async () => {
    assert.equal((await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()))).status, 204);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: own() }))!['capabilities'], []);
    assert.equal((await capability(true)).status, 401);
    store = await world.activate(own());
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: false } });
  });

  it('refuses a body that is not exactly the flag, a user and a missing key', async () => {
    for (const body of [{ enabled: 'yes' }, {}, { enabled: true, extra: 1 }, { enabled: null }]) {
      assert.equal((await capability(body as never)).status, 422, JSON.stringify(body));
    }
    const wrongType = await fetch(`${world.office.app.baseUrl}/v1${PAYMENTS}/capability`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'text/plain' }, body: 'enabled' });
    assert.equal(wrongType.status, 415);
    assert.equal((await world.asStore(undefined, 'PUT', `${PAYMENTS}/capability`, { enabled: true })).status, 401);
    assert.equal((await world.asStore(undefined, 'GET', `${PAYMENTS}/capability`)).status, 401);
    for (const [method, path] of [['GET', `${PAYMENTS}/capability`], ['GET', PAYMENTS + '?pending=true'], ['PUT', `${PAYMENTS}/capability`], ['GET', `${PAYMENTS}/${new ObjectId().toHexString()}`], ['PUT', `${PAYMENTS}/${new ObjectId().toHexString()}/outcome`]] as const) {
      assert.equal((await world.as.call(g().sa, method, path, method === 'PUT' ? { enabled: true } : undefined)).status, 403, `${method} ${path}`);
    }
    assert.equal((await asStore('PUT', `${PAYMENTS}/capability`, { enabled: false, pad: 'x'.repeat(2000) })).status, 413);
  });

  it('is per place: the capability of a sibling place or of another group changes nothing here', async () => {
    assert.equal((await capability(false, sibling)).status, 200);
    assert.equal((await capability(false, stranger)).status, 200);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: true } });
  });
});

describe('the events of a payment', () => {
  it('carry the current state of the payment for the store, and nothing that belongs to the integrator', async () => {
    const id = await made(true, { amountCents: 1000, tipCents: 100, lines: [{ lineId: await lineId('l1'), quantity: 1 }] });
    const reply = await asStore('GET', '/store-context/events?after=0');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const [held, confirmed] = reply.body.data;
    assert.deepEqual([held.type, confirmed.type, held.resource, confirmed.resource.kind], ['tablePayment.held', 'tablePayment.confirmed', { kind: 'tablePayment', id }, 'tablePayment']);
    const current = confirmed.current;
    assert.deepEqual(Object.keys(current).sort(), ['amountCents', 'billId', 'confirmedAt', 'createdAt', 'holdExpiresAt', 'id', 'integratorName', 'lines', 'method', 'outcome', 'overdue', 'providerReference', 'reference', 'status', 'tableId', 'tipCents', 'updatedAt']);
    assert.deepEqual([current.id, current.status, current.tableId, current.billId, current.amountCents, current.tipCents, current.method, current.outcome], [id, 'confirmed', TABLE, BILL, 1000, 100, 'electronic', null]);
    assert.deepEqual(current.lines, [{ timestampId: 'l1', name: 'l1', quantity: 1, amountCents: 1000 }]);
    assert.equal(typeof current.integratorName, 'string');
    const text = JSON.stringify(reply.body);
    const row = await stored(id);
    for (const secret of [row['idempotencyKey'], hex(row['integratorId']), row['billRef'], row['ledgerId'], credentials.token]) {
      assert.equal(text.includes(String(secret)), false);
    }
    assert.equal(held.current.status, 'confirmed', 'the event gives the state now, not the one of the event');
  });

  it('show a hold that ran out as expired and a released one as released, and give null for a payment of another place', async () => {
    const heldId = await made();
    await tick(HOLD_MS + 1_000);
    const reply = await asStore('GET', '/store-context/events?after=0');
    assert.equal(reply.body.data[0].current.status, 'expired');
    const foreign = await asStore('GET', '/store-context/events?after=0', undefined, sibling);
    assert.deepEqual(foreign.body.data, []);
    assert.equal((await asStore('GET', `${PAYMENTS}/${heldId}`, undefined, sibling)).status, 404);
  });

  it('record the delivery of a confirmed payment: the integrator sees `delivered` after the store read it, and never before', async () => {
    const id = await made(true);
    assert.equal((await read(id)).body.data.delivered, false);
    await asStore('GET', '/store-context/events?after=0');
    assert.equal((await read(id)).body.data.delivered, true);
    const first = (await stored(id))['deliveredAt'];
    await asStore('GET', '/store-context/events?after=0');
    assert.deepEqual((await stored(id))['deliveredAt'], first);
    const heldId = await made();
    await asStore('GET', '/store-context/events?after=0');
    assert.equal((await read(heldId)).body.data.delivered, false);
  });
});

describe('the read of a payment', () => {
  it('answers the payment of the place for the store, with no cache, and records the delivery of a confirmed one on the first read only', async () => {
    const id = await made(true, { tipCents: 50 });
    assert.equal((await read(id)).body.data.delivered, false);
    const first = await asStore('GET', `${PAYMENTS}/${id}`);
    assert.deepEqual([first.status, first.headers.get('cache-control'), first.body.data.id, first.body.data.status, first.body.data.billId, first.body.data.tableId, first.body.data.tipCents], [200, 'no-store', id, 'confirmed', BILL, TABLE, 50]);
    assert.equal(JSON.stringify(first.body).includes('idempotencyKey'), false);
    assert.equal((await read(id)).body.data.delivered, true);
    const at = (await stored(id))['deliveredAt'];
    assert.ok(at instanceof Date);
    const updated = (await stored(id))['updatedAt'];
    await tick(5_000);
    await asStore('GET', `${PAYMENTS}/${id}`);
    assert.deepEqual([(await stored(id))['deliveredAt'], (await stored(id))['updatedAt']], [at, updated]);
  });

  it('does not deliver a hold, and turns a hold that ran out into expired with its event', async () => {
    const id = await made();
    assert.equal((await asStore('GET', `${PAYMENTS}/${id}`)).body.data.status, 'held');
    assert.equal((await stored(id))['deliveredAt'] ?? null, null);
    await tick(HOLD_MS + 1_000);
    const reply = await asStore('GET', `${PAYMENTS}/${id}`);
    assert.equal(reply.body.data.status, 'expired');
    assert.equal((await stored(id))['status'], 'expired');
    assert.deepEqual((await events()).map((event) => event['type']), ['tablePayment.held', 'tablePayment.released']);
  });

  it('is 404 for a payment of another place or group, a payment that does not exist, and 422 for a malformed id', async () => {
    const id = await made(true);
    for (const key of [sibling, stranger]) {
      const reply = await asStore('GET', `${PAYMENTS}/${id}`, undefined, key);
      assert.deepEqual([reply.status, reply.body.error.code], [404, 'NOT_FOUND']);
    }
    assert.equal((await asStore('GET', `${PAYMENTS}/${new ObjectId().toHexString()}`)).status, 404);
    assert.deepEqual(codes(await asStore('GET', `${PAYMENTS}/not-an-id`)), ['VALIDATION_ERROR', 'paymentId', 'format']);
    assert.equal((await stored(id))['deliveredAt'] ?? null, null, 'a refused read delivers nothing');
  });
});

describe('the list of the pending payments', () => {
  it('lists the live holds and the confirmed payments without an outcome, in the order of their ids, and delivers the confirmed ones', async () => {
    const heldId = await made(false, { amountCents: 300 });
    const confirmedId = await made(true, { amountCents: 300 });
    const appliedId = await made(true, { amountCents: 300 });
    const rejectedId = await made(true, { amountCents: 300 });
    const releasedId = await made(false, { amountCents: 300 });
    await cancel(releasedId);
    assert.equal((await outcome(appliedId, { status: 'applied' })).status, 200);
    assert.equal((await outcome(rejectedId, { status: 'rejected', reason: 'billClosed' })).status, 200);
    const reply = await asStore('GET', `${PAYMENTS}?pending=true`);
    assert.deepEqual([reply.status, reply.headers.get('cache-control'), reply.body.data.map((item: Document) => item['id']), reply.body.page], [200, 'no-store', [heldId, confirmedId], { limit: 100, next: null }]);
    assert.equal((await read(confirmedId)).body.data.delivered, true);
    assert.equal((await read(heldId)).body.data.delivered, false);
    assert.equal((await stored(heldId))['deliveredAt'] ?? null, null);
  });

  it('pages with a cursor and a limit', async () => {
    const ids = [await made(true, { amountCents: 300 }), await made(true, { amountCents: 300 }), await made(true, { amountCents: 300 })];
    const first = await asStore('GET', `${PAYMENTS}?pending=true&limit=2`);
    assert.deepEqual([first.body.data.map((item: Document) => item['id']), first.body.page.limit, typeof first.body.page.next], [ids.slice(0, 2), 2, 'string']);
    const second = await asStore('GET', `${PAYMENTS}?pending=true&limit=2&cursor=${first.body.page.next}`);
    assert.deepEqual([second.body.data.map((item: Document) => item['id']), second.body.page.next], [ids.slice(2), null]);
  });

  it('turns the holds that ran out into expired (a bounded number of ledgers) and leaves them out', async () => {
    const heldId = await made();
    const confirmedId = await made(true);
    await tick(HOLD_MS + 1_000);
    const reply = await asStore('GET', `${PAYMENTS}?pending=true`);
    assert.deepEqual(reply.body.data.map((item: Document) => item['id']), [confirmedId]);
    assert.equal((await stored(heldId))['status'], 'expired');
    assert.equal((await events()).filter((event) => event['type'] === 'tablePayment.released').length, 1);
  });

  it('is the list of the place of the key only', async () => {
    await made(true);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}?pending=true`, undefined, sibling)).body.data, []);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}?pending=true`, undefined, stranger)).body.data, []);
  });

  it('refuses a query without pending=true, a limit out of range, a malformed cursor and any other parameter', async () => {
    for (const query of ['', '?pending=false', '?pending=true&limit=0', '?pending=true&limit=101', '?pending=true&cursor=zz', '?pending=true&placeId=1', '?limit=5']) {
      assert.equal((await asStore('GET', PAYMENTS + query)).status, 422, query);
    }
  });
});

describe('the outcome', () => {
  it('applies a confirmed payment: the amount and the tip are paid, the integrator reads the outcome and the table stays open until the rest is zero', async () => {
    const id = await made(true, { amountCents: 1000, tipCents: 100 });
    assert.equal((await billOf()).bill.paidCents, 1000);
    const before = (await ledgers().findOne({ _id: (await stored(id))['ledgerId'] }))!['v'];
    const reply = await outcome(id, { status: 'applied' });
    assert.deepEqual([reply.status, reply.headers.get('cache-control'), reply.body.data.status, reply.body.data.outcome.status, reply.body.data.outcome.reason], [200, 'no-store', 'applied', 'applied', null]);
    assert.equal(new Date(reply.body.data.outcome.at).getTime(), world.office.clock.now());
    assert.equal((await ledgers().findOne({ _id: (await stored(id))['ledgerId'] }))!['v'], before + 1);
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.paidCents, bill.heldCents, bill.remainingCents], [1100, 0, 2400]);
    const seenByIntegrator = (await read(id)).body.data;
    assert.deepEqual([seenByIntegrator.status, seenByIntegrator.outcome, seenByIntegrator.overdue], ['applied', reply.body.data.outcome, false]);
    assert.equal((await events()).length, 2, 'the store set the outcome itself: no event is recorded');
  });

  it('rejects a confirmed payment with a reason: the amount and the lines are free again', async () => {
    const l1 = await lineId('l1');
    const id = await made(true, { amountCents: 1000, lines: [{ lineId: l1, quantity: 1 }] });
    let bill = (await billOf()).bill;
    assert.deepEqual([bill.paidCents, bill.lines.find((item: Document) => item['lineId'] === l1)['paidQuantity']], [1000, 1]);
    const reply = await outcome(id, { status: 'rejected', reason: 'linesChanged' });
    assert.deepEqual([reply.status, reply.body.data.status, reply.body.data.outcome.reason], [200, 'rejected', 'linesChanged']);
    bill = (await billOf()).bill;
    assert.deepEqual([bill.paidCents, bill.heldCents, bill.remainingCents, bill.lines.find((item: Document) => item['lineId'] === l1)['paidQuantity']], [0, 0, 3500, 0]);
    assert.equal((await read(id)).body.data.outcome.reason, 'linesChanged');
    assert.equal((await hold({ amountCents: 3500 })).status, 201, 'the whole bill can be held again');
  });

  it('accepts every reason of the list', async () => {
    for (const reason of ['billClosed', 'billSplit', 'linesChanged', 'notApplicable']) {
      const id = await made(true, { amountCents: 100 });
      assert.equal((await outcome(id, { status: 'rejected', reason })).body.data.outcome.reason, reason);
    }
  });

  it('is idempotent for the same outcome and refuses a different one with outcomeAlreadySet', async () => {
    const applied = await made(true);
    const first = await outcome(applied, { status: 'applied' });
    const v = (await ledgers().findOne({ _id: (await stored(applied))['ledgerId'] }))!['v'];
    await tick(5_000);
    const again = await outcome(applied, { status: 'applied' });
    assert.deepEqual([again.status, again.body.data.outcome], [200, first.body.data.outcome]);
    assert.equal((await ledgers().findOne({ _id: (await stored(applied))['ledgerId'] }))!['v'], v + 1, 'the ledger is locked even by a repeat, and nothing else changes');
    assert.deepEqual((await stored(applied))['outcome'].at, new Date(first.body.data.outcome.at));
    assert.deepEqual(codes(await outcome(applied, { status: 'rejected', reason: 'billClosed' })), ['CONFLICT', 'status', 'outcomeAlreadySet']);
    const rejected = await made(true, { amountCents: 200 });
    assert.equal((await outcome(rejected, { status: 'rejected', reason: 'billClosed' })).status, 200);
    assert.equal((await outcome(rejected, { status: 'rejected', reason: 'billClosed' })).status, 200);
    assert.deepEqual(codes(await outcome(rejected, { status: 'rejected', reason: 'billSplit' })), ['CONFLICT', 'status', 'outcomeAlreadySet']);
    assert.deepEqual(codes(await outcome(rejected, { status: 'applied' })), ['CONFLICT', 'status', 'outcomeAlreadySet']);
    assert.equal((await stored(rejected))['status'], 'rejected');
  });

  it('refuses a payment that was never collected: held, released and expired are notConfirmed', async () => {
    const heldId = await made();
    assert.deepEqual(codes(await outcome(heldId, { status: 'applied' })), ['CONFLICT', 'status', 'notConfirmed']);
    const releasedId = await made();
    await cancel(releasedId);
    assert.deepEqual(codes(await outcome(releasedId, { status: 'applied' })), ['CONFLICT', 'status', 'notConfirmed']);
    await tick(HOLD_MS + 1_000);
    assert.deepEqual(codes(await outcome(heldId, { status: 'rejected', reason: 'billClosed' })), ['CONFLICT', 'status', 'notConfirmed']);
    assert.equal((await stored(heldId))['status'], 'expired', 'the hold that ran out is turned into expired by the transaction');
    assert.deepEqual(codes(await outcome(heldId, { status: 'applied' })), ['CONFLICT', 'status', 'notConfirmed']);
    assert.equal((await stored(heldId))['outcome'], null);
  });

  it('is not overdue once the till answered', async () => {
    const id = await made(true);
    await tick(OVERDUE_MS + 1_000);
    assert.equal((await read(id)).body.data.overdue, true);
    assert.equal((await asStore('GET', `${PAYMENTS}/${id}`)).body.data.overdue, true);
    assert.equal((await outcome(id, { status: 'applied' })).body.data.overdue, false);
    assert.equal((await read(id)).body.data.overdue, false);
  });

  it('refuses a body that is not a status with its reason, 422 on the field', async () => {
    const id = await made(true);
    const cases: [unknown, string, string][] = [
      [{ status: 'rejected' }, 'reason', 'required'],
      [{ status: 'applied', reason: 'billClosed' }, 'reason', 'notAllowed'],
      [{ status: 'rejected', reason: 'because' }, 'reason', 'enum'],
      [{ status: 'rejected', reason: null }, 'reason', 'type'],
      [{ status: 'confirmed' }, 'status', 'enum'],
      [{}, 'status', 'required'],
      [{ status: 'applied', extra: 1 }, 'extra', 'unknown'],
    ];
    for (const [body, field] of cases) {
      const reply = await outcome(id, body);
      assert.equal(reply.status, 422, JSON.stringify(body));
      assert.equal(reply.body.error.details[0].field, field, JSON.stringify(reply.body));
    }
    assert.equal((await stored(id))['status'], 'confirmed');
    assert.equal((await outcome(id, { status: 'applied', pad: 'x'.repeat(3000) })).status, 413);
  });

  it('is 404 for a payment of another place or group and for one that does not exist, and changes nothing there', async () => {
    const id = await made(true);
    for (const key of [sibling, stranger]) {
      assert.equal((await outcome(id, { status: 'applied' }, key)).status, 404);
    }
    assert.equal((await outcome(new ObjectId().toHexString(), { status: 'applied' })).status, 404);
    assert.deepEqual(codes(await outcome('nope', { status: 'applied' })), ['VALIDATION_ERROR', 'paymentId', 'format']);
    assert.equal((await stored(id))['status'], 'confirmed');
  });

  it('decides concurrent outcomes one at a time: one wins, the other is refused, and the ledger agrees with the winner', async () => {
    const id = await made(true, { amountCents: 1000 });
    const [applied, rejected] = await Promise.all([outcome(id, { status: 'applied' }), outcome(id, { status: 'rejected', reason: 'billClosed' })]);
    assert.deepEqual([applied.status, rejected.status].sort(), [200, 409]);
    const winner = (await stored(id))['status'] as string;
    assert.equal(winner, applied.status === 200 ? 'applied' : 'rejected');
    const bill = (await billOf()).bill;
    assert.equal(bill.paidCents, winner === 'applied' ? 1000 : 0);
  });

  it('decides an outcome and a new hold of the same bill one at a time: what is held and paid never passes the total', async () => {
    const id = await made(true, { amountCents: 2500 });
    const { etag } = await billOf();
    const body = { code: await fixedCode(), reference: next(), amountCents: 1000, tipCents: 0 };
    const [out, held] = await Promise.all([outcome(id, { status: 'rejected', reason: 'notApplicable' }), send('POST', '/table-codes/payments', body, { 'idempotency-key': randomUUID(), 'if-match': etag })]);
    assert.equal(out.status, 200);
    assert.equal([201, 409].includes(held.status), true, held.text);
    const bill = (await billOf()).bill;
    assert.equal(bill.paidCents + bill.heldCents <= 3500, true);
    assert.equal(bill.paidCents, 0);
  });

  it('keeps the integrator from touching a payment the till answered: no release of a confirmed one, no second confirmation with another reference', async () => {
    const id = await made(true);
    await outcome(id, { status: 'applied' });
    assert.deepEqual(codes(await cancel(id)), ['CONFLICT', 'providerReference', 'alreadyConfirmed']);
    assert.equal((await confirm(id, 'ANOTHER')).status, 409);
    assert.equal((await stored(id))['status'], 'applied');
  });
});

describe('the whole way', () => {
  it('the store declares the capability, the integrator holds and confirms, the store reads the event and the payment, answers applied, and the bill shows it paid', async () => {
    assert.equal((await capability(false)).status, 200);
    assert.equal((await hold()).status, 409);
    assert.equal((await capability(true)).status, 200);
    const mark = (await asStore('GET', '/store-context/events?after=0')).body.data.length;
    const id = await made(false, { amountCents: 3500, tipCents: 200 });
    assert.equal((await asStore('GET', `${PAYMENTS}?pending=true`)).body.data[0].status, 'held');
    assert.equal((await confirm(id)).status, 200);
    const feed = (await asStore('GET', `/store-context/events?after=${mark}`)).body.data;
    assert.deepEqual(feed.map((event: Document) => event['type']), ['tablePayment.held', 'tablePayment.confirmed']);
    assert.equal(feed[1].current.status, 'confirmed');
    assert.equal((await read(id)).body.data.delivered, true);
    const detail = (await asStore('GET', `${PAYMENTS}/${id}`)).body.data;
    assert.deepEqual([detail.amountCents, detail.tipCents, detail.billId], [3500, 200, BILL]);
    assert.equal((await outcome(id, { status: 'applied' })).status, 200);
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.paidCents, bill.remainingCents, bill.reason], [3700, 0, 'paid']);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}?pending=true`)).body.data, []);
    assert.equal((await read(id)).body.data.outcome.status, 'applied');
  });
});

describe('the claim of a collection at a provider', () => {
  it('is new the first time, the same for the payment that holds it, taken for another one, and free again once given back', async () => {
    const refs = createTablePaymentRefsRepository(ctx.databases);
    const claim = { integratorId: new ObjectId(), providerReference: 'PSP-claim', paymentId: new ObjectId(), groupId: g().groupId };
    assert.deepEqual([await refs.claimProvider(claim, new Date()), await refs.claimProvider(claim, new Date()), await refs.claimProvider({ ...claim, paymentId: new ObjectId() }, new Date())], ['new', 'same', 'taken']);
    await refs.releaseProvider(claim.integratorId, claim.providerReference, claim.paymentId);
    assert.equal(await refs.claimProvider({ ...claim, paymentId: new ObjectId() }, new Date()), 'new');
  });
});

const gateOf = () => ledgers().findOne({ _id: `place|${hex(own())}` as never });

describe('the gate of the holds', () => {
  it('decides the holds in the group database: a closed or missing gate refuses them whatever the channel says, and a gate of another key too', async () => {
    assert.equal((await hold({ amountCents: 100 })).status, 201);
    await ledgers().updateOne({ _id: `place|${hex(own())}` as never }, { $set: { accepting: false } });
    assert.deepEqual(codes(await hold({ amountCents: 100 })), ['CONFLICT', 'bill', 'notAccepting']);
    await ledgers().updateOne({ _id: `place|${hex(own())}` as never }, { $set: { accepting: true, keyId: new ObjectId() } });
    assert.deepEqual(codes(await hold({ amountCents: 100 })), ['CONFLICT', 'bill', 'notAccepting']);
    await ledgers().deleteOne({ _id: `place|${hex(own())}` as never });
    assert.deepEqual(codes(await hold({ amountCents: 100 })), ['CONFLICT', 'bill', 'notAccepting']);
    assert.equal((await capability(true)).status, 200);
    assert.equal((await hold({ amountCents: 100 })).status, 201);
    assert.equal((await gateOf())!['accepting'], true);
  });

  it('serializes a withdrawal and the holds that run with it: when the withdrawal answers, no hold of the place is left alive', async () => {
    for (let round = 0; round < 5; round += 1) {
      assert.equal((await capability(true)).status, 200);
      const [off, ...holds] = await Promise.all([capability(false), hold({ amountCents: 100 }), hold({ amountCents: 100 }), hold({ amountCents: 100 })]);
      assert.equal(off.status, 200);
      for (const reply of holds) {
        assert.equal([201, 409].includes(reply.status), true, reply.text);
      }
      assert.equal(await payments().countDocuments({ status: 'held' }), 0, `round ${String(round)}`);
      assert.equal((await billOf()).bill.heldCents, 0);
    }
  });
});

describe('the end of the key of a store', () => {
  it('closes the gate and releases the holds of the place when the key is revoked, and leaves the confirmed payments', async () => {
    const heldId = await made(false, { amountCents: 500 });
    const confirmedId = await made(true, { amountCents: 500 });
    assert.equal((await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()))).status, 204);
    assert.deepEqual([(await stored(heldId))['status'], (await stored(confirmedId))['status'], (await gateOf())!['accepting']], ['released', 'confirmed', false]);
    assert.equal((await events()).filter((event) => event['type'] === 'tablePayment.released' && hex(event['resourceId']) === heldId).length, 1);
    store = await world.activate(own());
    assert.deepEqual(codes(await hold({ amountCents: 100 })), ['CONFLICT', 'bill', 'notAccepting']);
    assert.equal((await capability(true)).status, 200);
    assert.equal((await hold({ amountCents: 100 })).status, 201);
  });

  it('does the same when a new activation replaces the key', async () => {
    const heldId = await made(false, { amountCents: 500 });
    store = await world.activate(own());
    assert.deepEqual([(await stored(heldId))['status'], (await gateOf())!['accepting']], ['released', false]);
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: false } });
  });

  it('does not let a late declaration of the key that ended reach the key that replaced it', async () => {
    const old = new ObjectId(store.keyId);
    store = await world.activate(own());
    // What a request of the old key that was already inside would have written after the replacement.
    await createStoreEventsRepository(ctx.databases).setCapability(g().groupId, own(), 'tablePayments', true, old);
    await ledgers().updateOne({ _id: `place|${hex(own())}` as never }, { $set: { accepting: true, keyId: old } }, { upsert: true });
    assert.deepEqual((await asStore('GET', `${PAYMENTS}/capability`)).body, { data: { enabled: false } });
    const bill = (await billOf()).bill;
    assert.deepEqual([bill.acceptingPayments, bill.reason], [false, 'notAccepting']);
    assert.deepEqual(codes(await hold({ amountCents: 100 })), ['CONFLICT', 'bill', 'notAccepting']);
    assert.equal((await capability(true)).status, 200);
    assert.equal((await hold({ amountCents: 100 })).status, 201);
    assert.deepEqual((await common().collection('storeChannels').findOne({ _id: own() }))!['capabilityKeyId'], new ObjectId(store.keyId));
  });
});

describe('the protection of the routes', () => {
  const calls = (): Array<[string, string, unknown?]> => {
    const id = new ObjectId().toHexString();
    return [['GET', `${PAYMENTS}/capability`], ['PUT', `${PAYMENTS}/capability`, { enabled: true }], ['GET', `${PAYMENTS}?pending=true`], ['GET', `${PAYMENTS}/${id}`], ['PUT', `${PAYMENTS}/${id}/outcome`, { status: 'applied' }]];
  };

  it('answers STORE_DISABLED on all five routes when the place is not operational', async () => {
    const places = common().collection('places');
    await places.updateOne({ _id: own() }, { $set: { status: false } });
    try {
      for (const [method, path, body] of calls()) {
        const reply = await asStore(method, path, body);
        assert.deepEqual([reply.status, reply.body.error.code], [403, 'STORE_DISABLED'], `${method} ${path}`);
      }
    } finally {
      await places.updateOne({ _id: own() }, { $set: { status: true } });
    }
  });

  it('answers 429 when the writes of the store pass their budget, the capability and the outcomes sharing it, and the reads do not use it', async () => {
    const id = await made(true);
    const statuses: number[] = [];
    for (let index = 0; index < 45; index += 1) {
      statuses.push((await (index % 2 === 0 ? capability(true) : outcome(id, { status: 'applied' }))).status);
    }
    assert.equal(statuses.at(-1), 429);
    assert.equal(statuses.filter((status) => status === 429).length >= 5, true);
    assert.equal((await asStore('GET', `${PAYMENTS}/${id}`)).status, 200);
  });

  it('refuses operators of the database in the bodies, the query and the path, 422 and nothing written', async () => {
    const id = await made(true);
    assert.equal((await capability({ $ne: null } as never)).status, 422);
    assert.equal((await outcome(id, { status: { $ne: 'applied' } })).status, 422);
    assert.equal((await outcome(id, { status: 'rejected', reason: { $gt: '' } })).status, 422);
    assert.equal((await outcome(id, { $set: { status: 'applied' }, status: 'applied' })).status, 422);
    assert.equal((await asStore('GET', `${PAYMENTS}?pending[$ne]=1`)).status, 422);
    assert.equal((await asStore('GET', `${PAYMENTS}?pending=true&cursor[$gt]=a`)).status, 422);
    assert.equal((await asStore('GET', `${PAYMENTS}/%7B%22$ne%22:1%7D`)).status, 422);
    assert.equal((await stored(id))['status'], 'confirmed');
  });
});
