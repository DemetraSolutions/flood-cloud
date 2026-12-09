import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The orders of the integrations for the server of a point of sale (step OI): every behaviour goes through `/v1/store-context/integration-orders` with a store key, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const col = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('integration_orders');
const PATH = '/store-context/integration-orders';
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const put = (id: string, body: unknown, key = store.key) => send('PUT', `${PATH}/${id}`, body, key);
const get = (query = '', key = store.key) => send('GET', `${PATH}${query}`, undefined, key);
const one = (id: string, key = store.key) => send('GET', `${PATH}/${id}`, undefined, key);
const receipt = (id: string, body?: unknown, key = store.key) => send('PUT', `${PATH}/${id}/receipt`, body, key);
const del = (id: string, key = store.key) => send('DELETE', `${PATH}/${id}`, undefined, key);
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const issues = (reply: Awaited<ReturnType<typeof put>>): Array<[string, string]> => reply.body.error.details.map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);
const PRODUCT = hex(oid(900));
const NOW = Date.now();

/** A body the till would send. */
function body(extra: Document = {}): Document {
  return {
    provider: 'deliveroo',
    reference: 'REF-1',
    deliveryProviderReference: 'DP-1',
    priceListId: 'list-1',
    deliveryDate: '2026-12-10T12:00:00.000Z',
    deliveryType: 'delivery',
    deliveryProvider: 'rider',
    providedProvider: 'x',
    customer: { id: 'c1', fidelityCode: 'FC1', name: 'Mario', telephone: '+39', email: 'm@example.test', address: 'Via Roma' },
    note: 'no onions',
    prepaid: true,
    discountValue: 1,
    products: [{ productId: PRODUCT, price: 10, qt: 2, variants: [{ productId: hex(oid(901)), price: 1.5, type: 'p', qt: 0 }] }],
    payments: [{ id: 'p1', date: '2026-12-10T12:00:00.000Z', channel: 'web', type: 'card', amount: 22.5, products: [{ qt: 1, name: 'Pizza', price: 10 }], metadata: { tip: 1, tipAmount: 1 } }],
    ...extra,
  };
}

/** An order a provider wrote (no key of ours), with the request that must stay untouched. */
const providerOrder = (n: number, extra: Document = {}, placeId: ObjectId | string = own()): Document => ({
  _id: oid(n),
  placeId,
  provider: 'glovo',
  reference: `G-${n}`,
  customer: { name: 'Anna', address: 'Via Po' },
  products: [{ _id: oid(900), price: 5, qt: 1, variants: [] }],
  payments: [],
  discountValue: 0,
  prepaid: false,
  insertDate: new Date(NOW - n * 1000),
  requestRaw: { secret: 'SECRET-RAW' },
  ...extra,
});
const stored = async (id: string, index = 0): Promise<Document[]> => col(index).find({ 'floodCloud.key': `${hex(index === 0 ? own() : world.group(index).ownPlaceId)}|${id}` }).toArray();

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE: '40' } });
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([col(0).deleteMany({}), col(1).deleteMany({})]);
});

