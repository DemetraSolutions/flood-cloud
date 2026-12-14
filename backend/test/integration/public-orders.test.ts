import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Double, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { publicOrdersFilter } from '../../src/modules/public-orders/public-orders.repository.ts';
import { createPublicOrdersIndexes } from '../../src/modules/public-orders/public-orders.indexes.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import type { KeysWorld, MadeKey } from '../helpers/api-keys.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { finishedIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { catalogCollections, legacyCategory } from '../helpers/product-catalog.ts';
import type { CatalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct, legacyPrice, placeEntry } from '../helpers/products.ts';
import type { ActivatedKey } from '../helpers/store-keys.ts';

/** The orders of the public API (step OP3, part B): what a place accepts, the creation with all its checks, the reads, the cancellation, and the isolation, over a real MongoDB. */
let ctx: TestDatabases;
let world: KeysWorld;
let db: CatalogCollections;
let store: ActivatedKey;
let key: MadeKey;
let second: MadeKey;
let foreign: MadeKey;
let elsewhere: MadeKey;
let nowhere: MadeKey;
let baseTime = 0;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const other = () => world.group(0).otherPlaceId;
const gid = () => world.group(0).groupId;
const groups = () => ctx.databases.common().collection('groups');
const places = () => ctx.databases.common().collection('places');
const copies = () => ctx.databases.common().collection('places');
const orders = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('integration_orders');
const eventsCol = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('store_events');
const counters = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('store_event_counters');
const channels = () => ctx.databases.common().collection('storeChannels');
const eventsRepository = () => createStoreEventsRepository(ctx.databases);
const call = (k: MadeKey | undefined, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => world.asKey(k?.secret, path, headers, method, body);
const get = (path: string, k: MadeKey | undefined = key) => call(k, 'GET', path);
const post = (body: unknown, k: MadeKey = key, headers: Record<string, string> = {}) => call(k, 'POST', '/orders', body, { 'idempotency-key': randomUUID(), ...headers });
const cancel = (id: string, body?: unknown, k: MadeKey = key) => call(k, 'POST', `/orders/${id}/cancellation`, body);
const storeCall = (method: string, path: string, body?: unknown, k = store.key) => world.asStore(k, method, path, body);
const LIST = 'list-1';
const clock = () => world.office.clock;

/** Opens the whole day, every day: the hours that never close. */
const OPEN_ALL = { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '00:00', end: '24:00' }] })), daySpecial: {} };
const CLOSED = { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: false, values: [] })), daySpecial: {} };

const product = (extra: Document = {}): Document => legacyFullProduct({ integrations: { floodOrders: true }, prices: [legacyPrice({ listId: LIST, taxed: new Double(8.5) })], ...extra });
let P1: ObjectId;
let M1: ObjectId;
let M2: ObjectId;
let CAT: ObjectId;

async function seedCatalog(): Promise<void> {
  await Promise.all([db.products.deleteMany({}), db.categories.deleteMany({})]);
  P1 = new ObjectId();
  M1 = new ObjectId();
  M2 = new ObjectId();
  CAT = new ObjectId();
  await db.categories.insertOne(legacyCategory({ _id: CAT, integrations: { floodOrders: true }, variants: [M2] }));
  await db.products.insertMany([
    product({ _id: P1, variantsRequired: [], variants: [M1], categories: [CAT] }),
    product({ _id: M1, variant: { status: true, type: 'p', pricePercentagePlus: null }, prices: [legacyPrice({ listId: LIST, taxed: new Double(0.5) })] }),
    product({ _id: M2, variant: { status: true, type: 'pm', pricePercentagePlus: null }, prices: [legacyPrice({ listId: LIST, taxed: new Double(0.5) })] }),
  ]);
}

/** The settings of the place the orders need: delivery, pickup and table on, one room with a table, the hours always open, a minimum of 5.00, one cost of delivery. */
async function configurePlace(extra: Document = {}): Promise<void> {
  await places().updateOne(
    { _id: own() },
    {
      $set: {
        timezone: 'Europe/Rome',
        listId: LIST,
        'general.priceLists': [{ id: 'list-2', allYouCanEat: false }],
        deliveryTakeAway: { status: true, delivery: true, deliveryListId: '', takeAwayListId: '', shippingCosts: [{ taxed: 3, toKm: 5 }] },
        selfOrdering: { status: true },
        rooms: [{ id: 'room-1', name: 'Sala', listId: '', tables: [{ id: 'T1', name: '1' }, { id: 'T2', name: '2' }] }],
        openingTime: OPEN_ALL,
        'delivery.time': CLOSED,
        'delivery.minAmount': { EUR: { code: 'EUR', value: 5 } },
        ...extra,
      },
    },
  );
}

/** The server of the place confirmed a position and was seen now. */
async function serverUp(seen: Date = new Date(clock().now())): Promise<void> {
  await channels().deleteMany({});
  await eventsRepository().acknowledge(gid(), own(), 0, null, 0, seen);
  await eventsRepository().markSeen(gid(), own(), seen);
}


const body = (extra: Document = {}): Document => ({
  placeId: hex(own()),
  reference: 'WEB-1',
  deliveryType: 'delivery',
  customer: { name: 'Mario Rossi', telephone: '+39 333 1234567', address: { street: 'Via Roma 1', city: 'Milano', country: 'IT' } },
  products: [{ productId: hex(P1), quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }] }],
  shippingCents: 300,
  discountCents: 0,
  totalCents: 2100,
  ...extra,
});
const tableBody = (extra: Document = {}): Document => ({ placeId: hex(own()), reference: 'TBL-1', tableId: 'T1', seats: 2, products: [{ productId: hex(P1), quantity: 1, grossCents: 850 }], totalCents: 850, ...extra });
const issues = (reply: { body: { error: { details: Array<{ field: string; issue: string }> } } }): string[] => reply.body.error.details.map((detail) => `${detail.field}/${detail.issue}`);

before(async () => {
  ctx = await openTestDatabases();
  world = await startKeysWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '1000000', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '1000000', RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE: '100000', PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000', PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE: '6000', PUBLIC_API_DEFAULT_DAILY_QUOTA: '100000', PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA: '100000' } });
  db = catalogCollections(ctx, world);
  store = await world.activate(own());
  key = await world.makeKey(0, { name: 'Orders', permissions: ['orders:read', 'orders:write', 'places:read', 'catalog:read'] });
  second = await world.makeKey(0, { name: 'Second', permissions: ['orders:read', 'orders:write', 'places:read'] });
  foreign = await world.makeKey(1, { name: 'Other group', permissions: ['orders:read', 'orders:write', 'places:read'] });
  elsewhere = await world.makeKey(0, { name: 'Elsewhere', permissions: ['orders:read', 'orders:write'], restrictions: { placeIds: [hex(other())] } });
  nowhere = await world.makeKey(0, { name: 'Nowhere', permissions: ['orders:read', 'orders:write'], restrictions: { placeIds: [hex(other())] } });
  baseTime = clock().now();
  for (const index of [0, 1]) {
    const database = ctx.databases.group(world.group(index).groupId, 'cluster0');
    assert.equal(await createStoreEventsIndexes(database, world.group(index).groupId, memoryLogger().logger), true);
    assert.equal(await createPublicOrdersIndexes(database, world.group(index).groupId, memoryLogger().logger), true);
  }
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  clock().advance(baseTime - clock().now());
  limiter.reset();
  await Promise.all([0, 1].flatMap((index) => [orders(index).deleteMany({}), eventsCol(index).deleteMany({}), counters(index).deleteMany({})]));
  await groups().updateOne({ _id: gid() }, { $set: { 'settings.delivery': true, 'settings.rooms': true, 'settings.languages': ['it'], publicApi: { enabled: true } } });
  await copies().updateMany({}, { $set: { trash: false, status: true } });
  await ctx.databases.common().collection('companies').updateMany({}, { $set: { currencyCode: 'EUR' } });
  await seedCatalog();
  await configurePlace();
  if ((await world.activeKey(own())) === null) {
    store = await world.activate(own());
  }
  await serverUp();
});

