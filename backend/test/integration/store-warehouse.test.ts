import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { addUser } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { stallIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS } from '../../src/shared/http/idempotency.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The warehouse for the server of a point of sale (step MG8): every behaviour goes through `/v1/store-context/warehouse/…` with a store key, over a real MongoDB, with the same service of the movements the backoffice uses. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let otherStore: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const own = () => g().ownPlaceId;
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const PATH = '/store-context/warehouse';
const operatorHeader = (id: ObjectId): Record<string, string> => ({ 'x-operator-id': hex(id) });
const get = (path: string, key = store.key) => world.asStore(key, 'GET', path);
const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, who: ObjectId | null = clerk, key = store.key) => world.asStore(key, method, path, body, { ...(who === null ? {} : operatorHeader(who)), ...headers });
const post = (path: string, body: unknown, headers: Record<string, string> = {}, who: ObjectId | null = clerk, key = store.key) => send('POST', path, body, { 'idempotency-key': randomUUID(), ...headers }, who, key);
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const events = (action: string, mark: number) => world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);

let company: ObjectId;
let secondPlace: ObjectId;
let cashStorage: ObjectId;
let backStorage: ObjectId;
let foreignStorage: ObjectId;
let goneStorage: ObjectId;
let clerk: ObjectId;
let readOnly: ObjectId;
let supplier: ObjectId;
let productA: ObjectId;
let productB: ObjectId;
let productNaN: ObjectId;
let productOff: ObjectId;
let productTrashed: ObjectId;
let productElsewhere: ObjectId;
let productService: ObjectId;

const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(own())}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const stored = async (id: string): Promise<Document> => (await db().collection('warehouse').findOne({ _id: new ObjectId(id) }))!;
const movementBody = (overrides: Document = {}): Document => ({ type: 'L', date: '2026-06-15T10:00:00.000Z', storageId: hex(cashStorage), ruleId: 'l2', lines: [{ productId: hex(productA), quantity: 4 }], ...overrides });

/** A movement of the backoffice, written by hand as the legacy would (with a price, a supplier and a customer the store must not see). */
const raw = (overrides: Document = {}): Document => ({
  _id: new ObjectId(),
  type: 'L',
  date: new Date('2026-06-10T10:00:00.000Z'),
  rule: { id: 'ls', name: 'Load from suppliers', type: 'L', quantity: '+' },
  companyId: company,
  placeId: own(),
  storageId: cashStorage,
  supplierId: supplier,
  documentNumber: 'DDT-1',
  records: [{ product: { _id: productA, code: 'A-1', name: { it: 'Birra' }, type: 'product', measureLoad: 'cs' }, barcode: '800', listId: 'pl9', code: 'SUP-A', name: 'Birra del fornitore', quantity: 6, price: 9.5, tax: 22, discount1: 5, discount2: 0, discount3: 0, discountedPrice: 9.025, value: 6 }],
  floodCloud: { customerId: new ObjectId() },
  insertDate: new Date('2026-06-10T10:00:00.000Z'),
  ...overrides,
});

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([db().collection('warehouse').deleteMany({}), products.deleteMany({}), db(1).collection('warehouse').deleteMany({})]);
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
  const mine = (entries: Document) => ({ [`__${hex(own())}`]: entries });
  const entry = (value: number, extra: Document = {}) => ({ value, min: 1, max: 100, location: 'A1', ...extra });
  await products.insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', lastAveragePrice: { total: { averagePrice: 8 } }, quantity: mine({ [`__${hex(cashStorage)}`]: entry(50), [`__${hex(backStorage)}`]: entry(3, { min: 0, max: undefined }), [`__${hex(goneStorage)}`]: entry(99) }) },
    { ...shared, _id: productB, code: 'B-1', name: { it: 'Vino' }, quantity: mine({ [`__${hex(cashStorage)}`]: entry(5) }) },
    { ...shared, _id: productNaN, code: 'N-1', name: { it: 'Strano' }, quantity: mine({ [`__${hex(cashStorage)}`]: { value: Number.NaN, min: 'x' } }) },
    { ...shared, _id: productOff, code: 'O-1', name: { it: 'Fuori' }, availability: { pos: true, warehouse: false }, quantity: mine({ [`__${hex(cashStorage)}`]: entry(7) }) },
    { ...shared, _id: productTrashed, code: 'T-1', name: { it: 'Cestino' }, trash: true, quantity: mine({ [`__${hex(cashStorage)}`]: entry(7) }) },
    { ...shared, _id: productElsewhere, code: 'E-1', name: { it: 'Altrove' }, quantity: { [`__${hex(secondPlace)}`]: { [`__${hex(foreignStorage)}`]: entry(7) } } },
    { ...shared, _id: productService, code: 'S-1', name: { it: 'Servizio' }, type: 'service', availability: { pos: true, warehouse: false }, quantity: {} },
  ]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
  await common().collection('places').updateMany({ _id: { $in: [own(), g(1).ownPlaceId] } }, { $set: { trash: false, status: true } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_WAREHOUSE_WRITE_PER_STORE: '40' } });
  company = (await common().collection('places').findOne({ _id: own() }))!['companyId'] as ObjectId;
  cashStorage = new ObjectId();
  backStorage = new ObjectId();
  foreignStorage = new ObjectId();
  goneStorage = new ObjectId();
  await common().collection('places').updateOne({ _id: own() }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: backStorage, name: 'Back', cash: false }] } });
  secondPlace = await world.seedPlace(0, 40, 2);
  await common().collection('places').updateOne({ _id: secondPlace }, { $set: { storages: [{ id: foreignStorage, name: 'Other', cash: true }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        warehouseRules: {
          ...SALES_WAREHOUSE_RULES,
          ls: { id: 'ls', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', name: 'Load from suppliers' },
          l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load indoor' },
          d2: { id: 'd2', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, name: 'Unload indoor' },
          dc: { id: 'dc', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, counterpart: 'customers', name: 'Unload to customers' },
        },
      },
    },
  );
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const mine = { role: 'PA', groupId: g().groupId, companyId: company, placeId: own(), placesId: [own()] };
  clerk = (await addUser(ctx, world.office, { ...mine, permissions: matrix({ warehouse: { r: true, w: true } }) })).id;
  readOnly = (await addUser(ctx, world.office, { ...mine, permissions: matrix({ warehouse: { r: true, w: false } }) })).id;
  supplier = new ObjectId();
  for (const name of ['A', 'B', 'NaN', 'Off', 'Trashed', 'Elsewhere', 'Service'] as const) {
    const id = new ObjectId();
    ({ A: () => (productA = id), B: () => (productB = id), NaN: () => (productNaN = id), Off: () => (productOff = id), Trashed: () => (productTrashed = id), Elsewhere: () => (productElsewhere = id), Service: () => (productService = id) })[name]();
  }
  store = await world.activate(own());
  otherStore = await world.activate(g(1).ownPlaceId, 1);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await resetData();
});