describe('the write of an order', () => {
  it('creates it with 201 in the shape of the legacy, with the ids of the key, and never returns the request of the provider', async () => {
    const created = await put('order-1', body());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.headers.get('cache-control'), 'no-store');
    const [doc, ...rest] = await stored('order-1');
    assert.equal(rest.length, 0);
    assert.ok(doc!['placeId'] instanceof ObjectId && doc!['_id'] instanceof ObjectId && doc!['insertDate'] instanceof Date && doc!['updateDate'] instanceof Date);
    assert.deepEqual(doc!['placeId'], own());
    assert.deepEqual(doc!['floodCloud'], { key: `${hex(own())}|order-1`, storeOrderId: 'order-1' });
    assert.deepEqual([doc!['received'], doc!['canceled'], doc!['prepaid'], doc!['discountValue'], doc!['provider']], [true, undefined, true, 1, 'deliveroo']);
    assert.ok(doc!['deliveryDate'] instanceof Date);
    assert.deepEqual(doc!['customer'], { _id: 'c1', fidelity: { code: 'FC1' }, name: 'Mario', telephone: '+39', email: 'm@example.test', address: 'Via Roma' });
    assert.deepEqual(doc!['products'], [{ _id: oid(900), price: 10, qt: 2, variants: [{ _id: oid(901), price: 1.5, type: 'p', qt: 0 }] }]);
    assert.ok((doc!['payments'] as Document[])[0]!['date'] instanceof Date);
    const item = created.body.data;
    assert.deepEqual([item.id, item.storeOrderId, item.provider, item.received, item.canceled, item.receivedAt, item.customer.fidelityCode, item.products[0].productId], [hex(doc!['_id'] as ObjectId), 'order-1', 'deliveroo', true, false, null, 'FC1', PRODUCT]);
    assert.deepEqual(item.payments, [{ id: 'p1', date: '2026-12-10T12:00:00.000Z', channel: 'web', type: 'card', amount: 22.5, products: [{ qt: 1, name: 'Pizza', price: 10 }], metadata: { tip: 1, tipAmount: 1 } }]);
    assert.equal(JSON.stringify(created.body).includes('requestRaw'), false);
  });

  it('applies the defaults: provider flood, nothing prepaid, no discount, received', async () => {
    assert.equal((await put('d1', { products: [{ productId: PRODUCT, price: 1, qt: 1 }] })).status, 201);
    const [doc] = await stored('d1');
    assert.deepEqual([doc!['provider'], doc!['prepaid'], doc!['discountValue'], doc!['received'], 'canceled' in doc!, 'customer' in doc!, 'payments' in doc!, 'tableId' in doc!], ['flood', false, 0, true, false, false, false, false]);
    assert.deepEqual(doc!['products'], [{ _id: oid(900), price: 1, qt: 1, variants: [] }]);
  });

  it('is idempotent: the same body again is a 200, the same document, one document', async () => {
    const first = await put('o', body());
    const [before1] = await stored('o');
    const second = await put('o', body());
    const third = await put('o', body());
    assert.deepEqual([first.status, second.status, third.status], [201, 200, 200]);
    const all = await stored('o');
    assert.equal(all.length, 1);
    assert.deepEqual(all[0]!['_id'], before1!['_id']);
    assert.deepEqual(all[0]!['insertDate'], before1!['insertDate']);
    assert.deepEqual(second.body.data.id, first.body.data.id);
  });

  it('replaces what it owns, takes away what the body leaves out, and keeps requestRaw and the receipt', async () => {
    await put('r', body({ tableId: 'T1', canceled: true }));
    await receipt('r', { outcome: 'applied', reason: 'done' });
    await col().updateOne({ 'floodCloud.key': `${hex(own())}|r` }, { $set: { requestRaw: { secret: 'SECRET-RAW' }, unrelated: 'kept' } });
    const replaced = await put('r', { products: [{ productId: PRODUCT, price: 3, qt: 1 }], reference: 'REF-2', received: false });
    assert.equal(replaced.status, 200);
    const [doc] = await stored('r');
    for (const gone of ['deliveryProviderReference', 'tableId', 'priceListId', 'deliveryDate', 'deliveryType', 'deliveryProvider', 'providedProvider', 'customer', 'note', 'payments', 'canceled', 'received']) {
      assert.equal(gone in doc!, false, gone);
    }
    assert.deepEqual([doc!['reference'], doc!['provider'], doc!['prepaid'], doc!['discountValue']], ['REF-2', 'deliveroo', false, 0]);
    assert.deepEqual(doc!['requestRaw'], { secret: 'SECRET-RAW' });
    assert.equal(doc!['unrelated'], 'kept');
    assert.deepEqual([doc!['floodCloud'].outcome, doc!['floodCloud'].reason, doc!['floodCloud'].receivedAt instanceof Date], ['applied', 'done', true]);
    assert.equal(replaced.body.data.received, false);
    assert.equal(JSON.stringify(replaced.body).includes('SECRET-RAW'), false);
  });

  it('accepts null as an absent field, and received and canceled as written by the till', async () => {
    const reply = await put('n', { products: [{ productId: PRODUCT, price: 1, qt: 1, variants: null }], provider: null, reference: null, customer: null, payments: null, deliveryDate: null, note: null, prepaid: null, discountValue: null, received: null, canceled: false });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const [doc] = await stored('n');
    assert.deepEqual([doc!['provider'], 'reference' in doc!, doc!['received'], 'canceled' in doc!], ['flood', false, true, false]);
    const sparse = await put('n2', { products: [{ productId: PRODUCT, price: 1, qt: 1 }], customer: { name: 'A', email: null }, payments: [{ amount: 1, products: [{ name: 'x', qt: null }], metadata: { tip: null } }] });
    assert.equal(sparse.status, 201);
    const [made] = await stored('n2');
    assert.deepEqual([made!['customer'], made!['payments']], [{ name: 'A' }, [{ amount: 1, products: [{ name: 'x' }], metadata: {} }]]);
  });

  it('keeps the provider of an existing order when the body names none, and changes it when it does', async () => {
    await put('p', body());
    await put('p', { products: [{ productId: PRODUCT, price: 1, qt: 1 }] });
    assert.equal((await stored('p'))[0]!['provider'], 'deliveroo');
    await put('p', { products: [{ productId: PRODUCT, price: 1, qt: 1 }], provider: 'glovo' });
    assert.equal((await stored('p'))[0]!['provider'], 'glovo');
  });

  it('replaces the order a provider wrote when the id is its `_id`, without giving it a key, and leaves its other fields', async () => {
    await col().insertOne(providerOrder(1, { extra: 'kept' }));
    const reply = await put(hex(oid(1)), body({ provider: undefined }));
    assert.deepEqual([reply.status, reply.body.data.id], [200, hex(oid(1))]);
    const docs = await col().find({}).toArray();
    assert.equal(docs.length, 1);
    assert.deepEqual([docs[0]!['floodCloud'], docs[0]!['provider'], docs[0]!['reference'], docs[0]!['extra'], docs[0]!['requestRaw']], [undefined, 'glovo', 'REF-1', 'kept', { secret: 'SECRET-RAW' }]);
    assert.equal(reply.body.data.storeOrderId, null);
  });

  it('prefers the order with the key over a provider order with the same id, and creates a new one for an id that is hexadecimal but unknown', async () => {
    await col().insertOne(providerOrder(2));
    assert.equal((await put(hex(oid(3)), body())).status, 201, 'unknown id: created with the key');
    const made = await col().findOne({ 'floodCloud.key': `${hex(own())}|${hex(oid(3))}` });
    assert.notDeepEqual(made!['_id'], oid(3));
    await col().insertOne({ ...providerOrder(4), floodCloud: { key: `${hex(own())}|${hex(oid(4))}`, storeOrderId: hex(oid(4)) }, _id: new ObjectId() });
    await col().insertOne(providerOrder(4));
    assert.equal((await put(hex(oid(4)), body({ reference: 'WINS' }))).status, 200);
    assert.equal((await col().findOne({ _id: oid(4) }))!['reference'], 'G-4', 'the provider order is not touched');
    assert.equal((await col().findOne({ 'floodCloud.key': `${hex(own())}|${hex(oid(4))}` }))!['reference'], 'WINS');
  });

  it('writes one order when the same new order is written at the same time', async () => {
    const replies = await Promise.all(Array.from({ length: 8 }, () => put('race', body())));
    const statuses = replies.map((reply) => reply.status).sort();
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 200, 201]);
    assert.equal((await stored('race')).length, 1);
  });

  it('refuses with 409 a key held by an order of another point of sale, and leaves it as it is', async () => {
    const forged = { ...providerOrder(5, { floodCloud: { key: `${hex(own())}|held` } }, new ObjectId()) };
    await col().insertOne(forged);
    const refused = await put('held', body());
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.details], [409, 'CONFLICT', [{ field: 'orderId', issue: 'orderConflict' }]]);
    assert.deepEqual(await col().findOne({ _id: oid(5) }), forged);
    assert.equal(await col().countDocuments(), 1);
    assert.equal((await del('held')).status, 204);
    assert.equal(await col().countDocuments(), 1, 'a delete never reaches the order of another place');
  });

  it('refuses to write (503) without the unique index as it must be, and still reads and deletes', async () => {
    const index = 2;
    const key = await world.activate(world.group(index).ownPlaceId, index);
    await col(index).createIndex({ 'floodCloud.key': 1 }, { name: 'floodCloud.key_1' });
    const refused = await put('x', body(), key.key);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    assert.equal(await col(index).countDocuments(), 0);
    assert.equal((await get('', key.key)).status, 200);
    assert.equal((await del('x', key.key)).status, 204);
  });
});