describe('who may call the orders and the description of the ordering', () => {
  it('answers 401 to every wrong credential and 403 to a key without the permission, on every route', async () => {
    const id = hex(new ObjectId());
    const routes: Array<[string, string, unknown]> = [['GET', `/places/${hex(own())}/ordering`, undefined], ['POST', '/orders', body()], ['GET', '/orders', undefined], ['GET', `/orders/${id}`, undefined], ['POST', `/orders/${id}/cancellation`, {}]];
    for (const [method, path, payload] of routes) {
      assert.equal((await call(undefined, method, path, payload)).status, 401, `${method} ${path}`);
      assert.equal((await world.asKey(store.key, path, {}, method, payload)).status, 401, `${method} ${path} with a store key`);
    }
    const reader = await world.makeKey(0, { name: 'Reader', permissions: ['orders:read'] });
    const writer = await world.makeKey(0, { name: 'Writer', permissions: ['orders:write'] });
    const catalog = await world.makeKey(0, { name: 'Catalog', permissions: ['catalog:read', 'catalog:write'] });
    assert.equal((await get(`/places/${hex(own())}/ordering`, reader)).status, 403);
    assert.equal((await post(body(), reader)).status, 403);
    assert.equal((await post(body(), catalog)).status, 403);
    assert.equal((await get('/orders', writer)).status, 403);
    assert.equal((await get(`/orders/${id}`, writer)).status, 403);
    assert.equal((await cancel(id, {}, reader)).status, 403);
    assert.equal(await orders().countDocuments({}), 0);
  });

  it('describes what the place accepts, with the rules of the settings', async () => {
    const reply = await get(`/places/${hex(own())}/ordering`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const data = reply.body.data;
    assert.deepEqual([data.placeId, data.timezone, data.currency, data.accepting, data.online], [hex(own()), 'Europe/Rome', 'EUR', true, true]);
    assert.deepEqual(data.delivery, { enabled: true, priceListId: LIST, minimumCents: 500, costs: [{ upToKm: 5, grossCents: 300 }] });
    assert.deepEqual(data.pickup, { enabled: true, priceListId: LIST, minimumCents: 500 });
    assert.deepEqual(data.table, { enabled: true, rooms: [{ id: 'room-1', name: 'Sala', priceListId: LIST, tables: [{ id: 'T1', name: '1' }, { id: 'T2', name: '2' }] }] });
    assert.deepEqual(data.hours.week['0'], [{ start: '00:00', end: '24:00' }]);
    assert.deepEqual(data.hours.special, {});
    assert.equal(JSON.stringify(data).includes('integrations'), false);
    assert.equal(JSON.stringify(data).includes('devices'), false);
  });

  it('uses the price list of the service, the hours of the delivery when they exist, and shows closed days and special days', async () => {
    await configurePlace({
      deliveryTakeAway: { status: true, delivery: true, deliveryListId: 'list-2', takeAwayListId: null, shippingCosts: [] },
      rooms: [{ id: 'room-1', name: 'Sala', listId: 'list-2', tables: [{ id: 'T1', name: '1' }] }],
      'delivery.time': { weekGeneric: [{ active: true, values: [{ start: '10:00', end: '14:00' }] }, { active: false, values: [] }], daySpecial: { '2026-12-25': { closed: true, values: [] }, '2026-12-31': { closed: false, values: [{ start: '09:00', end: '12:00' }] }, bad: {} } },
    });
    const data = (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.equal(data.delivery.priceListId, 'list-2');
    assert.equal(data.pickup.priceListId, LIST);
    assert.equal(data.table.rooms[0].priceListId, 'list-2');
    assert.deepEqual(data.hours.week['0'], [{ start: '10:00', end: '14:00' }]);
    assert.deepEqual(data.hours.week['1'], []);
    assert.deepEqual(data.hours.special, { '2026-12-25': [], '2026-12-31': [{ start: '09:00', end: '12:00' }] });
  });

  it('shows no hours when the place never configured any, no minimum when the currency has none, and the euro when the company has no currency', async () => {
    await configurePlace({ openingTime: CLOSED, 'delivery.minAmount': {} });
    await ctx.databases.common().collection('companies').updateMany({}, { $set: { currencyCode: 42 } });
    const data = (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.equal(data.hours, null);
    assert.deepEqual([data.delivery.minimumCents, data.currency], [null, 'EUR']);
    await ctx.databases.common().collection('companies').updateMany({}, { $set: { currencyCode: 'USD' } });
    assert.equal((await get(`/places/${hex(own())}/ordering`)).body.data.currency, 'USD');
  });

  it('turns the services off with the functions of the group and the switches of the place', async () => {
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.delivery': false, 'settings.rooms': false } });
    let data = (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.deepEqual([data.delivery.enabled, data.pickup.enabled, data.table.enabled], [false, false, false]);
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.delivery': true, 'settings.rooms': true } });
    await configurePlace({ deliveryTakeAway: { status: true, delivery: false }, selfOrdering: { status: false } });
    data = (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.deepEqual([data.delivery.enabled, data.pickup.enabled, data.table.enabled], [false, true, false]);
    await configurePlace({ deliveryTakeAway: 'broken', rooms: [{ name: 'no id' }, { id: 'r', tables: [{ name: 'no id' }] }], 'general.priceLists': 'broken' });
    data = (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.deepEqual([data.delivery.enabled, data.pickup.enabled, data.table.rooms], [false, false, [{ id: 'r', name: null, priceListId: LIST, tables: [] }]]);
  });

  it('says accepting and online from the state of the place, its key and its server', async () => {
    const read = async () => (await get(`/places/${hex(own())}/ordering`)).body.data;
    assert.deepEqual([(await read()).accepting, (await read()).online], [true, true]);
    clock().advance(151_000);
    assert.deepEqual([(await read()).accepting, (await read()).online], [true, false]);
    await channels().deleteMany({});
    assert.deepEqual([(await read()).accepting, (await read()).online], [false, false]);
    await serverUp();
    await copies().updateOne({ _id: own() }, { $set: { status: false } });
    assert.equal((await read()).accepting, false);
    await copies().updateOne({ _id: own() }, { $set: { status: true } });
    await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()));
    assert.equal((await read()).accepting, false);
  });

  it('is a 404, the same one, for a place that does not exist, one of another group and one outside the perimeter of the key', async () => {
    const placeKey = await world.makeKey(0, { name: 'Place', permissions: ['places:read', 'orders:read'], restrictions: { placeIds: [hex(own())] } });
    assert.equal((await get(`/places/${hex(other())}/ordering`, placeKey)).status, 404);
    assert.equal((await get(`/places/${hex(world.group(1).ownPlaceId)}/ordering`)).status, 404);
    assert.equal((await get(`/places/${hex(new ObjectId())}/ordering`)).status, 404);
    assert.equal((await get(`/places/${hex(own())}/ordering`, placeKey)).status, 200);
    assert.equal((await get('/places/not-an-id/ordering')).status, 422);
    assert.equal((await get(`/places/${hex(own())}/ordering?x=1`)).status, 422);
  });
});

describe('the filter onlineOrders of the catalog', () => {
  it('lists only the products and the categories published for the orders, and never the ones with choices', async () => {
    const hidden = new ObjectId();
    const menu = new ObjectId();
    await db.products.insertMany([product({ _id: hidden, integrations: { floodOrders: false } }), product({ _id: menu, selectableBundleProducts: [{ categoryId: CAT, products: [] }] }), product({ integrations: { floodOrders: true }, selectableVariantsBundleProducts: [{ categoryId: CAT, products: [] }] })]);
    await db.categories.insertOne(legacyCategory({ integrations: { floodOrders: false } }));
    const ids = (await get('/products?onlineOrders=true&limit=50')).body.data.map((item: { id: string }) => item.id);
    assert.deepEqual([ids.includes(hex(P1)), ids.includes(hex(M1)), ids.includes(hex(hidden)), ids.includes(hex(menu))], [true, true, false, false]);
    assert.equal(ids.length, 3);
    assert.ok((await get('/products?limit=50')).body.data.length > 3);
    const categories = (await get('/categories?onlineOrders=true')).body.data;
    assert.deepEqual(categories.map((item: { id: string }) => item.id), [hex(CAT)]);
    assert.equal((await get('/categories')).body.data.length, 2);
    assert.equal((await get('/products?onlineOrders=false')).status, 422);
    assert.equal((await get('/categories?onlineOrders=false')).status, 422);
  });
});

describe('the creation of an order', () => {
  it('creates the three kinds of order, answers 201 with Location and the order, and the server of the store reads each one in the events', async () => {
    const delivery = await post(body());
    assert.equal(delivery.status, 201, JSON.stringify(delivery.body));
    assert.equal(delivery.headers.get('location'), `/public/v1/orders/${delivery.body.data.id}`);
    assert.equal(delivery.headers.get('cache-control'), 'no-store');
    const pickup = await post(body({ reference: 'PU-1', deliveryType: 'pickup', shippingCents: 0, totalCents: 1800, customer: { name: 'Anna', telephone: '333' } }));
    assert.equal(pickup.status, 201, JSON.stringify(pickup.body));
    const table = await post(tableBody());
    assert.equal(table.status, 201, JSON.stringify(table.body));
    const order = delivery.body.data;
    assert.deepEqual([order.type, order.status, order.delivered, order.overdue, order.priceMismatch, order.reference, order.placeId, order.currency], ['delivery', 'pending', false, false, false, 'WEB-1', hex(own()), 'EUR']);
    assert.deepEqual([order.shippingCents, order.discountCents, order.totalCents, order.priceListId], [300, 0, 2100, LIST]);
    assert.deepEqual(order.products, [{ productId: hex(P1), quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }] }]);
    assert.deepEqual(order.customer, { name: 'Mario Rossi', telephone: '+39 333 1234567', email: null, address: { street: 'Via Roma 1', postcode: null, city: 'Milano', province: null, country: 'IT', notes: null, latitude: null, longitude: null } });
    assert.deepEqual([table.body.data.type, table.body.data.tableId, table.body.data.seats, table.body.data.customer], ['table', 'T1', 2, null]);
    for (const hidden of ['apiKeyId', 'publicKey', 'eventSeq', 'version', 'statusHistory', 'floodCloud']) {
      assert.equal(JSON.stringify(delivery.body).includes(hidden), false, hidden);
    }
    const events = await storeCall('GET', '/store-context/events?after=0');
    assert.equal(events.status, 200, JSON.stringify(events.body));
    assert.deepEqual(events.body.data.map((item: Document) => [item.seq, item.type, item.current.type, item.current.status, item.current.origin]), [[1, 'order.created', 'delivery', 'pending', 'public'], [2, 'order.created', 'pickup', 'pending', 'public'], [3, 'order.created', 'table', 'pending', 'public']]);
    const stored = (await orders().findOne({ _id: ObjectId.createFromHexString(order.id) }))!;
    assert.equal('received' in stored, false);
    assert.deepEqual([stored['provider'], stored['deliveryType'], stored['floodCloud'].eventSeq, stored['floodCloud'].origin, stored['discountValue']], ['flood', 'delivery', 1, 'public', 0]);
    assert.equal(stored['products'][0].variants[0].qt, 2);
  });

  it('stores the payments and the amounts as the legacy reads them, the payments back in cents (1.15 and 8.29 never lose a cent)', async () => {
    const reply = await post(body({ reference: 'PAY-1', discountCents: 11, shippingCents: 0, totalCents: 1789, payments: [{ id: 'p1', method: 'electronic', amountCents: 115, paidAt: '2026-12-14T18:29:00.000Z' }, { id: 'p2', method: 'cash', amountCents: 829 }] }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.payments.map((payment: Document) => [payment.id, payment.method, payment.amountCents]), [['p1', 'electronic', 115], ['p2', 'cash', 829]]);
    assert.equal(reply.body.data.payments[0].paidAt, '2026-12-14T18:29:00.000Z');
    const stored = (await orders().findOne({ reference: 'PAY-1' }))!;
    assert.deepEqual(stored['payments'].map((payment: Document) => payment['amount']), [1.15, 8.29]);
    assert.equal(stored['prepaid'], false);
    const prepaid = await post(body({ reference: 'PAY-2', totalCents: 2100, payments: [{ id: 'p1', method: 'electronic', amountCents: 2100 }] }));
    assert.equal((await orders().findOne({ reference: 'PAY-2' }))!['prepaid'], true);
    assert.equal(prepaid.body.data.payments[0].amountCents, 2100);
    // The declared total of the legacy document is the goods minus the discount: the quantity of a modifier is per unit in the contract.
    const document = (await orders().findOne({ reference: 'PAY-1' }))!;
    const goods = (document['products'] as Document[]).reduce((sum, line) => sum + (line['qt'] as number) * (line['price'] as number) + (line['variants'] as Document[]).filter((variant) => variant['type'] === 'p').reduce((extra, variant) => extra + (variant['qt'] as number) * (variant['price'] as number), 0), 0);
    assert.equal(Math.round((goods - (document['discountValue'] as number)) * 100), 1800 - 11);
  });

  it('repeats the same answer for the same Idempotency-Key, refuses a new key with the same reference, and writes one order and one event whatever the parallel calls', async () => {
    const keyed = { 'idempotency-key': randomUUID() };
    const first = await post(body(), key, keyed);
    await finishedIdempotencyRecord(ctx.databases, keyed['idempotency-key']);
    const again = await post(body(), key, keyed);
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await orders().countDocuments({}), 1);
    const taken = await post(body());
    assert.equal(taken.status, 409);
    assert.deepEqual(taken.body.error.details, [{ field: 'reference', issue: 'taken' }]);
    assert.equal(await orders().countDocuments({}), 1);
    assert.equal(await eventsCol().countDocuments({}), 1);
    assert.equal((await counters().findOne({ _id: own() }))!['lastSeq'], 1);
    // The reference is free for another key and for another place.
    assert.equal((await post(body(), second)).status, 201);
    const results = await Promise.all(Array.from({ length: 8 }, () => post(body({ reference: 'RACE-1' }))));
    assert.deepEqual(results.map((reply) => reply.status).sort(), [201, 409, 409, 409, 409, 409, 409, 409]);
    const same = { 'idempotency-key': randomUUID() };
    const parallel = await Promise.all(Array.from({ length: 6 }, () => post(body({ reference: 'RACE-2' }), key, same)));
    assert.equal(new Set(parallel.filter((reply) => reply.status === 201).map((reply) => reply.body.data.id)).size, 1);
    assert.equal(await orders().countDocuments({ reference: 'RACE-2' }), 1);
    assert.equal(await eventsCol().countDocuments({}), await orders().countDocuments({}));
    assert.deepEqual((await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']), Array.from({ length: await orders().countDocuments({}) }, (_, index) => index + 1));
  });

  it('keeps no personal data for a retry: only the id, and the order is read again with what the key may see now', async () => {
    const limited = await world.makeKey(0, { name: 'Moved', permissions: ['orders:read', 'orders:write'] });
    const keyed = { 'idempotency-key': randomUUID() };
    const first = await post(body({ reference: 'KEEP-1' }), limited, keyed);
    const records = [await finishedIdempotencyRecord(ctx.databases, keyed['idempotency-key'])];
    assert.deepEqual(records.map((record) => record['response'].body), [first.body.data.id]);
    assert.equal(/Mario|Via Roma|\+39/.test(JSON.stringify(records)), false);
    // The retry shows the order as it is now.
    assert.equal((await cancel(first.body.data.id, undefined, limited)).status, 200);
    const again = await post(body({ reference: 'KEEP-1' }), limited, keyed);
    assert.deepEqual([again.status, again.body.data.status, again.headers.get('location')], [201, 'canceled', first.headers.get('location')]);
    // Restricted to another place in the meantime, the key no longer reads it.
    await ctx.databases.common().collection('apiKeys').updateOne({ name: 'Moved' }, { $set: { 'restrictions.placeIds': [other()] } });
    assert.equal((await post(body({ reference: 'KEEP-1' }), limited, keyed)).status, 404);
  });

  it('refuses an order that names too many different products', async () => {
    const products = Array.from({ length: 11 }, () => ({ productId: hex(new ObjectId()), quantity: 1, grossCents: 100, modifiers: Array.from({ length: 46 }, () => ({ productId: hex(new ObjectId()), type: 'add', quantity: 1, grossCents: 0 })) }));
    assert.deepEqual(issues(await post(body({ products, shippingCents: 0, totalCents: 1100 }))), ['products/maxItems']);
  });

  it('refuses a body that is not valid with every problem it finds, the field of each, and writes nothing', async () => {
    const cases: Array<[string, Document, string[]]> = [
      ['neither a table nor a delivery type', body({ deliveryType: undefined }), ['deliveryType/required']],
      ['a table with a delivery type', tableBody({ deliveryType: 'delivery' }), ['deliveryType/notAllowed']],
      ['a table with a date, an address and a shipping', tableBody({ deliveryDate: new Date(clock().now() + 3_600_000).toISOString(), customer: { address: { street: 'x' } }, shippingCents: 5, totalCents: 855 }), ['deliveryDate/notAllowed', 'customer.address/notAllowed', 'shippingCents/notAllowed']],
      ['seats on a delivery', body({ seats: 2 }), ['seats/notAllowed']],
      ['a delivery with no customer', body({ customer: undefined }), ['customer.name/required', 'customer.telephone/required', 'customer.address/required']],
      ['a delivery with an address with nothing in it', body({ customer: { name: 'A', telephone: '1', address: {} } }), ['customer.address.street/required', 'customer.address.city/required']],
      ['a pickup with no name and no telephone', body({ deliveryType: 'pickup', customer: { email: 'a@example.com' }, shippingCents: 0, totalCents: 1800 }), ['customer.name/required', 'customer.telephone/required']],
      ['a modifier that removes with a price', body({ products: [{ productId: hex(P1), quantity: 2, grossCents: 850, modifiers: [{ productId: hex(M2), type: 'remove', quantity: 1, grossCents: 10 }] }], totalCents: 2000 }), ['products.0.modifiers.0.grossCents/incorrect']],
      ['a total that does not add up and a discount over the goods', body({ discountCents: 5000, totalCents: 1 }), ['discountCents/incorrect', 'totalCents/incorrect']],
      ['payments over the total and a repeated payment', body({ payments: [{ id: 'p', method: 'cash', amountCents: 2000 }, { id: 'p', method: 'cash', amountCents: 200 }] }), ['payments/incorrect', 'payments.1.id/incorrect']],
      ['a place that does not exist', body({ placeId: hex(new ObjectId()) }), ['placeId/notFound']],
      ['the place of another group', body({ placeId: hex(world.group(1).ownPlaceId) }), ['placeId/notFound']],
      ['a date that is too old', body({ deliveryDate: new Date(clock().now() - 6 * 60_000).toISOString() }), ['deliveryDate/range']],
      ['a date that is too far', body({ deliveryDate: new Date(clock().now() + 31 * 86_400_000).toISOString() }), ['deliveryDate/range']],
      ['a table that does not exist', tableBody({ tableId: 'T9' }), ['tableId/notFound']],
      ['a price list the place does not have', body({ priceListId: 'list-9' }), ['priceListId/notAvailable']],
      ['less than the minimum', body({ products: [{ productId: hex(P1), quantity: 1, grossCents: 450 }], shippingCents: 0, totalCents: 450 }), ['totalCents/minimumOrder']],
    ];
    for (const [name, payload, expected] of cases) {
      const reply = await post(payload);
      assert.equal(reply.status, 422, `${name}: ${JSON.stringify(reply.body)}`);
      assert.deepEqual(issues(reply).sort(), [...expected].sort(), name);
    }
    assert.equal(await orders().countDocuments({}), 0);
    assert.equal(await eventsCol().countDocuments({}), 0);
  });

  it('refuses the shapes the schema does not allow: unknown keys, hidden characters, limits, an empty list, a body that is too big', async () => {
    const cases: Array<[Document, string]> = [
      [body({ extra: 1 }), 'extra/unknown'],
      [body({ reference: '' }), 'reference/minLength'],
      [body({ reference: 'a\nb' }), 'reference/format'],
      [body({ reference: 'x'.repeat(101) }), 'reference/maxLength'],
      [body({ products: [] }), 'products/minLength'],
      [body({ products: [{ productId: hex(P1), quantity: 0, grossCents: 850 }] }), 'products.0.quantity/minimum'],
      [body({ products: [{ productId: hex(P1), quantity: 1000, grossCents: 850 }] }), 'products.0.quantity/maximum'],
      [body({ products: [{ productId: hex(P1), quantity: 1, grossCents: -1 }] }), 'products.0.grossCents/minimum'],
      [body({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 100, grossCents: 50 }] }] }), 'products.0.modifiers.0.quantity/maximum'],
      [body({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'other', quantity: 1, grossCents: 50 }] }] }), 'products.0.modifiers.0.type/enum'],
      [body({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, note: `${'a'.repeat(301)}` }] }), 'products.0.note/maxLength'],
      [body({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, note: 'a​b' }] }), 'products.0.note/format'],
      [body({ note: 'a'.repeat(2001) }), 'note/maxLength'],
      [body({ seats: 100 }), 'seats/maximum'],
      [body({ totalCents: 100_000_001 }), 'totalCents/maximum'],
      [body({ customer: { name: 'A', telephone: '1', address: { street: 'x', city: 'y', country: 'it' } } }), 'customer.address.country/pattern'],
      [body({ customer: { name: 'A', telephone: '1', address: { street: 'x', city: 'y', latitude: 91 } } }), 'customer.address.latitude/maximum'],
      [body({ customer: { name: 'A', telephone: 'abc' } }), 'customer.telephone/format'],
      [body({ deliveryType: 'drone' }), 'deliveryType/enum'],
      [body({ deliveryDate: 'tomorrow' }), 'deliveryDate/format'],
      [body({ placeId: 'nope' }), 'placeId/format'],
      [body({ tableId: 'a b' }), 'tableId/pattern'],
      [body({ payments: [{ id: 'p', method: 'm'.repeat(31), amountCents: 1 }] }), 'payments.0.method/maxLength'],
    ];
    for (const [payload, expected] of cases) {
      const reply = await post(payload);
      assert.equal(reply.status, 422, expected);
      assert.ok(issues(reply).includes(expected), `${expected} in ${issues(reply).join()}`);
    }
    assert.equal((await post(undefined)).status, 422);
    const big = await post(body({ note: 'x'.repeat(200_000) }));
    assert.equal(big.status, 413);
    assert.equal((await call(key, 'POST', '/orders', body())).status, 422);
    assert.equal(await orders().countDocuments({}), 0);
  });

  it('treats a field sent as null as a field left out', async () => {
    const reply = await post(body({ tableId: null, deliveryDate: null, priceListId: null, note: null, seats: null, discountCents: null, shippingCents: null, payments: null, totalCents: 1800, customer: { name: 'A', telephone: '1', email: null, address: { street: 'x', city: 'y', postcode: null, latitude: null } } }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.data.shippingCents, 0);
  });
});