describe('the stock of the store', () => {
  it('lists the products with the stock of the storages of its own point of sale, page after page, in the order of their id', async () => {
    const pages: Array<{ data: Array<{ productId: string }>; page: { limit: number; next: string | null } }> = [];
    let next: string | null = null;
    do {
      const reply = await get(`${PATH}/stock?limit=1${next === null ? '' : `&cursor=${next}`}`);
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      pages.push(reply.body);
      next = reply.body.page.next;
    } while (next !== null);
    const ids = pages.flatMap((page) => page.data.map((item) => item.productId));
    // The product that is off the warehouse, the one in the trash, the one that has stock only at another point of sale and the service are never listed.
    assert.deepEqual(ids, [productA, productB, productNaN].map(hex).sort());
    assert.equal(pages.length, 3);
    assert.equal(pages[0]!.page.limit, 1);
    assert.equal(pages.at(-1)!.page.next, null);
  });

  it('gives the quantity, the minimum and the maximum of each storage of the point of sale, a number that is not a number as null, and never the storages it no longer has or a cost', async () => {
    const reply = await get(`${PATH}/stock`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.page, { limit: 100, next: null });
    const byId = new Map<string, Document>((reply.body.data as Document[]).map((item) => [item['productId'] as string, item]));
    assert.deepEqual(byId.get(hex(productA)), {
      productId: hex(productA),
      storages: [
        { storageId: hex(cashStorage), quantity: 50, min: 1, max: 100 },
        { storageId: hex(backStorage), quantity: 3, min: 0, max: null },
      ],
    });
    assert.deepEqual(byId.get(hex(productNaN)), { productId: hex(productNaN), storages: [{ storageId: hex(cashStorage), quantity: null, min: null, max: null }] });
    const text = JSON.stringify(reply.body);
    for (const leaked of ['lastAveragePrice', 'averagePrice', 'location', hex(goneStorage), hex(secondPlace), hex(foreignStorage), 'price']) {
      assert.equal(text.includes(leaked), false, leaked);
    }
  });

  it('filters by storage (one of the point of sale) and by product', async () => {
    const back = await get(`${PATH}/stock?storageId=${hex(backStorage)}`);
    assert.deepEqual(back.body.data, [{ productId: hex(productA), storages: [{ storageId: hex(backStorage), quantity: 3, min: 0, max: null }] }]);
    const one = await get(`${PATH}/stock?productId=${hex(productB)}`);
    assert.deepEqual(one.body.data.map((item: Document) => item['productId']), [hex(productB)]);
    assert.deepEqual((await get(`${PATH}/stock?productId=${hex(productElsewhere)}`)).body.data, []);
    assert.deepEqual((await get(`${PATH}/stock?productId=${hex(productOff)}`)).body.data, []);
  });

  it('refuses a storage that is not one of its point of sale, whatever the reason: of another point of sale, one it no longer has, or one that does not exist', async () => {
    for (const storage of [foreignStorage, goneStorage, new ObjectId()]) {
      assert.deepEqual(failure(await get(`${PATH}/stock?storageId=${hex(storage)}`)), invalid(['storageId', 'incorrect']));
    }
  });

  it('refuses what the query does not allow', async () => {
    assert.deepEqual(failure(await get(`${PATH}/stock?placeId=${hex(secondPlace)}`)), invalid(['placeId', 'unknown']));
    assert.deepEqual(failure(await get(`${PATH}/stock?limit=0`)), invalid(['limit', 'minimum']));
    assert.deepEqual(failure(await get(`${PATH}/stock?limit=201`)), invalid(['limit', 'maximum']));
    assert.deepEqual(failure(await get(`${PATH}/stock?cursor=%24%24`)), invalid(['cursor', 'format']));
    for (const cursor of [Buffer.from('not json').toString('base64url'), Buffer.from('[]').toString('base64url'), Buffer.from('7').toString('base64url'), Buffer.from(JSON.stringify({ ver: 2, i: hex(productA) })).toString('base64url'), Buffer.from(JSON.stringify({ ver: 1, i: 'X' })).toString('base64url'), Buffer.from(JSON.stringify({ ver: 1, i: hex(productA), z: 1 })).toString('base64url')]) {
      assert.deepEqual(failure(await get(`${PATH}/stock?cursor=${cursor}`)), invalid(['cursor', 'format']), cursor);
    }
  });

  it('does not show the stock of another group to the key of this one, and every key reads only its own point of sale', async () => {
    await db(1).collection('products').deleteMany({});
    await db(1).collection('products').insertOne({ _id: new ObjectId(), type: 'product', availability: { warehouse: true }, code: 'X', name: { it: 'Altro gruppo' }, quantity: { [`__${hex(g(1).ownPlaceId)}`]: { [`__${hex(new ObjectId())}`]: { value: 1 } } } });
    assert.equal((await get(`${PATH}/stock`)).body.data.some((item: Document) => item['productId'] === undefined), false);
    const mineIds = (await get(`${PATH}/stock`)).body.data.map((item: Document) => item['productId']);
    assert.equal(mineIds.length, 3);
    // The other key sees its own group, which has no storage entry that belongs to its point of sale.
    assert.deepEqual((await get(`${PATH}/stock`, otherStore.key)).body.data, []);
  });
});