describe('the validation of the write', () => {
  const lines = [{ productId: PRODUCT, price: 1, qt: 1 }];
  const refuse = async (payload: unknown, expected: Array<[string, string]>) => {
    limiter.reset();
    const reply = await put('v', payload);
    assert.deepEqual([reply.status, issues(reply)], [422, expected], JSON.stringify(payload).slice(0, 100));
  };

  it('refuses unknown keys, the keys only the server writes, operators and malformed values with 422, and writes nothing', async () => {
    await refuse({ products: lines, extra: 1 }, [['extra', 'unknown']]);
    for (const key of ['_id', 'id', 'placeId', 'companyId', 'groupId', 'floodCloud', 'requestRaw', 'insertDate', 'updateDate', 'storeOrderId']) {
      await refuse({ products: lines, [key]: 'x' }, [[key, 'notAllowed']]);
      await refuse({ products: lines, [key]: null }, [[key, 'notAllowed']]);
    }
    await refuse({ products: lines, $where: 'x' }, [['(key)', 'forbiddenKey']]);
    await refuse({ products: lines, customer: { 'a.b': 1 } }, [['customer.(key)', 'forbiddenKey']]);
    await refuse({ products: lines, customer: { $set: 1 } }, [['customer.(key)', 'forbiddenKey']]);
    await refuse({ products: lines, payments: [{ metadata: { __proto__x: 1 } }] }, [['payments.0.metadata.__proto__x', 'unknown']]);
    await refuse({}, [['products', 'required']]);
    await refuse({ products: [] }, [['products', 'minLength']]);
    await refuse({ products: Array.from({ length: 201 }, () => lines[0]) }, [['products', 'tooMany']]);
    await refuse({ products: [{ productId: 'zz', price: 1, qt: 1 }] }, [['products.0.productId', 'format']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1e10, qt: 1 }] }, [['products.0.price', 'maximum']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1, qt: 0 }] }, [['products.0.qt', 'minimum']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1, qt: 1e7 }] }, [['products.0.qt', 'maximum']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1, qt: 1, variants: Array.from({ length: 51 }, () => ({ productId: PRODUCT, price: 1, type: 'p', qt: 1 })) }] }, [['products.0.variants', 'tooMany']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1, qt: 1, variants: [{ productId: PRODUCT, price: 1, type: 'x', qt: 1 }] }] }, [['products.0.variants.0.type', 'enum']]);
    await refuse({ products: [{ productId: PRODUCT, price: 1, qt: 1, variants: [{ productId: PRODUCT, price: 1, type: 'p', qt: -1 }] }] }, [['products.0.variants.0.qt', 'minimum']]);
    await refuse({ products: lines, provider: 'Bad Provider' }, [['provider', 'pattern']]);
    await refuse({ products: lines, tableId: 'a b' }, [['tableId', 'pattern']]);
    await refuse({ products: lines, deliveryType: 'A' }, [['deliveryType', 'pattern']]);
    await refuse({ products: lines, reference: 'x'.repeat(201) }, [['reference', 'maxLength']]);
    await refuse({ products: lines, note: 'x'.repeat(2001) }, [['note', 'maxLength']]);
    await refuse({ products: lines, customer: { email: 'x'.repeat(255) } }, [['customer.email', 'maxLength']]);
    await refuse({ products: lines, deliveryDate: 'tomorrow' }, [['deliveryDate', 'format']]);
    await refuse({ products: lines, discountValue: -1 }, [['discountValue', 'minimum']]);
    await refuse({ products: lines, discountValue: '1' }, [['discountValue', 'type']]);
    await refuse({ products: lines, prepaid: 'yes' }, [['prepaid', 'type']]);
    await refuse({ products: lines, payments: Array.from({ length: 21 }, () => ({})) }, [['payments', 'tooMany']]);
    await refuse({ products: lines, payments: [{ amount: 'x' }] }, [['payments.0.amount', 'type']]);
    await refuse({ products: lines, payments: [{ date: 'x' }] }, [['payments.0.date', 'format']]);
    await refuse({ products: lines, payments: [{ products: [{ name: 'x'.repeat(201) }] }] }, [['payments.0.products.0.name', 'maxLength']]);
    await refuse([], [['(body)', 'type']]);
    assert.equal((await send('PUT', `${PATH}/v`, undefined)).status, 422);
    assert.equal(await col().countDocuments(), 0);
  });

  it('judges the id of the order in the path before the body is read', async () => {
    for (const bad of ['a b', 'a%2Fb', 'a'.repeat(65), 'è', 'a;b', 'a$b']) {
      const reply = await send('PUT', `${PATH}/${bad}`, 'not even an object');
      assert.deepEqual([reply.status, reply.body.error.details], [422, [{ field: 'orderId', issue: bad.length > 64 ? 'maxLength' : 'pattern' }]], bad);
      assert.equal((await del(bad)).status, 422, bad);
      assert.equal((await one(bad)).status, 422, bad);
      assert.equal((await receipt(bad)).status, 422, bad);
    }
    assert.equal((await put('A_b.c:d-1', body())).status, 201);
    assert.equal((await put('a'.repeat(64), body())).status, 201);
  });

  it('refuses a body that is too big (413) and one that is not JSON (415)', async () => {
    const big = await put('big', body({ note: 'x'.repeat(2000), padding: 'y'.repeat(300 * 1024) }));
    assert.deepEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
    for (const path of [`${PATH}/t`, `${PATH}/t/receipt`]) {
      const text = await fetch(`${world.office.app.baseUrl}/v1${path}`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'text/plain' }, body: 'x' });
      assert.equal(text.status, 415, path);
    }
    const bigReceipt = await receipt('t', { reason: 'x'.repeat(5000) });
    assert.equal(bigReceipt.status, 413);
    assert.equal(await col().countDocuments(), 0);
  });
});