describe('what stops an order: the place that cannot receive it, the hours and the catalog', () => {
  const conflicts = async (payload: Document): Promise<string[]> => {
    const reply = await post(payload);
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    return reply.body.error.details.map((detail: { field: string; issue: string }) => `${detail.field}/${detail.issue}`);
  };

  it('says notAccepting when the place is not operational, the service is off, nobody holds a key or the server never confirmed a position', async () => {
    await copies().updateOne({ _id: own() }, { $set: { status: false } });
    assert.deepEqual(await conflicts(body()), ['placeId/notAccepting']);
    await copies().updateOne({ _id: own() }, { $set: { status: true } });
    await configurePlace({ deliveryTakeAway: { status: true, delivery: false } });
    assert.deepEqual(await conflicts(body()), ['placeId/notAccepting']);
    assert.equal((await post(body({ reference: 'PU-1', deliveryType: 'pickup', shippingCents: 0, totalCents: 1800, customer: { name: 'A', telephone: '1' } }))).status, 201);
    await configurePlace({ selfOrdering: { status: false } });
    assert.deepEqual(await conflicts(tableBody()), ['placeId/notAccepting']);
    await configurePlace();
    await channels().deleteMany({});
    await eventsRepository().markSeen(gid(), own(), new Date(clock().now()));
    assert.deepEqual(await conflicts(body({ reference: 'NEW-1' })), ['placeId/notAccepting']);
    await serverUp();
    await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()));
    assert.deepEqual(await conflicts(body({ reference: 'NEW-2' })), ['placeId/notAccepting']);
    assert.equal(await orders().countDocuments({ reference: { $in: ['NEW-1', 'NEW-2'] } }), 0);
  });

  it('says placeOffline for a table and for an order to prepare within the hour, but accepts one for later, until the server is silent for five minutes', async () => {
    clock().advance(4 * 60_000);
    assert.equal((await post(tableBody())).status, 201);
    clock().advance(2 * 60_000);
    assert.deepEqual(await conflicts(tableBody({ reference: 'TBL-2' })), ['placeId/placeOffline']);
    assert.deepEqual(await conflicts(body({ reference: 'NOW-1' })), ['placeId/placeOffline']);
    const soon = new Date(clock().now() + 30 * 60_000).toISOString();
    assert.deepEqual(await conflicts(body({ reference: 'SOON-1', deliveryDate: soon })), ['placeId/placeOffline']);
    const later = new Date(clock().now() + 2 * 3_600_000).toISOString();
    assert.equal((await post(body({ reference: 'LATER-1', deliveryDate: later }))).status, 201);
    await channels().updateOne({ _id: own() }, { $unset: { seenAt: '' } });
    assert.deepEqual(await conflicts(body({ reference: 'NOW-2' })), ['placeId/placeOffline']);
    await eventsRepository().markSeen(gid(), own(), new Date(clock().now()));
    assert.equal((await post(body({ reference: 'NOW-3' }))).status, 201);
    assert.equal(await orders().countDocuments({ reference: { $in: ['TBL-2', 'NOW-1', 'SOON-1', 'NOW-2'] } }), 0);
  });

  it('judges the date against the hours of the place in its time zone, daylight saving time included', async () => {
    const stamp = (iso: string) => clock().advance(Date.parse(iso) - clock().now());
    // 2026-03-29 is the day the clocks of Rome move forward: 02:00 does not exist, 12:00 local is 10:00 UTC.
    await configurePlace({ openingTime: { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }] })), daySpecial: { '2026-03-29': { closed: false, values: [{ start: '10:00', end: '11:00' }] }, '2026-03-30': { closed: true, values: [] } } }, 'delivery.time': CLOSED });
    stamp('2026-03-28T20:00:00.000Z');
    await serverUp();
    const at = (iso: string) => body({ reference: `H-${iso}`, deliveryDate: iso });
    // 2026-03-29 10:30 local (CEST, UTC+2) is 08:30 UTC: inside the special day. 11:30 local is 09:30 UTC: outside it.
    assert.equal((await post(at('2026-03-29T08:30:00.000Z'))).status, 201);
    assert.deepEqual(issues(await post(at('2026-03-29T09:30:00.000Z'))), ['deliveryDate/closed']);
    // 2026-03-30 is closed all day; 2026-03-31 uses the week: 13:00 local (11:00 UTC) is between the two slots, 15:00 local (13:00 UTC) is inside.
    assert.deepEqual(issues(await post(at('2026-03-30T10:00:00.000Z'))), ['deliveryDate/closed']);
    assert.deepEqual(issues(await post(at('2026-03-31T11:00:00.000Z'))), ['deliveryDate/closed']);
    assert.equal((await post(at('2026-03-31T13:00:00.000Z'))).status, 201);
    // The end of a slot is not inside it.
    assert.deepEqual(issues(await post(at('2026-03-31T10:00:00.000Z'))), ['deliveryDate/closed']);
    // The delivery hours win over the opening hours when they have a day open.
    await configurePlace({ 'delivery.time': { weekGeneric: [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: true, values: [{ start: '00:00', end: '24:00' }] })), daySpecial: {} } });
    assert.equal((await post(at('2026-03-30T10:00:00.000Z'))).status, 201);
    // And with no date the order is for now: closed when now is outside the hours.
    await configurePlace({ openingTime: CLOSED, 'delivery.time': { weekGeneric: [], daySpecial: { '2026-03-28': { closed: false, values: [{ start: '00:00', end: '24:00' }] } } } });
    assert.equal((await post(body({ reference: 'NOW-OPEN' }))).status, 201);
    stamp('2026-04-02T08:00:00.000Z');
    await serverUp();
    assert.deepEqual(issues(await post(body({ reference: 'NOW-CLOSED' }))), ['deliveryDate/closed']);
    // The hours of the delivery say nothing of a guest who sits at a table.
    assert.equal((await post(tableBody({ reference: 'TABLE-CLOSED' }))).status, 201);
    // A date without its time would mean midnight UTC: it is refused.
    assert.deepEqual(issues(await post(body({ reference: 'DATE-ONLY', deliveryDate: '2026-04-03' }))), ['deliveryDate/format']);
  });

  it('refuses a product that is missing, in the trash, off, not published, out of its period, not sold at the place, or a modifier as a line, each with its own field', async () => {
    const make = async (extra: Document): Promise<string> => {
      const id = new ObjectId();
      await db.products.insertOne(product({ _id: id, ...extra }));
      return hex(id);
    };
    const bad: string[] = [
      hex(new ObjectId()),
      await make({ trash: true }),
      await make({ status: false }),
      await make({ integrations: { floodOrders: false } }),
      await make({ integrations: 'broken' }),
      await make({ startDate: new Date(clock().now() + 86_400_000) }),
      await make({ endDate: new Date(clock().now() - 86_400_000) }),
      await make({ placesAvailability: [placeEntry(other())] }),
      await make({ placesAvailability: ['anomalous'] }),
      hex(M1),
    ];
    const reply = await post(body({ products: bad.map((productId) => ({ productId, quantity: 1, grossCents: 100 })), shippingCents: 0, totalCents: 100 * bad.length }));
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.deepEqual(issues(reply), bad.map((_, index) => `products.${String(index)}.productId/notAvailable`));
    const open = await make({ startDate: new Date(clock().now() - 86_400_000), endDate: new Date(clock().now() + 86_400_000), placesAvailability: [placeEntry(own())] });
    const historical = await make({ placesAvailability: [own()] });
    assert.equal((await post(body({ reference: 'OK-1', products: [open, historical].map((productId) => ({ productId, quantity: 1, grossCents: 850 })), shippingCents: 0, totalCents: 1700 }))).status, 201);
  });

  it('refuses a composable product, a modifier that is not allowed, one that is not a modifier, one of the wrong kind, and accepts the ones the product or its category gives', async () => {
    const menu = new ObjectId();
    const choices = new ObjectId();
    const bare = new ObjectId();
    const excluded = new ObjectId();
    const viaCategory = new ObjectId();
    const byKind = new ObjectId();
    const info = new ObjectId();
    const KIND = new ObjectId();
    await db.categories.insertMany([legacyCategory({ _id: KIND, integrations: { floodOrders: true } })]);
    await db.products.insertMany([
      product({ _id: menu, selectableBundleProducts: [{ categoryId: CAT, products: [] }] }),
      product({ _id: choices, selectableVariantsBundleProducts: [{ categoryId: CAT, products: [] }] }),
      product({ _id: bare, categories: [] }),
      product({ _id: excluded, categories: [CAT], variantsExcluded: [M2] }),
      product({ _id: viaCategory, variant: { status: true, type: 'm' }, categories: [KIND] }),
      product({ _id: byKind, variantsCategories: [KIND] }),
      product({ _id: info, variant: { status: true, type: 'i' }, categories: [KIND] }),
    ]);
    await db.products.updateOne({ _id: M1 }, { $set: { categories: [KIND.toHexString()] } });
    const line = (productId: ObjectId, modifiers: Document[] = []) => ({ productId: hex(productId), quantity: 1, grossCents: 850, modifiers });
    const add = (id: ObjectId, grossCents = 50) => ({ productId: hex(id), type: 'add', quantity: 1, grossCents });
    const reply = await post(body({
      products: [line(menu), line(choices), line(bare, [add(M1)]), line(excluded, [add(M2)]), line(P1, [add(P1)]), line(P1, [{ productId: hex(M1), type: 'remove', quantity: 1, grossCents: 0 }]), line(P1, [{ productId: hex(info), type: 'info', quantity: 1, grossCents: 0 }]), line(P1, [{ productId: hex(new ObjectId()), type: 'add', quantity: 1, grossCents: 0 }])],
      shippingCents: 0,
      discountCents: 0,
      totalCents: 8 * 850 + 3 * 50,
    }));
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.deepEqual(issues(reply), [
      'products.0.productId/notOrderable',
      'products.1.productId/notOrderable',
      'products.2.modifiers.0.productId/notAllowed',
      'products.3.modifiers.0.productId/notAllowed',
      'products.4.modifiers.0.productId/notAvailable',
      'products.5.modifiers.0.type/incorrect',
      'products.6.modifiers.0.productId/notAllowed',
      'products.7.modifiers.0.productId/notAvailable',
    ]);
    // Allowed: by the list of the product (M1), by the list of its category (M2, a modifier of both kinds), by a category of modifiers of the product (`viaCategory` is a removal of the category KIND).
    const ok = await post(body({
      reference: 'OK-2',
      products: [line(P1, [add(M1), add(M2, 50), { productId: hex(M2), type: 'remove', quantity: 1, grossCents: 0 }]), line(byKind, [{ productId: hex(viaCategory), type: 'remove', quantity: 1, grossCents: 0 }])],
      shippingCents: 0,
      totalCents: 2 * 850 + 100,
    }));
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
  });

  it('checks the price list the order names against the ones of the place and prices the table with the list of its room', async () => {
    assert.equal((await post(body({ reference: 'PL-1', priceListId: 'list-2' }))).status, 201);
    assert.equal((await post(body({ reference: 'PL-2', priceListId: LIST }))).status, 201);
    await configurePlace({ rooms: [{ id: 'room-1', name: 'Sala', listId: 'list-2', tables: [{ id: 'T1', name: '1' }] }] });
    const reply = await post(tableBody({ reference: 'PL-3' }));
    assert.equal(reply.status, 201);
    assert.equal(reply.body.data.priceListId, 'list-2');
    assert.equal(reply.body.data.priceMismatch, true);
  });

  it('flags priceMismatch and accepts the order: a different price, a price with no rule, tiers, bands, days, periods and the percentage of a modifier', async () => {
    await configurePlace({ 'delivery.minAmount': {} });
    const flagged = async (extra: Document, reference: string) => {
      const reply = await post(body({ reference, ...extra }));
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      return reply.body.data.priceMismatch as boolean;
    };
    assert.equal(await flagged({}, 'M-0'), false);
    assert.equal(await flagged({ products: [{ productId: hex(P1), quantity: 2, grossCents: 800 }], shippingCents: 300, totalCents: 1900 }, 'M-1'), true);
    assert.equal(await flagged({ products: [{ productId: hex(P1), quantity: 2, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 60 }] }], totalCents: 2120 }, 'M-2'), true);
    // A product with no price in the list is flagged.
    const none = new ObjectId();
    await db.products.insertOne(product({ _id: none, prices: [legacyPrice({ listId: 'list-9' })] }));
    assert.equal(await flagged({ products: [{ productId: hex(none), quantity: 1, grossCents: 850 }], shippingCents: 0, totalCents: 850 }, 'M-3'), true);
    // Rules: a tier from 3 units, a rule with a band that wins, one with days, one with a period that has ended, one that has not started.
    const rules = new ObjectId();
    const wall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(new Date(clock().now()));
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wall.find((part) => part.type === 'weekday')!.value);
    const minutes = (Number(wall.find((part) => part.type === 'hour')!.value) % 24) * 60;
    const hhmm = (total: number) => `${String(Math.floor(((total + 1440) % 1440) / 60)).padStart(2, '0')}:00`;
    await db.products.insertOne(
      product({
        _id: rules,
        prices: [
          legacyPrice({ id: 'a', listId: LIST, taxed: new Double(10) }),
          legacyPrice({ id: 'b', listId: LIST, taxed: new Double(9), fromQt: 3 }),
          legacyPrice({ id: 'c', listId: LIST, taxed: new Double(7), weekDays: [(weekday + 1) % 7] }),
          legacyPrice({ id: 'd', listId: LIST, taxed: new Double(6), endDate: new Date(clock().now() - 86_400_000) }),
          legacyPrice({ id: 'e', listId: LIST, taxed: new Double(5), startDate: new Date(clock().now() + 86_400_000) }),
          legacyPrice({ id: 'f', listId: LIST, taxed: new Double(4), startTimeDaily: hhmm(minutes + 120), endTimeDaily: hhmm(minutes + 180) }),
          legacyPrice({ id: 'g', listId: LIST, taxed: 'broken' }),
          legacyPrice({ id: 'h', listId: LIST, taxed: new Double(3), weekDays: [weekday], startDate: new Date(clock().now() - 86_400_000), endDate: new Date(clock().now() + 86_400_000) }),
        ],
      }),
    );
    // One unit: rule `h` (days and period) wins over `a`.
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 300 }], shippingCents: 200, totalCents: 500 }, 'M-4'), false);
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 1000 }], shippingCents: 0, totalCents: 1000 }, 'M-5'), true);
    // A band that wraps midnight and holds now wins over everything.
    await db.products.updateOne({ _id: rules }, { $set: { 'prices.5.startTimeDaily': hhmm(minutes - 60), 'prices.5.endTimeDaily': hhmm(minutes + 60) } });
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 400 }], shippingCents: 100, totalCents: 500 }, 'M-6'), false);
    await db.products.updateOne({ _id: rules }, { $set: { 'prices.5.startTimeDaily': hhmm(minutes + 120), 'prices.5.endTimeDaily': hhmm(minutes + 60) } });
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 400 }], shippingCents: 100, totalCents: 500 }, 'M-7'), false);
    // Quantity: three units of the product count for the tier even in two lines.
    await db.products.updateOne({ _id: rules }, { $set: { 'prices.5.startTimeDaily': null, 'prices.5.endTimeDaily': null, 'prices.7.weekDays': [(weekday + 2) % 7] } });
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 2, grossCents: 900 }, { productId: hex(rules), quantity: 1, grossCents: 900 }], shippingCents: 0, totalCents: 2700 }, 'M-8'), false);
    // One unit: the price of the tier is not its price, and the base price is.
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 1000 }], shippingCents: 0, totalCents: 1000 }, 'M-8A'), false);
    assert.equal(await flagged({ products: [{ productId: hex(rules), quantity: 1, grossCents: 900 }], shippingCents: 0, totalCents: 900 }, 'M-8B'), true);
    // The percentage of a modifier is taken of the expected price of the product.
    await db.products.updateOne({ _id: M1 }, { $set: { 'variant.pricePercentagePlus': 10 } });
    assert.equal(await flagged({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 85 }] }], shippingCents: 0, totalCents: 935 }, 'M-9'), false);
    assert.equal(await flagged({ products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }] }], shippingCents: 0, totalCents: 900 }, 'M-10'), true);
  });
});

