import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Double, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { buildPublicOrderDocument } from '../../src/modules/public-orders/public-orders.document.ts';
import { PUBLIC_ORDERS_INDEX_RETRY_MS } from '../../src/modules/public-orders/public-orders.indexes.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import type { KeysWorld, MadeKey } from '../helpers/api-keys.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { catalogCollections } from '../helpers/product-catalog.ts';
import type { CatalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct, legacyPrice } from '../helpers/products.ts';

/** The limits and the failures of the creation of an order (step OP3, part B): the budget of a place over every key, the 429 with Retry-After, and the 503 while an index cannot be built. */
let ctx: TestDatabases;
let world: KeysWorld;
let db: CatalogCollections;
let storeKey: string;
let first: MadeKey;
let second: MadeKey;
let baseTime = 0;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const gid = () => world.group(0).groupId;
const groupDb = () => ctx.databases.group(gid(), 'cluster0');
const orders = () => groupDb().collection('integration_orders');
const eventsCol = () => groupDb().collection('store_events');
const clock = () => world.office.clock;
const post = (payload: unknown, k: MadeKey = first) => world.asKey(k.secret, '/orders', { 'idempotency-key': randomUUID() }, 'POST', payload);
const P1 = new ObjectId();
const body = (extra: Document = {}): Document => ({ placeId: hex(own()), reference: 'WEB-1', deliveryType: 'pickup', customer: { name: 'A', telephone: '1' }, products: [{ productId: hex(P1), quantity: 1, grossCents: 850 }], totalCents: 850, ...extra });

before(async () => {
  ctx = await openTestDatabases();
  world = await startKeysWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '3', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '2', RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE: '2', RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY: '1000000', PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000', PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE: '6000', PUBLIC_API_DEFAULT_DAILY_QUOTA: '100000', PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA: '100000' } });
  db = catalogCollections(ctx, world);
  storeKey = (await world.activate(own())).key;
  first = await world.makeKey(0, { name: 'First', permissions: ['orders:read', 'orders:write'] });
  second = await world.makeKey(0, { name: 'Second', permissions: ['orders:read', 'orders:write'] });
  baseTime = clock().now();
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  clock().advance(baseTime - clock().now());
  limiter.reset();
  await Promise.all([orders().deleteMany({}), eventsCol().deleteMany({}), groupDb().collection('store_event_counters').deleteMany({}), orders().dropIndexes().catch(() => undefined), eventsCol().dropIndexes().catch(() => undefined)]);
  await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.delivery': true, publicApi: { enabled: true } } });
  await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { listId: 'list-1', deliveryTakeAway: { status: true, delivery: true, shippingCosts: [] }, openingTime: { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '00:00', end: '24:00' }] })), daySpecial: {} } } });
  await db.products.deleteMany({});
  await db.products.insertOne(legacyFullProduct({ _id: P1, integrations: { floodOrders: true }, prices: [legacyPrice({ listId: 'list-1', taxed: new Double(8.5) })] }));
  const repository = createStoreEventsRepository(ctx.databases);
  await repository.acknowledge(gid(), own(), 0, null, 0, new Date(clock().now()));
  await repository.markSeen(gid(), own(), new Date(clock().now()));
});