describe('the receipt', () => {
  it('marks the order received, keeps the first receivedAt, and keeps the outcome and the reason until a call gives others', async () => {
    await put('rc', body({ received: false }));
    assert.equal((await one('rc')).body.data.received, false);
    const first = await receipt('rc');
    assert.equal(first.status, 204);
    const [afterFirst] = await stored('rc');
    assert.deepEqual([afterFirst!['received'], afterFirst!['floodCloud'].receivedAt instanceof Date, afterFirst!['floodCloud'].outcome], [true, true, undefined]);
    const firstAt = afterFirst!['floodCloud'].receivedAt as Date;
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal((await receipt('rc', { outcome: 'error', reason: '$secret {"$gt":1}' })).status, 204);
    assert.equal((await receipt('rc', { outcome: 'applied' })).status, 204);
    assert.equal((await receipt('rc', {})).status, 204);
    const [done] = await stored('rc');
    assert.deepEqual(done!['floodCloud'], { key: `${hex(own())}|rc`, storeOrderId: 'rc', receivedAt: firstAt, outcome: 'applied', reason: '$secret {"$gt":1}' });
    assert.deepEqual([done!['floodCloud'].receivedAt, await col().countDocuments()], [firstAt, 1]);
    const shown = (await one('rc')).body.data;
    assert.deepEqual([shown.received, shown.outcome, shown.reason, shown.receivedAt], [true, 'applied', '$secret {"$gt":1}', firstAt.toISOString()]);
  });

  it('takes in charge the order of a provider, and answers 404 for what is not of this point of sale', async () => {
    await col().insertMany([providerOrder(6), providerOrder(7, {}, new ObjectId()), providerOrder(8, { floodCloud: 'text' })]);
    assert.equal((await receipt(hex(oid(6)), { outcome: 'discarded' })).status, 204);
    const got = await col().findOne({ _id: oid(6) });
    assert.deepEqual([got!['received'], got!['floodCloud'].outcome, got!['floodCloud'].key], [true, 'discarded', undefined]);
    assert.equal((await receipt(hex(oid(8)))).status, 204);
    assert.equal((await col().findOne({ _id: oid(8) }))!['received'], true);
    assert.equal((await receipt(hex(oid(7)))).status, 404, 'another point of sale');
    assert.equal((await col().findOne({ _id: oid(7) }))!['received'], undefined);
    assert.equal((await receipt('missing')).status, 404);
    assert.equal((await receipt(hex(oid(99)))).status, 404);
  });

  it('refuses unknown keys, other outcomes and long reasons with 422', async () => {
    await put('rv', body());
    for (const [payload, expected] of [
      [{ outcome: 'ok' }, [['outcome', 'enum']]],
      [{ reason: 'x'.repeat(201) }, [['reason', 'maxLength']]],
      [{ reason: '' }, [['reason', 'minLength']]],
      [{ extra: 1 }, [['extra', 'unknown']]],
      [{ received: true }, [['received', 'unknown']]],
      [[], [['(body)', 'type']]],
    ] as Array<[unknown, Array<[string, string]>]>) {
      const reply = await receipt('rv', payload);
      assert.deepEqual([reply.status, issues(reply)], [422, expected], JSON.stringify(payload));
    }
  });
});