const makeOrder = async (reference: string, extra: Document = {}, k: MadeKey = key): Promise<string> => {
  const reply = await post(body({ reference, ...extra }), k);
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
};
const storeStatus = (id: string, payload: unknown, k = store.key) => storeCall('PUT', `/store-context/integration-orders/${id}/status`, payload, k);

describe('the reads: one order, the list and its filters, the perimeter of the key', () => {
  it('reads an order with the state the store gave it, and tells whether the server of the store confirmed it', async () => {
    const id = await makeOrder('R-1');
    const created = (await get(`/orders/${id}`)).body.data;
    assert.deepEqual([created.status, created.delivered, created.eta, created.reason, created.canceledBy], ['pending', false, null, null, null]);
    assert.equal((await get(`/orders/${id}`)).headers.get('cache-control'), 'no-store');
    const eta = new Date(clock().now() + 20 * 60_000).toISOString();
    assert.equal((await storeStatus(id, { status: 'accepted', eta })).status, 204);
    const accepted = (await get(`/orders/${id}`)).body.data;
    assert.deepEqual([accepted.status, accepted.eta, accepted.delivered], ['accepted', eta, false]);
    const seq = (await eventsCol().findOne({ resourceId: ObjectId.createFromHexString(id) }))!['seq'] as number;
    assert.equal((await storeCall('PUT', '/store-context/events/position', { acknowledged: seq })).status, 204);
    assert.equal((await get(`/orders/${id}`)).body.data.delivered, true);
    assert.equal((await get('/orders')).body.data[0].delivered, true);
    assert.equal((await storeStatus(id, { status: 'rejected', reason: 'Closed' })).status, 409);
    const other2 = await makeOrder('R-2');
    assert.equal((await storeStatus(other2, { status: 'rejected', reason: 'Closed today' })).status, 204);
    const rejected = (await get(`/orders/${other2}`)).body.data;
    assert.deepEqual([rejected.status, rejected.reason, rejected.canceledBy], ['rejected', 'Closed today', null]);
    const storeCanceled = await makeOrder('R-3');
    assert.equal((await storeStatus(storeCanceled, { status: 'canceled' })).status, 204);
    assert.equal((await get(`/orders/${storeCanceled}`)).body.data.canceledBy, 'store');
    assert.equal((await get(`/orders/${hex(new ObjectId())}`)).status, 404);
    assert.equal((await get('/orders/nope')).status, 422);
  });

  it('marks an order overdue when the store does not answer, and one for later when its time comes near', async () => {
    const id = await makeOrder('O-1');
    const later = new Date(clock().now() + 3 * 3_600_000);
    const scheduled = await makeOrder('O-2', { deliveryDate: later.toISOString() });
    assert.equal((await get(`/orders/${id}`)).body.data.overdue, false);
    clock().advance(3 * 60_000);
    assert.equal((await get(`/orders/${id}`)).body.data.overdue, true);
    assert.equal((await get(`/orders/${scheduled}`)).body.data.overdue, false);
    clock().advance(2 * 3_600_000 - 3 * 60_000 + 3 * 60_000);
    assert.equal((await get(`/orders/${scheduled}`)).body.data.overdue, true);
    assert.equal((await storeStatus(id, { status: 'accepted' })).status, 204);
    assert.equal((await get(`/orders/${id}`)).body.data.overdue, false);
  });

  it('lists in pages by update time, with the filters, the cursor and no-store, and polls with updatedSince', async () => {
    const ids: string[] = [];
    for (let n = 1; n <= 5; n += 1) {
      ids.push(await makeOrder(`L-${String(n)}`, n === 4 ? { deliveryType: 'pickup', shippingCents: 0, totalCents: 1800, customer: { name: 'A', telephone: '1' } } : {}));
      clock().advance(1000);
    }
    const table = await post(tableBody({ reference: 'L-6' }));
    ids.push(table.body.data.id);
    const first = await get('/orders?limit=4');
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual(first.body.data.map((item: { id: string }) => item.id), ids.slice(0, 4));
    assert.equal(typeof first.body.page.next, 'string');
    const second = await get(`/orders?limit=4&cursor=${first.body.page.next as string}`);
    assert.deepEqual(second.body.data.map((item: { id: string }) => item.id), ids.slice(4));
    assert.equal(second.body.page.next, null);
    assert.equal((await get('/orders')).body.data.length, 6);
    assert.deepEqual((await get('/orders?type=pickup')).body.data.map((item: { reference: string }) => item.reference), ['L-4']);
    assert.deepEqual((await get('/orders?reference=L-2')).body.data.map((item: { reference: string }) => item.reference), ['L-2']);
    assert.deepEqual((await get(`/orders?placeId=${hex(own())}&reference=L-2`)).body.data.map((item: { reference: string }) => item.reference), ['L-2']);
    assert.deepEqual((await get(`/orders?placeId=${hex(own())}&reference=NONE`)).body.data, []);
    assert.equal((await get(`/orders?placeId=${hex(own())}`)).body.data.length, 6);
    assert.equal((await get('/orders?status=accepted')).body.data.length, 0);
    clock().advance(1000);
    assert.equal((await storeStatus(ids[0]!, { status: 'accepted' })).status, 204);
    assert.deepEqual((await get('/orders?status=accepted')).body.data.map((item: { id: string }) => item.id), [ids[0]]);
    const since = (await get(`/orders/${ids[5]}`)).body.data.updatedAt;
    const polled = await get(`/orders?updatedSince=${encodeURIComponent(since)}`);
    assert.deepEqual(polled.body.data.map((item: { id: string }) => item.id), [ids[5], ids[0]]);
    for (const bad of ['limit=0', 'limit=51', 'type=drone', 'status=gone', 'updatedSince=x', 'cursor=garbage', 'placeId=x', 'extra=1', `cursor=${Buffer.from(JSON.stringify({ ver: 9, d: 'x', i: 'y' })).toString('base64url')}`]) {
      assert.equal((await get(`/orders?${bad}`)).status, 422, bad);
    }
  });

  it('shows to a key only its own orders, and in the places of its perimeter: another key of the group, another place and another group see nothing', async () => {
    const mine = await makeOrder('I-1');
    assert.equal((await get(`/orders/${mine}`, second)).status, 404);
    assert.deepEqual((await get('/orders', second)).body.data, []);
    assert.equal((await cancel(mine, {}, second)).status, 404);
    const group1 = foreign;
    assert.equal((await get(`/orders/${mine}`, group1)).status, 404);
    assert.deepEqual((await get('/orders', group1)).body.data, []);
    assert.equal((await post(body(), group1)).status, 422);
    const placeKey = elsewhere;
    assert.deepEqual((await get('/orders', placeKey)).body.data, []);
    assert.equal((await get(`/orders/${mine}`, placeKey)).status, 404);
    assert.equal((await get(`/orders?placeId=${hex(own())}`, placeKey)).status, 404);
    assert.equal((await post(body({ reference: 'I-2' }), placeKey)).status, 422);
    await copies().updateOne({ _id: other() }, { $set: { trash: true } });
    await places().updateOne({ _id: other() }, { $set: { trash: true } });
    assert.equal((await get('/orders', nowhere)).status, 404);
    assert.equal((await post(body({ reference: 'I-3' }), nowhere)).status, 404);
    assert.equal(await orders().countDocuments({}), 1);
  });

  it('never reads orders of the providers, and survives the cleanup of the legacy after every route of the store', async () => {
    const id = await makeOrder('C-1');
    await orders().insertOne({ _id: new ObjectId(), placeId: own(), provider: 'glovo', reference: 'G-1', products: [], payments: [], discountValue: 0, prepaid: false, received: true, insertDate: new Date(), updateDate: new Date() });
    assert.deepEqual((await get('/orders')).body.data.map((item: { id: string }) => item.id), [id]);
    const cleanup = async () => orders().deleteMany({ received: true, insertDate: { $lt: new Date(Date.now() + 86_400_000) } });
    const routes: Array<() => Promise<unknown>> = [
      () => storeCall('GET', '/store-context/integration-orders'),
      () => storeCall('GET', `/store-context/integration-orders/${id}`),
      () => storeStatus(id, { status: 'accepted' }),
      () => storeCall('GET', '/store-context/events?after=0'),
      () => storeCall('PUT', '/store-context/events/position', { seq: 1 }),
    ];
    for (const route of routes) {
      await route();
      await cleanup();
      assert.equal((await get(`/orders/${id}`)).status, 200);
    }
    assert.equal(await orders().countDocuments({ provider: 'glovo' }), 0);
  });
});