describe('the movements of the store', () => {
  it('lists the movements of its own point of sale only, newest first, without their lines, with the supplier as an id and without the customer', async () => {
    const mine = raw();
    const newer = raw({ _id: new ObjectId(), date: new Date('2026-06-12T10:00:00.000Z'), supplierId: undefined, documentNumber: 'DDT-2' });
    const elsewhere = raw({ _id: new ObjectId(), placeId: secondPlace, storageId: foreignStorage });
    await db().collection('warehouse').insertMany([mine, newer, elsewhere]);
    const reply = await get(`${PATH}/movements`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.map((row: Document) => row['id']), [hex(newer['_id'] as ObjectId), hex(mine['_id'] as ObjectId)]);
    const row = reply.body.data[1] as Document;
    assert.deepEqual([row['supplierId'], row['placeId'], row['storageId'], row['lineCount'], 'customerId' in row, 'lines' in row], [hex(supplier), hex(own()), hex(cashStorage), 1, false, false]);
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
  });

  it('pages, filters by period, type, storage, product and origin, and refuses a period that runs backwards', async () => {
    const rows = [1, 2, 3].map((day) => raw({ _id: new ObjectId(), date: new Date(`2026-06-0${String(day)}T10:00:00.000Z`) }));
    const unload = raw({ _id: new ObjectId(), type: 'D', date: new Date('2026-06-04T10:00:00.000Z'), storageId: backStorage, rule: { id: 'd2', type: 'D', quantity: '-' }, origin: { kind: 'manual', id: new ObjectId() }, records: [{ product: { _id: productB }, quantity: 1, value: -1 }] });
    await db().collection('warehouse').insertMany([...rows, unload]);
    const first = await get(`${PATH}/movements?limit=2`);
    assert.equal(first.body.data.length, 2);
    assert.notEqual(first.body.page.next, null);
    const second = await get(`${PATH}/movements?limit=2&cursor=${first.body.page.next as string}`);
    assert.equal(second.body.data.length, 2);
    assert.equal(second.body.page.next, null);
    const ids = (path: string) => get(path).then((reply) => reply.body.data.map((row: Document) => row['id']));
    assert.deepEqual(await ids(`${PATH}/movements?type=D`), [hex(unload['_id'] as ObjectId)]);
    assert.deepEqual(await ids(`${PATH}/movements?storageId=${hex(backStorage)}`), [hex(unload['_id'] as ObjectId)]);
    assert.deepEqual(await ids(`${PATH}/movements?productId=${hex(productB)}`), [hex(unload['_id'] as ObjectId)]);
    assert.deepEqual(await ids(`${PATH}/movements?origin=manual`), [hex(unload['_id'] as ObjectId)]);
    assert.equal((await ids(`${PATH}/movements?dateFrom=2026-06-02T00:00:00.000Z&dateTo=2026-06-04T00:00:00.000Z`)).length, 2);
    assert.deepEqual(failure(await get(`${PATH}/movements?dateFrom=2026-06-04T00:00:00.000Z&dateTo=2026-06-02T00:00:00.000Z`)), invalid(['dateTo', 'incorrect']));
    assert.deepEqual(failure(await get(`${PATH}/movements?placeId=${hex(secondPlace)}`)), invalid(['placeId', 'unknown']));
    assert.deepEqual(failure(await get(`${PATH}/movements?supplierId=${hex(supplier)}`)), invalid(['supplierId', 'unknown']));
    assert.deepEqual(failure(await get(`${PATH}/movements?cursor=zzz%20`)), invalid(['cursor', 'format']));
  });

  it('gives one movement with its lines (the quantities, never a price, a discount, a tax or the code and the name the supplier gave) and the other movements of its operation', async () => {
    const mine = raw();
    await db().collection('warehouse').insertOne(mine);
    const reply = await get(`${PATH}/movements/${hex(mine['_id'] as ObjectId)}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const detail = reply.body.data as Document;
    assert.deepEqual(detail['lines'], [{ product: { id: hex(productA), code: 'A-1', name: { it: 'Birra' }, type: 'product', measureLoad: 'cs' }, barcode: '800', quantity: 6, value: 6 }]);
    assert.equal(detail['supplierId'], hex(supplier));
    const text = JSON.stringify(reply.body);
    for (const leaked of ['9.5', 'discount', 'discountedPrice', 'pl9', 'SUP-A', 'del fornitore', 'customerId', '"tax"', '"price"', 'amount', 'Amount']) {
      assert.equal(text.includes(leaked), false, leaked);
    }
  });

  it('shows the siblings of an operation without a customer, and an operation of another point of sale not at all', async () => {
    const created = await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(productA), quantity: 2 }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const [one] = created.body.data.movements as Document[];
    const detail = await get(`${PATH}/movements/${one!['id'] as string}`);
    assert.equal((detail.body.data.siblings as Document[]).length, 1);
    assert.equal('customerId' in (detail.body.data.siblings as Document[])[0]!, false);
  });

  it('answers 404 for a movement of another point of sale, of another group, or that does not exist, and 422 for a path that is not an id', async () => {
    const elsewhere = raw({ _id: new ObjectId(), placeId: secondPlace, storageId: foreignStorage });
    const foreign = raw({ _id: new ObjectId() });
    await db().collection('warehouse').insertOne(elsewhere);
    await db(1).collection('warehouse').insertOne(foreign);
    for (const id of [hex(elsewhere['_id'] as ObjectId), hex(foreign['_id'] as ObjectId), hex(new ObjectId())]) {
      assert.deepEqual(failure(await get(`${PATH}/movements/${id}`)).slice(0, 2), [404, 'NOT_FOUND'], id);
    }
    assert.deepEqual(failure(await get(`${PATH}/movements/not-an-id`)), invalid(['movementId', 'format']));
    // The other key sees neither: its group has the movement but another point of sale.
    assert.equal((await get(`${PATH}/movements/${hex(foreign['_id'] as ObjectId)}`, otherStore.key)).status, 404);
  });
});

describe('the manual movements of the store', () => {
  it('loads a storage with the operator as the author and the key, answers 201 with its link, moves the stock and records the store as the actor and the operator apart', async () => {
    const mark = world.office.activity.entries.length;
    const reply = await post(`${PATH}/movements`, movementBody({ note: 'Consegna' }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    assert.equal(reply.headers.get('location')?.endsWith(`${PATH}/movements/${id}`), true);
    assert.deepEqual([reply.body.data.type, reply.body.data.placeId, reply.body.data.storageId, reply.body.data.supplierId, reply.body.data.origin.kind, reply.body.data.lines.map((line: Document) => [line['quantity'], line['value']])], ['L', hex(own()), hex(cashStorage), null, 'manual', [[4, 4]]]);
    assert.equal(await stockOf(productA), 54);
    const saved = await stored(id);
    assert.deepEqual([hex(saved['userId'] as ObjectId), hex(saved['storeKeyId'] as ObjectId)], [hex(clerk), store.keyId]);
    assert.deepEqual([reply.body.data.author.userId, reply.body.data.author.storeKeyId], [hex(clerk), store.keyId]);
    const [event] = events('warehouseMovement.created', mark);
    assert.deepEqual([event!.actor.kind, event!.actor.id?.toHexString(), event!.metadata?.['operatorId'], event!.metadata?.['movementType'], event!.metadata?.['placeId']], ['store', store.keyId, hex(clerk), 'L', hex(own())]);
    const text = JSON.stringify(reply.body);
    assert.equal(text.includes('customerId'), false);
  });

  it('never tells a store the name of the author: the detail and the answers of a write carry ids only, while the backoffice shows the name of a user of the group', async () => {
    await common().collection('users').updateOne({ _id: clerk }, { $set: { name: 'Clara', surname: 'Neri' } });
    const written = await post(`${PATH}/movements`, movementBody());
    assert.equal(written.status, 201);
    const detail = await get(`${PATH}/movements/${written.body.data.id as string}`);
    assert.equal(detail.status, 200);
    for (const reply of [written, detail]) {
      assert.deepEqual(Object.keys(reply.body.data.author).sort(), ['storeKeyId', 'userId']);
      assert.equal(JSON.stringify(reply.body).includes('Clara'), false);
    }
    const office = await world.as.call(g().sa, 'GET', `/groups/${hex(g().groupId)}/warehouse/movements/${written.body.data.id as string}`);
    assert.equal(office.body.data.author.name, 'Clara Neri');
  });

  it('does not touch the costs or the suppliers of the products, and writes no price', async () => {
    const before = await db().collection('products').findOne({ _id: productA }, { projection: { lastAveragePrice: 1, suppliers: 1 } });
    const reply = await post(`${PATH}/movements`, movementBody());
    assert.equal(reply.status, 201);
    assert.deepEqual(await db().collection('products').findOne({ _id: productA }, { projection: { lastAveragePrice: 1, suppliers: 1 } }), before);
    assert.deepEqual(reply.body.data.lines.map((line: Document) => Object.keys(line).sort()), [['barcode', 'product', 'quantity', 'value']]);
    assert.equal((await stored(reply.body.data.id as string))['supplierId'] ?? null, null);
  });

  it('unloads with a rule of the group, with the date of the server when it names none and a barcode of the product', async () => {
    await db().collection('products').updateOne({ _id: productA }, { $set: { barcode: [{ value: '800', qtLoad: 1 }] } });
    const reply = await post(`${PATH}/movements`, { type: 'D', storageId: hex(cashStorage), ruleId: 'd2', lines: [{ productId: hex(productA), quantity: 10, barcode: '800' }] });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(await stockOf(productA), 40);
    assert.equal(Number.isNaN(new Date(reply.body.data.date as string).getTime()), false);
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(productA), quantity: 1, barcode: '999' }] }))), invalid(['lines.0.barcode', 'incorrect']));
  });

  it('replays a retry with the same key and the same body, and refuses the key with another body', async () => {
    const key = randomUUID();
    const first = await post(`${PATH}/movements`, movementBody(), { 'idempotency-key': key });
    const again = await post(`${PATH}/movements`, movementBody(), { 'idempotency-key': key });
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await stockOf(productA), 54, 'the retry did not load twice');
    assert.equal(await db().collection('warehouse').countDocuments(), 1);
    const other = await post(`${PATH}/movements`, movementBody({ note: 'altro' }), { 'idempotency-key': key });
    assert.deepEqual(failure(other).slice(0, 2), [409, 'CONFLICT']);
    assert.deepEqual(failure(await send('POST', `${PATH}/movements`, movementBody(), {}, clerk)), invalid(['Idempotency-Key', 'required']));
    // Another key does not share the record of the keys.
    assert.equal((await post(`${PATH}/movements`, movementBody(), { 'idempotency-key': key }, clerk, otherStore.key)).status, 403);
  });

  it('refuses a rule that asks for a supplier or does not exist, a storage that is not its own and what the body must not have', async () => {
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ ruleId: 'ls' }))), invalid(['supplierId', 'required']));
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ ruleId: 'nope' }))), invalid(['ruleId', 'incorrect']));
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ ruleId: 'd2' }))), invalid(['ruleId', 'incorrect']));
    for (const storage of [foreignStorage, goneStorage, new ObjectId()]) {
      assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ storageId: hex(storage) }))), invalid(['storageId', 'incorrect']));
    }
    for (const field of ['placeId', 'companyId', 'supplierId', 'customerId', 'documentNumber', 'documentType', 'documentDate']) {
      assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ [field]: hex(new ObjectId()) }))), invalid([field, 'unknown']), field);
    }
    for (const field of ['price', 'tax', 'discount1', 'supplierCode', 'supplierListId']) {
      assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(productA), quantity: 1, [field]: 1 }] }))), invalid([`lines.0.${field}`, 'unknown']), field);
    }
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(productService), quantity: 1 }] }))), invalid(['lines.0.productId', 'notAllowed']));
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(new ObjectId()), quantity: 1 }] }))), invalid(['lines.0.productId', 'incorrect']));
    assert.equal((await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(productA), quantity: 1 }, { productId: hex(productA), quantity: 2 }] }))).status, 422);
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [] }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ type: 'LC' }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ date: '1999-01-01T00:00:00.000Z' }))), invalid(['date', 'incorrect']));
    assert.equal(await db().collection('warehouse').countDocuments(), 0, 'nothing was written');
  });

  it('answers 409 resetInProgress to a manual write on a storage that is being reset, writes nothing and works again when the reset is over', async () => {
    const resets = db().collection('warehouse_storage_resets');
    await resets.insertOne({ _id: new ObjectId(), placeId: own(), storageId: cashStorage, active: true, state: 'running' });
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody())), [409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]]);
    assert.equal(await db().collection('warehouse').countDocuments(), 0, 'nothing was written');
    // Another storage of the point of sale is free.
    assert.equal((await post(`${PATH}/movements`, movementBody({ storageId: hex(backStorage) }))).status, 201);
    await resets.deleteMany({});
    assert.equal((await post(`${PATH}/movements`, movementBody())).status, 201);
  });

  it('answers 415 to a body that is not JSON and 413 to a body that is too large', async () => {
    const odd = await world.office.call('POST', `${PATH}/movements`, store.key, 'plain text', { ...operatorHeader(clerk), 'idempotency-key': randomUUID(), 'content-type': 'text/plain' });
    assert.equal(odd.status, 415);
    const lines = Array.from({ length: 3000 }, () => ({ productId: hex(productA), quantity: 1, barcode: 'x'.repeat(60) }));
    assert.equal((await post(`${PATH}/movements`, movementBody({ lines }))).status, 413);
  });
});

describe('the corrections and the transfers of the store', () => {
  it('corrects a storage to the quantities counted, in one operation, and answers 200 with no movement when nothing differs', async () => {
    const mark = world.office.activity.entries.length;
    const reply = await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(productA), countedQuantity: 45 }, { productId: hex(productB), countedQuantity: 5 }] });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.operation.kind, reply.body.data.unchanged, reply.body.data.movements.map((movement: Document) => movement['type'])], ['adjustment', false, ['DC']]);
    assert.equal(await stockOf(productA), 45);
    assert.equal(reply.headers.get('location')?.endsWith(`${PATH}/movements/${reply.body.data.movements[0].id as string}`), true);
    const saved = await stored(reply.body.data.movements[0].id as string);
    assert.deepEqual([hex(saved['userId'] as ObjectId), hex(saved['storeKeyId'] as ObjectId)], [hex(clerk), store.keyId]);
    const [event] = events('warehouseMovement.created', mark);
    assert.deepEqual([event!.actor.kind, event!.metadata?.['operatorId'], event!.metadata?.['operationKind']], ['store', hex(clerk), 'adjustment']);
    const dated = await post(`${PATH}/adjustments`, { date: '2026-06-15T10:00:00.000Z', note: 'Conta', storageId: hex(cashStorage), lines: [{ productId: hex(productA), countedQuantity: 40 }] });
    assert.equal(dated.status, 201, JSON.stringify(dated.body));
    assert.equal(await stockOf(productA), 40);
    const nothing = await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(productA), countedQuantity: 40 }] });
    assert.deepEqual([nothing.status, nothing.body.data.movements, nothing.body.data.unchanged, nothing.headers.get('location')], [200, [], true, null]);
    assert.deepEqual(failure(await post(`${PATH}/adjustments`, { storageId: hex(foreignStorage), lines: [{ productId: hex(productA), countedQuantity: 1 }] })), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), placeId: hex(own()), lines: [{ productId: hex(productA), countedQuantity: 1 }] })), invalid(['placeId', 'unknown']));
  });

  it('transfers between two storages of its own point of sale in one transaction, and refuses the same storage twice and a storage of another point of sale', async () => {
    const reply = await post(`${PATH}/transfers`, { date: '2026-06-15T10:00:00.000Z', note: 'Rifornimento', from: { storageId: hex(cashStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(productA), quantity: 10 }] });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.movements.map((movement: Document) => [movement['type'], movement['storageId'], movement['placeId']]), [['DT', hex(cashStorage), hex(own())], ['LT', hex(backStorage), hex(own())]]);
    assert.deepEqual([await stockOf(productA), await stockOf(productA, backStorage)], [40, 13]);
    assert.equal(JSON.stringify(reply.body).includes('"price"'), false);
    assert.deepEqual(failure(await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage) }, to: { storageId: hex(cashStorage) }, lines: [{ productId: hex(productA), quantity: 1 }] })), invalid(['to.storageId', 'incorrect']));
    assert.deepEqual(failure(await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage) }, to: { storageId: hex(foreignStorage) }, lines: [{ productId: hex(productA), quantity: 1 }] })), invalid(['to.storageId', 'incorrect']));
    assert.deepEqual(failure(await post(`${PATH}/transfers`, { from: { storageId: hex(foreignStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(productA), quantity: 1 }] })), invalid(['from.storageId', 'incorrect']));
    assert.deepEqual(failure(await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage), placeId: hex(own()) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(productA), quantity: 1 }] })), invalid(['from.placeId', 'unknown']));
    assert.deepEqual([await stockOf(productA), await stockOf(productA, backStorage)], [40, 13], 'the refused ones moved nothing');
  });

  it('has no cancellation, inventory, reset, supplier or cost route: they are not found', async () => {
    const mine = raw();
    await db().collection('warehouse').insertOne(mine);
    for (const [method, path] of [['POST', `${PATH}/movements/${hex(mine['_id'] as ObjectId)}/cancellation`], ['POST', `${PATH}/productions`], ['POST', `${PATH}/inventories`], ['POST', `${PATH}/resets`], ['GET', `${PATH}/reorder-proposals`], ['GET', `${PATH}/costs`]] as const) {
      assert.equal((await send(method, path, method === 'POST' ? {} : undefined, { 'idempotency-key': randomUUID() })).status, 404, path);
    }
  });
});

describe('the refusals of the key, of the module and of the operator', () => {
  it('answers 403 FEATURE_DISABLED to every route of a group without the module, before the operator and the body', async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    for (const reply of [await get(`${PATH}/stock`), await get(`${PATH}/movements`), await get(`${PATH}/movements/${hex(new ObjectId())}`), await post(`${PATH}/movements`, 'not even json', {}, null), await post(`${PATH}/adjustments`, movementBody(), {}, null), await post(`${PATH}/transfers`, {}, {}, readOnly)]) {
      assert.deepEqual(failure(reply).slice(0, 2), [403, 'FEATURE_DISABLED']);
    }
  });

  it('answers 403 OPERATOR_NOT_ALLOWED to a write without X-Operator-Id, with a malformed or unknown one, one that is not allowed to write the warehouse, and one of another point of sale, and never reads the body', async () => {
    const stranger = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: secondPlace, placesId: [secondPlace], permissions: legacyPermissions({ status: false, modules: { warehouse: { r: true, w: true } } }) })).id;
    const inactive = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: own(), placesId: [own()], status: false, permissions: legacyPermissions({ status: false, modules: { warehouse: { r: true, w: true } } }) })).id;
    const attempts: Array<[string, ObjectId | null, Record<string, string>]> = [
      ['missing', null, {}],
      ['malformed', null, { 'x-operator-id': 'not-an-id' }],
      ['unknown', new ObjectId(), {}],
      ['read only', readOnly, {}],
      ['other point of sale', stranger, {}],
      ['inactive', inactive, {}],
    ];
    for (const [label, who, headers] of attempts) {
      for (const path of ['movements', 'adjustments', 'transfers']) {
        const reply = await post(`${PATH}/${path}`, '{ not json', headers, who);
        assert.deepEqual(failure(reply).slice(0, 2), [403, 'OPERATOR_NOT_ALLOWED'], `${label} ${path}`);
      }
    }
    assert.equal(await db().collection('warehouse').countDocuments(), 0);
    // The reads declare no operator.
    assert.equal((await get(`${PATH}/stock`)).status, 200);
  });

  it('refuses an operator of the store that may read the warehouse but not write it, and accepts one with the write flag', async () => {
    assert.equal((await post(`${PATH}/movements`, movementBody(), {}, readOnly)).status, 403);
    assert.equal((await post(`${PATH}/movements`, movementBody(), {}, clerk)).status, 201);
  });

  it('refuses a user of the backoffice on every route of the store, and a store key on every warehouse route of the backoffice', async () => {
    const base = `/groups/${hex(g().groupId)}/warehouse`;
    for (const [method, path] of [['GET', `${PATH}/stock`], ['GET', `${PATH}/movements`], ['GET', `${PATH}/movements/${hex(new ObjectId())}`], ['POST', `${PATH}/movements`], ['POST', `${PATH}/adjustments`], ['POST', `${PATH}/transfers`]] as const) {
      const reply = await world.as.call(g().sa, method, path, method === 'POST' ? movementBody() : undefined, { 'idempotency-key': randomUUID(), ...operatorHeader(clerk) });
      assert.deepEqual(failure(reply).slice(0, 2), [403, 'FORBIDDEN'], `${method} ${path}`);
    }
    const backoffice: Array<[string, string, unknown]> = [
      ['GET', `${base}/movements`, undefined],
      ['GET', `${base}/movements/${hex(new ObjectId())}`, undefined],
      ['POST', `${base}/movements`, movementBody({ placeId: hex(own()) })],
      ['POST', `${base}/adjustments`, {}],
      ['POST', `${base}/transfers`, {}],
      ['GET', `${base}/stock`, undefined],
      ['GET', `${base}/reorder-proposals?placeId=${hex(own())}&storageId=${hex(cashStorage)}`, undefined],
      ['POST', `${base}/reorder-proposals/orders`, {}],
      ['POST', `${base}/load-previews`, {}],
    ];
    for (const [method, path, body] of backoffice) {
      const reply = await world.asStore(store.key, method, path, body, { 'idempotency-key': randomUUID(), ...operatorHeader(clerk) });
      assert.deepEqual(failure(reply).slice(0, 2), [403, 'FORBIDDEN'], `${method} ${path}`);
    }
  });

  it('answers 401 without a key, with an unknown one and with a key of a user token', async () => {
    assert.equal((await world.asStore(undefined, 'GET', `${PATH}/stock`)).status, 401);
    assert.equal((await world.asStore('fc_sk_unknown', 'GET', `${PATH}/stock`)).status, 401);
    assert.equal((await world.asStore(`fc_sk_${'a'.repeat(43)}`, 'GET', `${PATH}/stock`)).status, 401);
  });

  it('gives each key the warehouse of its own point of sale and group, and a key of another group never writes in this one', async () => {
    // The key of the other group has the movement of its own point of sale but not the storages and the products of this one.
    const reply = await post(`${PATH}/movements`, movementBody(), {}, clerk, otherStore.key);
    assert.deepEqual(failure(reply).slice(0, 2), [403, 'OPERATOR_NOT_ALLOWED'], 'the operator of this group is not a user of the other point of sale');
    assert.equal(await db().collection('warehouse').countDocuments(), 0);
    assert.equal((await get(`${PATH}/movements`, otherStore.key)).body.data.length, 0);
  });

  it('answers 403 STORE_DISABLED while the point of sale is blocked and works again when it is back, and 401 once the key is revoked', async () => {
    await common().collection('places').updateOne({ _id: own() }, { $set: { status: false } });
    for (const reply of [await get(`${PATH}/stock`), await get(`${PATH}/movements`), await post(`${PATH}/movements`, movementBody())]) {
      assert.deepEqual(failure(reply).slice(0, 2), [403, 'STORE_DISABLED']);
    }
    await common().collection('places').updateOne({ _id: own() }, { $set: { status: true } });
    assert.equal((await get(`${PATH}/stock`)).status, 200);
    const revoked = await world.as.call(world.office.cluster.psa, 'DELETE', world.keyPath(0, own()));
    assert.equal(revoked.status, 204, JSON.stringify(revoked.body));
    for (const reply of [await get(`${PATH}/stock`), await post(`${PATH}/movements`, movementBody())]) {
      assert.deepEqual(failure(reply).slice(0, 2), [401, 'UNAUTHENTICATED']);
    }
    store = await world.activate(own());
  });

  it('has a budget of writes of its own per key, checked before the operator and the body, and the reads are not counted in it', async () => {
    for (let n = 0; n < 40; n += 1) {
      assert.deepEqual(failure(await post(`${PATH}/movements`, {}, {}, null)).slice(0, 2), [403, 'OPERATOR_NOT_ALLOWED'], `write ${String(n)}`);
    }
    const limited = await post(`${PATH}/movements`, movementBody());
    assert.deepEqual(failure(limited).slice(0, 2), [429, 'RATE_LIMITED']);
    assert.notEqual(limited.headers.get('retry-after'), null);
    assert.equal((await get(`${PATH}/stock`)).status, 200, 'a read has no part in the budget of the writes');
    assert.equal((await post(`${PATH}/movements`, movementBody(), {}, clerk, otherStore.key)).status, 403, 'another key has a budget of its own: it is refused for its operator, not limited');
  });
});

describe('the pinned keys of the writes of the store', () => {
  const cases: Array<[string, () => Promise<Document>, (before: number) => number]> = [
    ['movements', async () => movementBody(), (before) => before + 4],
    ['adjustments', async () => ({ storageId: hex(cashStorage), lines: [{ productId: hex(productA), countedQuantity: (await stockOf(productA)) - 1 }] }), (before) => before - 1],
    ['transfers', async () => ({ from: { storageId: hex(cashStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(productA), quantity: 2 }] }), (before) => before - 2],
  ];

  for (const [name, payload, after] of cases) {
    it(`never writes the ${name} again when a key that did not finish is repeated after five minutes, and still replays a finished one`, async () => {
      const path = name === 'movements' ? `${PATH}/movements` : `${PATH}/${name}`;
      const body = await payload();
      const before = await stockOf(productA);
      const key = randomUUID();
      const first = await send('POST', path, body, { 'idempotency-key': key });
      assert.equal(first.status, 201, JSON.stringify(first.body));
      assert.equal(await stockOf(productA), after(before));
      const written = await db().collection('warehouse').countDocuments();
      const replay = await send('POST', path, body, { 'idempotency-key': key });
      assert.deepEqual([replay.status, replay.body], [201, first.body]);
      assert.equal(await db().collection('warehouse').countDocuments(), written);
      // The answer was lost: the record is in progress. Past the five minutes of an ordinary key the write must still not run again.
      assert.equal(await stallIdempotencyRecord(ctx.databases, key), true, 'the key is pinned');
      world.office.clock.advance(IDEMPOTENCY_IN_PROGRESS_MS + 1000);
      assert.deepEqual(failure(await send('POST', path, body, { 'idempotency-key': key })), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'pending' }]]);
      world.office.clock.advance(-(IDEMPOTENCY_IN_PROGRESS_MS + 1000)); // The sessions of the test must not expire.
      assert.equal(await db().collection('warehouse').countDocuments(), written, 'no second movement');
      assert.equal(await stockOf(productA), after(before), 'the stock moved once');
    });
  }
});

describe('the tracked products (D-42, step LT2)', () => {
  const lotA = new ObjectId();
  const lotB = new ObjectId();
  let lotted: ObjectId;
  let serial: ObjectId;
  const lotOf = (id: ObjectId, code: string, expiry: string, day: number): Document => ({ _id: id, code, expiry: new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });
  const levelOf = async (productId: ObjectId, storage = cashStorage): Promise<Document> => (((await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document)[`__${hex(own())}`] as Document)[`__${hex(storage)}`] as Document;

  beforeEach(async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.stockTracking': true } });
    lotted = new ObjectId();
    serial = new ObjectId();
    const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
    const leaf = (value: number, lots: Document = {}) => ({ [`__${hex(own())}`]: { [`__${hex(cashStorage)}`]: { value, min: 1, ...(Object.keys(lots).length === 0 ? {} : { lots }) } } });
    await db().collection('products').insertMany([
      { ...shared, _id: lotted, code: 'L-1', name: { it: 'Latte' }, tracking: 'lotExpiry', lots: [lotOf(lotA, 'A', '2026-12-01', 1), lotOf(lotB, 'B', '2027-03-01', 2)], quantity: leaf(10, { [`__${hex(lotA)}`]: 3, [`__${hex(lotB)}`]: 5 }) },
      { ...shared, _id: serial, code: 'S-1', name: { it: 'Telefono' }, tracking: 'serial', quantity: leaf(2) },
    ]);
  });
  after(async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.stockTracking': false } });
  });

  it('refuses the load of a product tracked by lot, and every movement of one tracked by serial number, and never takes the fields of the lots', async () => {
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(lotted), quantity: 1 }] }))), invalid(['lines.0.lots', 'lotRequired']));
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(serial), quantity: 1 }] }))), invalid(['lines.0.serials', 'serialsRequired']));
    assert.deepEqual(failure(await post(`${PATH}/movements`, movementBody({ type: 'D', ruleId: 'd2', lines: [{ productId: hex(serial), quantity: 1 }] }))), invalid(['lines.0.serials', 'serialsRequired']));
    const transfer = await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(serial), quantity: 1 }] });
    assert.deepEqual(failure(transfer), invalid(['lines.0.serials', 'serialsRequired']));
    for (const extra of [{ lots: [{ lotId: hex(lotA), quantity: 1 }] }, { newLot: { code: 'N' } }, { serials: ['S1'] }]) {
      assert.equal((await post(`${PATH}/movements`, movementBody({ lines: [{ productId: hex(lotted), quantity: 1, ...extra }] }))).status, 422);
    }
    assert.equal((await levelOf(lotted))['value'], 10);
  });

  it('refuses to correct a product tracked by serial number with a total, and the reads of the lots and numbers are not open to the store key', async () => {
    assert.deepEqual(failure(await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(serial), countedQuantity: 5 }] })), invalid(['lines.0.serials', 'serialsRequired']));
    assert.equal((await levelOf(serial))['value'], 2);
    assert.equal((await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(serial), countedQuantity: 5, serials: ['S1'] }] })).status, 422);
    const base = `/groups/${hex(g().groupId)}/products`;
    assert.equal((await get(`${base}/${hex(serial)}/serials`)).status, 403);
    assert.equal((await get(`${base}/${hex(lotted)}/lots`)).status, 403);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.stockTracking': false } });
    assert.equal((await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(serial), countedQuantity: 5 }] })).status, 201);
  });

  it('unloads the lots by soonest expiry, corrects the total and moves the lots of a transfer to the other storage', async () => {
    const unload = await post(`${PATH}/movements`, movementBody({ type: 'D', ruleId: 'd2', lines: [{ productId: hex(lotted), quantity: 4 }] }));
    assert.equal(unload.status, 201, JSON.stringify(unload.body));
    assert.deepEqual([(await levelOf(lotted))['value'], ((await levelOf(lotted))['lots'] as Document)[`__${hex(lotA)}`], ((await levelOf(lotted))['lots'] as Document)[`__${hex(lotB)}`]], [6, 0, 4]);
    // The store sees the lines as before: no lot, no serial numbers.
    assert.deepEqual(Object.keys(unload.body.data.lines[0]).sort(), ['barcode', 'product', 'quantity', 'value']);
    const moved = await post(`${PATH}/transfers`, { from: { storageId: hex(cashStorage) }, to: { storageId: hex(backStorage) }, lines: [{ productId: hex(lotted), quantity: 3 }] });
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual(((await levelOf(lotted, backStorage))['lots'] as Document)[`__${hex(lotB)}`], 3);
    const counted = await post(`${PATH}/adjustments`, { storageId: hex(cashStorage), lines: [{ productId: hex(lotted), countedQuantity: 5 }] });
    assert.equal(counted.status, 201, JSON.stringify(counted.body));
    assert.equal((await levelOf(lotted))['value'], 5);
  });
});