describe('the reads', () => {
  it('reads one order by the id the store chose or by the id of a provider order, with 404 for everything else', async () => {
    await put('mine', body());
    await col().insertMany([providerOrder(10), providerOrder(11, {}, new ObjectId()), providerOrder(12, {}, hex(own()))]);
    assert.equal((await one('mine')).body.data.reference, 'REF-1');
    const provider = await one(hex(oid(10)));
    assert.deepEqual([provider.status, provider.body.data.reference, provider.body.data.id, provider.body.data.storeOrderId, provider.headers.get('cache-control')], [200, 'G-10', hex(oid(10)), null, 'no-store']);
    assert.equal(JSON.stringify(provider.body).includes('SECRET-RAW'), false);
    assert.equal((await one(hex(oid(12)))).status, 200, 'a place stored as text is still the place');
    for (const id of ['missing', hex(oid(11)), hex(oid(99))]) {
      assert.equal((await one(id)).status, 404, id);
    }
  });

  it('lists the orders of the point of sale by `_id`, with a cursor, the flags and the period, and never those of another point of sale or group', async () => {
    await col().insertMany([
      providerOrder(21, { insertDate: new Date('2026-12-01T10:00:00Z') }),
      providerOrder(22, { received: true, insertDate: new Date('2026-12-02T10:00:00Z') }),
      providerOrder(23, { canceled: true, received: true, insertDate: new Date('2026-12-03T10:00:00Z') }),
      providerOrder(24, { canceled: false, received: false, insertDate: 'x' }, hex(own())),
      providerOrder(25, {}, new ObjectId()),
      { ...providerOrder(26), _id: 'text-id' },
    ]);
    await col(1).insertOne(providerOrder(27, {}, world.group(1).ownPlaceId));
    const ids = async (query: string) => ((await get(query)).body.data as Array<{ id: string }>).map((item) => item.id);
    const nums = (...n: number[]) => n.map((x) => hex(oid(x)));
    assert.deepEqual(await ids(''), nums(21, 22, 23, 24));
    assert.deepEqual(await ids('?received=true'), nums(22, 23));
    assert.deepEqual(await ids('?received=false'), nums(21, 24));
    assert.deepEqual(await ids('?canceled=true'), nums(23));
    assert.deepEqual(await ids('?canceled=false'), nums(21, 22, 24));
    assert.deepEqual(await ids('?received=false&canceled=false'), nums(21, 24));
    assert.deepEqual(await ids('?from=2026-12-02T00:00:00Z'), nums(22, 23));
    assert.deepEqual(await ids('?to=2026-12-02T10:00:00Z'), nums(21, 22));
    assert.deepEqual(await ids('?from=2026-12-02T10:00:00Z&to=2026-12-02T10:00:00Z'), nums(22));
    const first = await get('?limit=2');
    assert.deepEqual([first.body.data.length, first.body.page, first.headers.get('cache-control')], [2, { limit: 2, next: hex(oid(22)) }, 'no-store']);
    const second = await get(`?limit=2&cursor=${first.body.page.next}`);
    assert.deepEqual([second.body.data.map((item: { id: string }) => item.id), second.body.page], [nums(23, 24), { limit: 2, next: null }]);
    for (const foreign of [oid(25), oid(27)]) {
      assert.deepEqual(await ids(`?cursor=${hex(foreign)}`), nums(), 'a cursor of another point of sale gives only what is after it, of this one');
    }
    assert.equal((await get('?limit=100')).body.page.limit, 100);
    assert.equal((await get()).body.page.limit, 100);
  });

  it('refuses unknown parameters, the query of another place and malformed values with 422', async () => {
    for (const [query, expected] of [
      ['?placeId=' + hex(own()), ['placeId', 'unknown']],
      ['?limit=0', ['limit', 'minimum']],
      ['?limit=101', ['limit', 'maximum']],
      ['?cursor=x', ['cursor', 'format']],
      ['?received=maybe', ['received', 'enum']],
      ['?canceled=1', ['canceled', 'enum']],
      ['?from=x', ['from', 'format']],
      ['?provider=x', ['provider', 'unknown']],
      ['?received[$ne]=1', ['(key)', 'unknown']],
    ] as Array<[string, [string, string]]>) {
      const reply = await get(query);
      assert.deepEqual([reply.status, reply.body.error.details], [422, [{ field: expected[0], issue: expected[1] }]], query);
    }
  });

  it('reads an order of the provider with the wrong types without an error', async () => {
    await col().insertOne({ _id: oid(40), placeId: own(), provider: 5, customer: 'x', products: [{ _id: 'q', price: 'x', variants: [null, { type: 'z' }] }, 'junk'], payments: [null, { products: [{ qt: 'x' }], metadata: 'x', date: {} }], discountValue: 'x', floodCloud: 3, insertDate: 'x', deliveryDate: 5 });
    const item = (await one(hex(oid(40)))).body.data;
    assert.deepEqual([item.provider, item.customer, item.discountValue, item.insertDate, item.deliveryDate, item.received, item.canceled, item.prepaid], [null, null, 0, null, null, false, false, false]);
    assert.deepEqual(item.products, [{ productId: null, price: null, qt: null, variants: [{ productId: null, price: null, type: null, qt: null }, { productId: null, price: null, type: null, qt: null }] }, { productId: null, price: null, qt: null, variants: [] }]);
    assert.deepEqual(item.payments, [{ id: null, date: null, channel: null, type: null, amount: null, products: [], metadata: { tip: null, tipAmount: null } }, { id: null, date: null, channel: null, type: null, amount: null, products: [{ qt: null, name: null, price: null }], metadata: { tip: null, tipAmount: null } }]);
  });
});