describe('the list of a key on a large collection', () => {
  it('reads through the index of the key, never the whole collection', async () => {
    const plan = JSON.stringify(await orders().find(publicOrdersFilter({ apiKeyId: new ObjectId() })).sort({ updateDate: 1, _id: 1 }).limit(21).explain('queryPlanner'));
    assert.match(plan, /"IXSCAN"/);
    assert.match(plan, /floodCloud\.apiKeyId_1/);
    assert.equal(/"winningPlan":\{[^}]*"COLLSCAN"/.test(plan), false);
  });
});

describe('the cancellation', () => {
  it('tells a key that may not read only the outcome, never the customer', async () => {
    const blind = await world.makeKey(0, { name: 'Blind', permissions: ['orders:write'] });
    const made = await post(body({ reference: 'BLIND-1' }), blind);
    const reply = await cancel(made.body.data.id, undefined, blind);
    assert.deepEqual([reply.status, Object.keys(reply.body.data).sort(), reply.body.data.status], [200, ['canceledBy', 'id', 'status', 'updatedAt'], 'canceled']);
  });

  it('cancels a pending and an accepted order, once, with its event and the history, and answers the same order again with no new event', async () => {
    const id = await makeOrder('X-1');
    const reply = await cancel(id, { reason: 'Changed my mind' });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.status, reply.body.data.reason, reply.body.data.canceledBy, reply.headers.get('cache-control')], ['canceled', 'Changed my mind', 'integrator', 'no-store']);
    const events = (await storeCall('GET', '/store-context/events?after=0')).body.data.map((item: Document) => [item.seq, item.type, item.current.status]);
    assert.deepEqual(events, [[1, 'order.created', 'canceled'], [2, 'order.canceled', 'canceled']]);
    const again = await cancel(id, { reason: 'Other' });
    assert.deepEqual([again.status, again.body.data.reason], [200, 'Changed my mind']);
    assert.equal(await eventsCol().countDocuments({}), 2);
    const history = (await orders().findOne({ _id: ObjectId.createFromHexString(id) }))!['floodCloud'].statusHistory.map((item: Document) => item['status']);
    assert.deepEqual(history, ['pending', 'canceled']);
    const accepted = await makeOrder('X-2');
    assert.equal((await storeStatus(accepted, { status: 'accepted' })).status, 204);
    assert.equal((await cancel(accepted)).status, 200);
    assert.equal((await get(`/orders/${accepted}`)).body.data.reason, null);
    assert.equal((await storeStatus(accepted, { status: 'ready' })).status, 409);
  });

  it('refuses to cancel what the store already prepared, rejected or completed, and a body that is not valid', async () => {
    for (const next of ['ready', 'outForDelivery', 'completed'] as const) {
      const id = await makeOrder(`Y-${next}`);
      for (const step of ['accepted', 'ready', 'outForDelivery', 'completed'].slice(0, ['ready', 'outForDelivery', 'completed'].indexOf(next) + 2)) {
        assert.equal((await storeStatus(id, { status: step })).status, 204, step);
      }
      const reply = await cancel(id);
      assert.equal(reply.status, 409, next);
      assert.deepEqual(reply.body.error.details, [{ field: 'status', issue: 'notCancelable' }]);
    }
    const rejected = await makeOrder('Y-rejected');
    assert.equal((await storeStatus(rejected, { status: 'rejected', reason: 'No' })).status, 204);
    assert.equal((await cancel(rejected)).status, 409);
    const id = await makeOrder('Y-body');
    for (const bad of [{ reason: '' }, { reason: 'a\nb' }, { reason: 'x'.repeat(301) }, { extra: 1 }, { reason: 5 }]) {
      assert.equal((await cancel(id, bad)).status, 422, JSON.stringify(bad));
    }
    assert.equal((await cancel(id, { reason: null })).status, 200);
    assert.equal((await cancel('nope')).status, 422);
    assert.equal((await cancel(hex(new ObjectId()))).status, 404);
  });

  it('writes the event only when the conditional write wins: many cancellations against many acceptances, always one winner and a coherent history', async () => {
    for (let round = 0; round < 6; round += 1) {
      const id = await makeOrder(`Z-${String(round)}`);
      const [c1, c2, accept] = await Promise.all([cancel(id), cancel(id), storeStatus(id, { status: 'accepted' })]);
      const final = (await get(`/orders/${id}`)).body.data.status as string;
      const stored = (await orders().findOne({ _id: ObjectId.createFromHexString(id) }))!;
      const history = stored['floodCloud'].statusHistory.map((item: Document) => item['status'] as string);
      const canceledEvents = await eventsCol().countDocuments({ type: 'order.canceled', resourceId: ObjectId.createFromHexString(id) });
      if (final === 'canceled') {
        assert.deepEqual([c1.status, c2.status], [200, 200]);
        assert.equal(canceledEvents, 1, 'one event for the winner');
        assert.equal(history.at(-1), 'canceled');
        assert.ok([204, 409].includes(accept.status));
      } else {
        assert.equal(final, 'accepted');
        assert.deepEqual([accept.status, c1.status, c2.status].slice(0, 1), [204]);
        assert.equal(canceledEvents, 0);
      }
      assert.equal(new Set(history).size, history.length);
    }
    const seqs = (await eventsCol().find({}).sort({ seq: 1 }).toArray()).map((event) => event['seq']);
    assert.deepEqual(seqs, seqs.map((_, index) => index + 1));
  });
});