describe('the budget of a place and the failures of the creation', () => {
  it('answers 503 to a cancellation while the index of the events cannot be built, and leaves the order as it was', async () => {
    const apiKeyId = ObjectId.createFromHexString(first.id);
    const id = new ObjectId();
    const draft = { placeId: own(), apiKeyId, reference: 'D-1', type: 'pickup' as const, tableId: null, seats: null, priceListId: 'list-1', deliveryDate: null, customer: { name: 'A', telephone: '1', email: null, address: null }, note: null, lines: [{ productId: P1, quantity: 1, grossCents: 850, note: null, modifiers: [] }], shippingCents: 0, discountCents: 0, totalCents: 850, currency: 'EUR', payments: [], priceMismatch: false };
    await orders().insertOne(buildPublicOrderDocument(draft, id, 1, new Date(clock().now())));
    await eventsCol().insertMany([{ placeId: own(), seq: 1 }, { placeId: own(), seq: 1 }]);
    const refused = await world.asKey(first.secret, `/orders/${hex(id)}/cancellation`, {}, 'POST', {});
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal((await orders().findOne({ _id: id }))!['floodCloud'].status, 'pending');
  });

  it('answers 503 while the unique index of the orders cannot be built, creates nothing, and recovers once it can be and the pause has passed', async () => {
    const dupe = { floodCloud: { publicKey: 'dupe' } };
    await orders().insertMany([{ ...dupe, placeId: own() }, { ...dupe, placeId: own() }]);
    const refused = await post(body({ reference: 'C-1' }));
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(await eventsCol().countDocuments({}), 0);
    await orders().deleteMany({});
    assert.equal((await post(body({ reference: 'C-1' }))).status, 503, 'the failure is remembered for the pause');
    clock().advance(PUBLIC_ORDERS_INDEX_RETRY_MS + 1000);
    await repositorySeen();
    assert.equal((await post(body({ reference: 'C-1' }))).status, 201);
  });

  it('answers 429 with Retry-After over the budget of the place, whatever the key, and writes nothing for the refused one', async () => {
    assert.equal((await post(body({ reference: 'A-1' }))).status, 201);
    assert.equal((await post(body({ reference: 'A-2' }), second)).status, 201);
    assert.equal((await post(body({ reference: 'A-3' }))).status, 201);
    const refused = await post(body({ reference: 'A-4' }), second);
    assert.equal(refused.status, 429, JSON.stringify(refused.body));
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal(refused.body.error.code, 'RATE_LIMITED');
    assert.equal(await orders().countDocuments({}), 3);
    assert.equal(await eventsCol().countDocuments({}), 3);
    // A request that fails its checks does not burn the budget, and the window passes.
    limiter.reset();
    assert.equal((await post(body({ reference: 'B-1', tableId: 'none', deliveryType: undefined }))).status, 422);
    assert.equal((await post(body({ reference: 'B-2' }))).status, 201);
  });
  it('never lets one key take the whole budget of a place, and an order that exists already costs nothing', async () => {
    assert.equal((await post(body({ reference: 'K-1' }))).status, 201);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const again = await post(body({ reference: 'K-1' }));
      assert.deepEqual([again.status, again.body.error.details], [409, [{ field: 'reference', issue: 'taken' }]]);
    }
    assert.equal((await post(body({ reference: 'K-2' }))).status, 201);
    const refused = await post(body({ reference: 'K-3' }));
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    // The other key still finds its place.
    assert.equal((await post(body({ reference: 'K-3' }), second)).status, 201);
  });
  it('limits the changes of the state of the store to the budget of its key, before the body is read, and the reads stay free', async () => {
    const id = new ObjectId();
    await orders().insertOne({ _id: id, placeId: own(), provider: 'flood', reference: 'E-1', products: [], payments: [], discountValue: 0, prepaid: false, insertDate: new Date(), updateDate: new Date(), floodCloud: { origin: 'public', status: 'pending', type: 'pickup', version: 1, eventSeq: 1, statusHistory: [] } });
    const path = `/store-context/integration-orders/${hex(id)}/status`;
    const put = (payload: unknown) => world.asStore(storeKey, 'PUT', path, payload);
    assert.notEqual((await put({ status: 'accepted' })).status, 429);
    assert.notEqual((await put({ status: 'accepted' })).status, 429);
    const refused = await put('this would be a 422 if it were read');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.equal(refused.body.error.code, 'RATE_LIMITED');
    assert.notEqual((await world.asStore(storeKey, 'GET', `/store-context/integration-orders/${hex(id)}`)).status, 429);
  });
});

/** The server of the place was seen at the moment of the clock. */
async function repositorySeen(): Promise<void> {
  await createStoreEventsRepository(ctx.databases).markSeen(gid(), own(), new Date(clock().now()));
}