describe('the deletion', () => {
  it('deletes the order of the key or the order of a provider, answers 204 whether it was there or not, and never touches another point of sale', async () => {
    await put('gone', body());
    await col().insertMany([providerOrder(50), providerOrder(51, {}, new ObjectId()), providerOrder(52, {}, hex(new ObjectId())), providerOrder(53)]);
    await col(1).insertOne({ ...providerOrder(54, {}, world.group(1).ownPlaceId) });
    assert.equal((await del('gone')).status, 204);
    assert.equal((await del('gone')).status, 204);
    assert.equal((await del(hex(oid(50)))).status, 204);
    assert.equal((await del(hex(oid(51)))).status, 204);
    assert.equal((await del(hex(oid(52)))).status, 204);
    assert.equal((await del(hex(oid(54)))).status, 204, 'an order of another group');
    assert.equal((await del('nothing')).status, 204);
    assert.deepEqual((await col().find({}).sort({ _id: 1 }).toArray()).map((doc) => doc['_id']), [oid(51), oid(52), oid(53)]);
    assert.equal(await col(1).countDocuments(), 1);
  });

  it('removes only the order with the key when a provider order has the same id', async () => {
    await col().insertOne(providerOrder(60));
    await col().insertOne({ ...providerOrder(60), _id: new ObjectId(), floodCloud: { key: `${hex(own())}|${hex(oid(60))}` } });
    assert.equal((await del(hex(oid(60)))).status, 204);
    assert.deepEqual((await col().find({}).toArray()).map((doc) => doc['_id']), [oid(60)]);
  });
});

describe('who may call it', () => {
  const calls = (): Array<[string, string, unknown?]> => [['PUT', `${PATH}/x1`, body()], ['PUT', `${PATH}/x1/receipt`], ['GET', PATH], ['GET', `${PATH}/x1`], ['DELETE', `${PATH}/x1`]];

  it('is refused to a user (403), to a missing, forged or public key (401), to a revoked key, and answers STORE_DISABLED to a store that is not operational', async () => {
    const token = await world.as.tokenOf(world.group(0).sa);
    for (const [method, path, payload] of calls()) {
      const asUser = await world.office.call(method, path, token, payload);
      assert.deepEqual([asUser.status, ((await asUser.json()) as { error: { code: string } }).error.code], [403, 'FORBIDDEN'], `${method} ${path}`);
      assert.equal((await world.asStore(undefined, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_sk_${'x'.repeat(43)}`, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_pk_${'a'.repeat(43)}`, method, path, payload)).status, 401, 'a public API key is not a store key');
    }
    assert.equal(await col().countDocuments(), 0);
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
    assert.equal(await col().countDocuments(), 0);
  });

  it('never lets a key read, write, take in charge or delete the orders of another point of sale or group', async () => {
    await col().insertOne(providerOrder(70, {}, new ObjectId()));
    await col(1).insertOne(providerOrder(71, {}, world.group(1).ownPlaceId));
    assert.equal((await get()).body.data.length, 0);
    for (const id of [hex(oid(70)), hex(oid(71))]) {
      assert.equal((await one(id)).status, 404);
      assert.equal((await receipt(id)).status, 404);
      assert.equal((await del(id)).status, 204);
    }
    assert.equal(await col().countDocuments(), 1);
    assert.equal(await col(1).countDocuments(), 1);
    assert.deepEqual((await get('', other.key)).body.data.map((item: { id: string }) => item.id), [hex(oid(71))]);
    // The same id in two points of sale are two orders.
    assert.equal((await put('same', body())).status, 201);
    assert.equal((await put('same', body(), other.key)).status, 201);
    assert.equal((await stored('same')).length + (await stored('same', 1)).length, 2);
    // The place and the group of the body are the key's: refused.
    for (const key of ['placeId', 'groupId', 'companyId']) {
      assert.equal((await put('same2', body({ [key]: hex(new ObjectId()) }))).status, 422);
    }
  });

  it('is closed to the routes of the backoffice (403) and, for the public API, to a store key (401)', async () => {
    assert.equal((await send('GET', `/groups/${hex(world.group(0).groupId)}/integration-orders`)).status, 403);
    assert.equal((await send('GET', `/groups/${hex(world.group(0).groupId)}/integration-orders/${hex(oid(1))}`)).status, 403);
    for (const path of ['/integration-orders', '/store-context/integration-orders']) {
      const reply = await fetch(`${world.office.app.baseUrl}/public/v1${path}`, { headers: { authorization: `Bearer ${store.key}` } });
      assert.ok([401, 404].includes(reply.status), `${path} answered ${reply.status}`);
      assert.equal(await col().countDocuments(), 0);
    }
  });

  it('answers STORE_DISABLED also for a suspended group and for a company in the trash', async () => {
    const common = ctx.databases.common();
    const companyId = (await common.collection('places').findOne({ _id: own() }))!['companyId'] as ObjectId;
    const calls: Array<[string, string, unknown?]> = [['PUT', `${PATH}/x1`, body()], ['PUT', `${PATH}/x1/receipt`], ['GET', PATH], ['GET', `${PATH}/x1`], ['DELETE', `${PATH}/x1`]];
    const cases: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['group', () => common.collection('groups').updateOne({ _id: world.group(0).groupId }, { $set: { status: false } }), () => common.collection('groups').updateOne({ _id: world.group(0).groupId }, { $set: { status: true } })],
      ['company', () => common.collection('companies').updateOne({ _id: companyId }, { $set: { trash: true } }), () => common.collection('companies').updateOne({ _id: companyId }, { $set: { trash: false } })],
    ];
    for (const [name, block, restore] of cases) {
      await block();
      try {
        for (const [method, path, payload] of calls) {
          const blocked = await send(method, path, payload);
          assert.deepEqual([blocked.status, blocked.body.error.code], [403, 'STORE_DISABLED'], `${name}: ${method} ${path}`);
        }
      } finally {
        await restore();
      }
    }
    assert.equal(await col().countDocuments(), 0);
  });
});