describe('what the contract tolerates in the data the legacy wrote', () => {
  it('reads and returns orders whose place has no record of its server, and accepts customers with parts missing', async () => {
    const id = await makeOrder('T-1', { deliveryType: 'pickup', shippingCents: 0, totalCents: 1800, customer: { name: 'A', telephone: '1', address: null } });
    assert.equal((await get(`/orders/${id}`)).body.data.customer.address, null);
    await channels().deleteMany({});
    assert.equal((await get(`/orders/${id}`)).body.data.delivered, false);
    assert.equal((await get('/orders')).body.data[0].delivered, false);
    assert.equal((await cancel(id)).body.data.status, 'canceled');
    await serverUp();
    const table = await post(tableBody({ reference: 'T-2', customer: { name: 'Tom' } }));
    assert.equal(table.status, 201, JSON.stringify(table.body));
    assert.deepEqual([table.body.data.customer.name, table.body.data.customer.telephone], ['Tom', null]);
    const nameless = await post(tableBody({ reference: 'T-3', customer: { telephone: '333' } }));
    assert.equal(nameless.status, 201, JSON.stringify(nameless.body));
  });

  it('accepts the ids the legacy also wrote as text, in the categories of a product and in the lists of its modifiers, and a company with no id', async () => {
    await db.products.updateOne({ _id: P1 }, { $set: { categories: [hex(CAT), 'not-an-id', 5], variants: [hex(M1)] } });
    await db.categories.updateOne({ _id: CAT }, { $set: { variants: [hex(M2)] } });
    const reply = await post(body({ reference: 'S-1', products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }, { productId: hex(M2), type: 'add', quantity: 1, grossCents: 50 }] }], shippingCents: 0, totalCents: 950 }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    await db.products.updateOne({ _id: P1 }, { $set: { categories: 'broken' } });
    assert.equal((await post(body({ reference: 'S-2', shippingCents: 0, totalCents: 1700, products: [{ productId: hex(P1), quantity: 2, grossCents: 850 }] }))).status, 201);
    await db.products.updateOne({ _id: M1 }, { $set: { variant: { status: true } } });
    const noType = await post(body({ reference: 'S-3', products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }] }], shippingCents: 0, totalCents: 900 }));
    assert.equal(noType.status, 201, JSON.stringify(noType.body));
    await db.products.updateOne({ _id: P1 }, { $set: { variants: 'broken', variantsExcluded: 'broken', variantsCategories: 'broken' } });
    const broken = await post(body({ reference: 'S-4', products: [{ productId: hex(P1), quantity: 1, grossCents: 850, modifiers: [{ productId: hex(M1), type: 'add', quantity: 1, grossCents: 50 }] }], shippingCents: 0, totalCents: 900 }));
    assert.equal(broken.status, 422);
    await places().updateOne({ _id: own() }, { $set: { 'general.priceLists': [{}, { id: 'list-2' }] } });
    assert.equal((await post(body({ reference: 'S-5', priceListId: 'list-2', products: [{ productId: hex(P1), quantity: 1, grossCents: 850 }], shippingCents: 0, totalCents: 850, deliveryType: 'pickup', customer: { name: 'A', telephone: '1' } }))).status, 201);
    await places().updateOne({ _id: own() }, { $unset: { companyId: '' } });
    assert.equal((await get(`/places/${hex(own())}/ordering`)).body.data.currency, 'EUR');
  });
});