describe('the budget of the writes', () => {
  it('limits the writes of a key to its own budget before the body is read, apart from the reads', async () => {
    for (let n = 0; n < 40; n += 1) {
      assert.equal((await put('b', body())).status, n === 0 ? 201 : 200);
    }
    const refused = await put('b', 'this would be a 422 if it were read');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal((await receipt('b')).status, 429, 'the receipt shares the budget');
    assert.equal((await del('b')).status, 429, 'the deletion shares the budget');
    assert.equal((await get()).status, 200, 'a read is not a write of the budget');
    assert.equal((await put('b', body(), other.key)).status, 201, 'the budget is of the key');
  });
});

/** A request with a body sent as it is (text), never through `JSON.stringify`. */
const raw = (method: string, path: string, text: string | Blob, headers: Record<string, string> = {}) =>
  fetch(`${world.office.app.baseUrl}/v1${path}`, { method, headers: { authorization: `Bearer ${store.key}`, 'content-type': 'application/json', ...headers }, body: text });
const LINE = `{"productId":"${PRODUCT}","price":1,"qt":1}`;

describe('the hardening of the write', () => {
  it('keeps the placeId of a provider order as it is (text stays text) and never touches the order of another point of sale with the same id', async () => {
    await col().insertMany([providerOrder(80, {}, hex(own())), providerOrder(81, {}, new ObjectId()), providerOrder(82, {}, hex(new ObjectId()))]);
    const replaced = await put(hex(oid(80)), body());
    assert.equal(replaced.status, 200);
    const [kept] = await col().find({ _id: oid(80) }).toArray();
    assert.equal(kept!['placeId'], hex(own()), 'a text placeId stays text');
    assert.equal(kept!['reference'], 'REF-1');
    for (const n of [81, 82]) {
      const before = (await col().findOne({ _id: oid(n) }))!;
      const created = await put(hex(oid(n)), body());
      assert.equal(created.status, 201, 'an order of another point of sale is not replaced: a new one is created');
      assert.deepEqual(await col().findOne({ _id: oid(n) }), before, 'the other order is intact');
      const [mine] = await stored(hex(oid(n)));
      assert.deepEqual([mine!['placeId'], mine!['_id'].equals(oid(n))], [own(), false]);
    }
  });

  it('bounds the amounts and the quantities of the payments', async () => {
    const pay = (extra: Document) => body({ payments: [extra] });
    const refusals: Array<[Document, string]> = [
      [pay({ amount: 1e9 + 1 }), 'payments.0.amount'],
      [pay({ amount: -1e9 - 1 }), 'payments.0.amount'],
      [pay({ products: [{ price: 1e9 + 1 }] }), 'payments.0.products.0.price'],
      [pay({ products: [{ qt: -1 }] }), 'payments.0.products.0.qt'],
      [pay({ products: [{ qt: 1e6 + 1 }] }), 'payments.0.products.0.qt'],
      [pay({ metadata: { tip: 1e9 + 1 } }), 'payments.0.metadata.tip'],
      [pay({ metadata: { tipAmount: -1e9 - 1 } }), 'payments.0.metadata.tipAmount'],
    ];
    for (const [payload, field] of refusals) {
      const reply = await put('limits', payload);
      assert.equal(reply.status, 422, field);
      assert.ok(issues(reply).some(([name]) => name === field), `${field}: ${JSON.stringify(issues(reply))}`);
    }
    assert.equal((await put('limits', pay({ amount: 1e9, products: [{ price: -1e9, qt: 1e6 }], metadata: { tip: -1e9, tipAmount: 1e9 } }))).status, 201);
    assert.equal(await col().countDocuments(), 1);
  });

  it('refuses a number that is not finite and the keys __proto__ and constructor sent as raw JSON, and writes nothing', async () => {
    const texts = [
      `{"products":[{"productId":"${PRODUCT}","price":1e999,"qt":1}]}`,
      `{"products":[${LINE}],"discountValue":-1e999}`,
      `{"products":[${LINE}],"payments":[{"amount":1e999}]}`,
      `{"__proto__":{"admin":true},"products":[${LINE}]}`,
      `{"constructor":{"prototype":{"x":1}},"products":[${LINE}]}`,
      `{"products":[${LINE}],"customer":{"__proto__":{"x":1}}}`,
      `{"products":[${LINE}],"payments":[{"metadata":{"constructor":1}}]}`,
      `{"products":[{"__proto__":{"x":1},"productId":"${PRODUCT}","price":1,"qt":1}]}`,
    ];
    for (const text of texts) {
      const reply = await raw('PUT', `${PATH}/proto`, text);
      assert.equal(reply.status, 422, text);
    }
    assert.equal(await col().countDocuments(), 0);
    assert.equal(({} as Document)['admin'], undefined);
  });

  it('refuses the hidden characters in the single-line texts, and accepts only the line feed and the tab among the control characters of the note', async () => {
    const fields: Array<[Document, string]> = [
      [{ customer: { name: 'Ma\u200Brio' } }, 'customer.name'],
      [{ customer: { address: 'Via\u0007Roma' } }, 'customer.address'],
      [{ customer: { email: 'a@b.test\u202E' } }, 'customer.email'],
      [{ reference: 'R\nX' }, 'reference'],
      [{ deliveryProviderReference: 'D\u2028X' }, 'deliveryProviderReference'],
      [{ priceListId: 'p\u0000' }, 'priceListId'],
      [{ deliveryProvider: 'r\uFEFF' }, 'deliveryProvider'],
      [{ providedProvider: 'x\u0085' }, 'providedProvider'],
      [{ payments: [{ channel: 'we\tb' }] }, 'payments.0.channel'],
      [{ payments: [{ products: [{ name: 'Pi\u200Fzza' }] }] }, 'payments.0.products.0.name'],
      [{ note: 'a\rb' }, 'note'],
      [{ note: 'a\u0007b' }, 'note'],
      [{ note: 'a\u2029b' }, 'note'],
      [{ note: 'a\u202Eb' }, 'note'],
    ];
    for (const [extra, field] of fields) {
      const reply = await put('hidden', body(extra));
      assert.equal(reply.status, 422, field);
      assert.deepEqual(issues(reply).filter(([name]) => name === field).map(([, issue]) => issue), ['format'], field);
    }
    assert.equal(await col().countDocuments(), 0);
    assert.equal((await put('hidden', body({ note: 'line 1\n\tline 2' }))).status, 201);
    assert.equal((await one('hidden')).body.data.note, 'line 1\n\tline 2');
    await put('hidden', body());
    const hiddenReason = await receipt('hidden', { reason: 'bad\u200Breason' });
    assert.deepEqual([hiddenReason.status, issues(hiddenReason)], [422, [['reason', 'format']]]);
  });

  it('reads at most 200 lines and 20 payments of a huge order of a provider, and the order of a provider with lines that are not a list', async () => {
    const lines = Array.from({ length: 300 }, () => ({ _id: oid(900), price: 1, qt: 1, variants: [], extra: 'x'.repeat(50) }));
    await col().insertMany([providerOrder(90, { products: lines, payments: Array.from({ length: 30 }, () => ({ amount: 1, type: 'card' })) }), providerOrder(91, { products: 'junk', payments: 5 })]);
    const big = (await one(hex(oid(90)))).body.data;
    assert.deepEqual([big.products.length, big.payments.length], [200, 20]);
    const junk = (await one(hex(oid(91)))).body.data;
    assert.deepEqual([junk.products, junk.payments], [[], []]);
    assert.deepEqual((await get()).body.data.map((item: { products: unknown[] }) => item.products.length), [200, 0]);
  });

  it('creates the supporting indexes of the list on the first write', async () => {
    assert.equal((await put('idx', body())).status, 201);
    const names = (await col().listIndexes().toArray()).map((index) => index['name']);
    assert.ok(names.includes('placeId_1__id_1') && names.includes('placeId_1_insertDate_-1') && names.includes('floodCloud.key_1'), names.join());
  });

  it('writes and deletes the same id at the same time without a failure and without two documents', async () => {
    const calls = Array.from({ length: 12 }, (_, n) => (n % 3 === 2 ? del('race') : put('race', body({ note: `n${n}` }))));
    const replies = await Promise.all(calls);
    assert.ok(replies.every((reply) => reply.status < 500), replies.map((reply) => reply.status).join());
    assert.ok(replies.every((reply) => [200, 201, 204, 409].includes(reply.status)), replies.map((reply) => reply.status).join());
    assert.ok((await stored('race')).length <= 1);
    assert.ok((await col().countDocuments()) <= 1);
  });

  it('takes in charge an order of a provider whose floodCloud is not an object, without an error', async () => {
    await col().insertMany([providerOrder(95, { floodCloud: 'junk' }), providerOrder(96, { floodCloud: 5 }), providerOrder(97, { floodCloud: null }), providerOrder(98, { floodCloud: ['x'] })]);
    for (const n of [95, 96, 97, 98]) {
      const reply = await receipt(hex(oid(n)), { outcome: 'applied' });
      assert.equal(reply.status, 204, String(n));
      const read = (await one(hex(oid(n)))).body;
      assert.equal(read.data.received, true);
    }
  });

  it('refuses a compressed body with 415', async () => {
    const compressed = new Blob([new Uint8Array(gzipSync(JSON.stringify(body())))]);
    for (const path of [`${PATH}/gz`, `${PATH}/gz/receipt`]) {
      const reply = await raw('PUT', path, compressed, { 'content-encoding': 'gzip' });
      assert.equal(reply.status, 415, path);
    }
    assert.equal(await col().countDocuments(), 0);
  });
});
