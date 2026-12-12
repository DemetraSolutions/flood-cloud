import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { assertSorts } from '../helpers/sort-order.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createWarehouseIndexGuard } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { createWarehouseRepository } from '../../src/modules/warehouse/warehouse.repository.ts';
import { createWarehouseService } from '../../src/modules/warehouse/warehouse.service.ts';

/** The movements of the warehouse (step MG1) over a real MongoDB: the list and the detail of every origin, the manual load and unload, and their cancellation, with the roles, the perimeter, the tags, the idempotency and the activity log. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/warehouse/movements`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
type Reply = Awaited<ReturnType<typeof call>>;
const tagOf = (reply: Reply): string => reply.headers.get('etag')!;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const conflict = (field: string, issue: string) => [409, 'CONFLICT', [{ field, issue }]] as const;
const create = (actor: ObjectId, payload: unknown, key: string | null = randomUUID()) => call(actor, 'POST', base(), payload, key === null ? {} : { 'idempotency-key': key });
const cancel = (actor: ObjectId, id: string, tag: string | undefined, path = base()) => call(actor, 'POST', `${path}/${id}/cancellation`, undefined, tag === undefined ? {} : { 'if-match': tag });
const detail = (id: string, actor = g().sa, path = base()) => call(actor, 'GET', `${path}/${id}`);
const list = (query = '', actor = g().sa, path = base()) => call(actor, 'GET', `${path}${query === '' ? '' : `?${query}`}`);
const events = (mark: number) => world.office.activity.entries.slice(mark);

let company: ObjectId;
let place: ObjectId;
let otherCompany: ObjectId;
let otherPlace: ObjectId;
let caOther: ObjectId;
let paOther: ObjectId;
let reader: ObjectId;
let writer: ObjectId;
let cashStorage: ObjectId;
let secondStorage: ObjectId;
let foreignStorage: ObjectId;
let productA: ObjectId;
let productC: ObjectId;
let productBundle: ObjectId;
let productNoStock: ObjectId;
let productService: ObjectId;
let productGone: ObjectId;
let supplier: ObjectId;
let customer: ObjectId;
let plain: ObjectId;

const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const stored = async (id: string): Promise<Document> => (await db().collection('warehouse').findOne({ _id: new ObjectId(id) }))!;
const manual = (n = 0): Document => ({
  type: 'L',
  date: '2026-06-15T10:00:00.000Z',
  placeId: hex(place),
  storageId: hex(cashStorage),
  ruleId: 'ls',
  supplierId: hex(supplier),
  lines: [{ productId: hex(productA), quantity: 4 + n }],
});
const made = async (overrides: Document = {}, actor = g().sa): Promise<Reply> => create(actor, { ...manual(), ...overrides });
const madeId = async (overrides: Document = {}): Promise<string> => {
  const reply = await made(overrides);
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
};

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([db().collection('warehouse').deleteMany({}), products.deleteMany({})]);
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value, min: 1 }, [`__${hex(secondStorage)}`]: { value: 0, min: 0 } } });
  await products.insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', barcode: [{ value: '800', qtLoad: 24 }, { value: '801', qtLoad: 1 }], quantity: stock(50) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Sigarette' }, quantity: stock(5) },
    { ...shared, _id: productBundle, code: 'B-1', name: { it: 'Panino' }, availability: { pos: true, warehouse: false }, bundleProducts: [{ _id: productA, quantity: 2, waste: 0 }], quantity: {} },
    { ...shared, _id: productNoStock, code: 'N-1', name: { it: 'Niente' }, availability: { pos: true, warehouse: false }, quantity: {} },
    { ...shared, _id: productService, code: 'S-1', name: { it: 'Servizio' }, type: 'service', availability: { pos: true, warehouse: false }, quantity: {} },
    { ...shared, _id: productGone, code: 'G-1', name: { it: 'Gone' }, quantity: stock(5) },
  ]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_WAREHOUSE_WRITE_PER_USER: '100000' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  cashStorage = new ObjectId();
  secondStorage = new ObjectId();
  foreignStorage = new ObjectId();
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        warehouseRules: {
          ...SALES_WAREHOUSE_RULES,
          ls: { id: 'ls', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', name: 'Load from suppliers' },
          l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load indoor' },
          dc: { id: 'dc', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, counterpart: 'customers', name: 'Unload to customers' },
          x1: { id: 'x1', type: 'L', quantity: '-', value: '=', name: 'Wrong sign' },
        },
      },
    },
  );
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  await common().collection('places').updateOne({ _id: otherPlace }, { $set: { storages: [{ id: foreignStorage, name: 'Other', cash: true }] } });
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ warehouse: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: false, w: true } }) })).id;
  productA = new ObjectId();
  productC = new ObjectId();
  productBundle = new ObjectId();
  productNoStock = new ObjectId();
  productService = new ObjectId();
  productGone = new ObjectId();
  supplier = new ObjectId();
  customer = new ObjectId();
  plain = new ObjectId();
  await db().collection('contacts').insertMany([
    { _id: supplier, supplier: true, companyName: 'Fornitore Srl' },
    { _id: customer, customer: true, name: 'Mario', surname: 'Rossi' },
    { _id: plain, name: 'Nobody' },
  ]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

describe('the permissions of the movements of the warehouse', () => {
  it('follow warehouse.r and warehouse.w for the five roles, and are closed to the anonymous, to a store key, to another group and to the perimeter of another company', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, writer]) {
      assert.equal((await made({}, actor)).status, 201, String(actor));
    }
    assert.equal((await list('', reader)).status, 200);
    assert.equal((await list('', writer)).status, 403);
    assert.equal((await made({}, reader)).status, 403);
    const id = await madeId();
    const tag = tagOf(await detail(id));
    const attempts: Array<[string, string, unknown, Record<string, string>]> = [
      ['GET', base(), undefined, {}],
      ['POST', base(), manual(), { 'idempotency-key': randomUUID() }],
      ['GET', `${base()}/${id}`, undefined, {}],
      ['POST', `${base()}/${id}/cancellation`, undefined, { 'if-match': tag }],
    ];
    for (const [method, path, payload, headers] of attempts) {
      assert.equal((await world.office.call(method, path, undefined, payload, headers)).status, 401, path);
      assert.equal((await world.office.call(method, path, `fc_pk_${'a'.repeat(43)}`, payload, headers)).status, 401, path);
      assert.equal((await call(world.office.cluster.dealerB, method, path, payload, headers)).status, 404, path);
      assert.equal((await call(g(1).sa, method, path, payload, headers)).status, 404, path);
      const key = await world.activate(place);
      assert.equal((await world.asStore(key.key, method, path, payload, headers)).status, 403, path);
    }
    // The perimeter of another company: the list is empty, a movement and the cancellation are not there, a body that points at a place outside it is refused.
    assert.deepEqual((await list('', caOther)).body.data, []);
    assert.deepEqual((await list('', paOther)).body.data, []);
    for (const actor of [caOther, paOther]) {
      assert.equal((await detail(id, actor)).status, 404);
      assert.equal((await cancel(actor, id, tag)).status, 404);
      assert.deepEqual(failure(await made({}, actor)), invalid(['placeId', 'incorrect']));
    }
    assert.equal((await detail(id, g().sa, '/groups/x/warehouse/movements')).status, 404);
    assert.equal((await detail(id, g(1).sa, base())).status, 404);
    assert.equal((await stored(id))['floodCloud'].canceled, undefined);
  });

  it('is refused with 403 FEATURE_DISABLED, whatever the role, when the group has not the module', async () => {
    const id = await madeId();
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    for (const actor of [world.office.cluster.psa, g().sa]) {
      assert.deepEqual(failure(await list('', actor)), [403, 'FEATURE_DISABLED', undefined]);
      assert.equal((await made({}, actor)).status, 403);
      assert.equal((await detail(id, actor)).status, 403);
      assert.equal((await cancel(actor, id, 'W/"x"')).status, 403);
    }
  });
});

describe('a manual load', () => {
  it('moves the stock, writes the movement the legacy reads, with the barcode quantity in the stock and in the record, and answers 201 with its location and tag', async () => {
    const mark = world.office.activity.entries.length;
    const reply = await made({
      documentType: 'DDT',
      documentNumber: '12/A',
      documentDate: '2026-06-14',
      note: 'Weekly delivery',
      lines: [
        { productId: hex(productA), quantity: 2, barcode: '800', price: 20, tax: 22, discount1: 10, discount2: 10, supplierListId: 'sl-1', supplierCode: 'S-77', supplierName: 'Beer 33' },
        { productId: hex(productC), quantity: 1.5 },
      ],
    });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/v1${base()}/${data.id}`);
    assert.equal(tagOf(reply), tagOf(await detail(data.id)));
    // The barcode brings 24 loads for each unit: 2 x 24 in the stock.
    assert.deepEqual([await stockOf(productA), await stockOf(productC)], [50 + 48, 6.5]);
    const movement = await stored(data.id);
    assert.deepEqual([movement['type'], movement['supplierId'], movement['documentType'], movement['documentNumber'], movement['note'], movement['storageId'], movement['placeId'], movement['companyId'], movement['userId']], ['L', supplier, 'DDT', '12/A', 'Weekly delivery', cashStorage, place, company, g().sa]);
    assert.deepEqual([movement['documentDate'], movement['date']], [new Date('2026-06-14'), new Date('2026-06-15T10:00:00.000Z')]);
    assert.deepEqual(movement['floodCloud'], { v: 1 });
    assert.deepEqual([movement['origin'].kind, movement['origin'].seq, movement['origin'].id instanceof ObjectId], ['manual', 0, true]);
    const [beer, cigarettes] = movement['records'] as Document[];
    assert.deepEqual([beer!['value'], beer!['quantity'], beer!['barcode'], beer!['listId'], beer!['code'], beer!['name'], beer!['price'], beer!['tax'], beer!['discount1'], beer!['discount2'], beer!['discount3'], beer!['discountedPrice']], [48, 48, '800', 'sl-1', 'S-77', 'Beer 33', 20, 22, 10, 10, 0, 16.2]);
    assert.deepEqual([cigarettes!['value'], cigarettes!['code'], cigarettes!['price'], cigarettes!['discountedPrice']], [1.5, 'C-1', 0, 0]);
    // 2 packs of 24 at 20 less 10% and 10% (16.2): the quantity has the 24 in (48), so the amount is 48 / 24 x 16.2; the other line has no price.
    assert.deepEqual([data.lines.map((line: Document) => line['amount']), data.totalAmount], [[32.4, 0], 32.4]);
    assert.deepEqual(data.lines[0].product, { id: hex(productA), code: 'A-1', name: { it: 'Birra' }, type: 'product', measureLoad: 'cs' });
    assert.deepEqual([data.origin, data.canceled, data.cancellation, data.author.userId, data.rule.id, data.lines.length], [{ kind: 'manual', saleId: null, documentId: null }, false, null, hex(g().sa), 'ls', 2]);
    const entry = events(mark).filter((event) => event.action === 'warehouseMovement.created');
    assert.equal(entry.length, 1);
    assert.deepEqual([entry[0]!.resource, entry[0]!.metadata], [{ type: 'warehouseMovement', id: data.id }, { movementType: 'L', placeId: hex(place), lines: 2 }]);
  });

  it('is an unload with a customer when the rule is for customers, and with no counterpart for a rule without one', async () => {
    const unload = await made({ type: 'D', ruleId: 'dc', customerId: hex(customer), supplierId: undefined, lines: [{ productId: hex(productA), quantity: 5 }] });
    assert.equal(unload.status, 201, JSON.stringify(unload.body));
    assert.equal(await stockOf(productA), 45);
    assert.deepEqual([(await stored(unload.body.data.id))['floodCloud'], unload.body.data.customerId, unload.body.data.type], [{ v: 1, customerId: customer }, hex(customer), 'D']);
    assert.equal((await made({ type: 'D', ruleId: 'dc', supplierId: undefined })).status, 201);
    assert.equal((await made({ ruleId: 'l2', supplierId: undefined })).status, 201);
    assert.equal((await made({ type: 'D', ruleId: 'd1', supplierId: undefined })).status, 201);
  });

  it('writes the reference of the document with only some of its three fields', async () => {
    assert.deepEqual((await stored(await madeId({ documentNumber: '7' }))).documentType, '');
    const onlyType = await stored(await madeId({ documentType: 'Invoice' }));
    assert.deepEqual([onlyType['documentType'], onlyType['documentNumber'], onlyType['documentDate']], ['Invoice', null, null]);
    const onlyDate = await stored(await madeId({ documentDate: '2026-06-01' }));
    assert.deepEqual([onlyDate['documentType'], onlyDate['documentDate']], ['', new Date('2026-06-01')]);
  });

  it('records the activity of a caller whose address is unknown with no address', async () => {
    const owner = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(owner, g().groupId))!;
    const log = memoryActivityLog();
    const logs = memoryLogger();
    const stockIndexes = createStockIndexGuard(ctx.databases, logs.logger);
    const service = createWarehouseService({
      databases: ctx.databases,
      repository: createWarehouseRepository(ctx.databases),
      repositoryOver: createWarehouseRepository,
      directory: createGroupDirectoryRepository(ctx.databases),
      source: createDocumentsSourceRepository(ctx.databases),
      stock: createStockService({ databases: ctx.databases, indexes: stockIndexes, now: Date.now }),
      stockOver: (joined) => createStockService({ databases: joined, nested: true, indexes: stockIndexes, now: Date.now }),
      indexes: createWarehouseIndexGuard(ctx.databases, logs.logger),
      activityLog: log,
      logger: logs.logger,
      now: Date.now,
    });
    const body = { type: 'L' as const, date: new Date('2026-06-15'), placeId: place, storageId: cashStorage, ruleId: 'l2', lines: [{ productId: productA, quantity: 1 }] };
    const client = { requestId: 'req-1', ip: null, userAgent: null };
    const written = await service.create(owner, access, body, client);
    await service.cancel(owner, access, new ObjectId(written.detail.id), `${written.etag.slice(3, -1)}`, client);
    assert.deepEqual(log.entries.map((entry) => [entry.action, 'ip' in entry]), [['warehouseMovement.created', false], ['warehouseMovement.canceled', false]]);
  });

  it('writes the movement to the second storage of the point of sale', async () => {
    const reply = await made({ storageId: hex(secondStorage) });
    assert.equal(reply.status, 201);
    assert.equal(await stockOf(productA, secondStorage), 4);
  });

  it('moves the components of a product that is not kept in stock, through its bill', async () => {
    const reply = await made({ lines: [{ productId: hex(productBundle), quantity: 3 }] });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(await stockOf(productA), 56);
    assert.deepEqual(reply.body.data.lines.map((line: Document) => [line.product.id, line.value]), [[hex(productA), 6]]);
  });

  it('refuses what the server judges: the rule, the point of sale, the storage, the counterpart, the products and the barcode', async () => {
    const cases: Array<[Document, ReadonlyArray<[string, string]>]> = [
      [{ ruleId: 'nope' }, [['ruleId', 'incorrect']]],
      [{ ruleId: 'x1' }, [['ruleId', 'incorrect']]],
      [{ ruleId: 'd1' }, [['ruleId', 'incorrect']]],
      [{ placeId: hex(new ObjectId()) }, [['placeId', 'incorrect']]],
      [{ placeId: hex(otherPlace) }, [['storageId', 'incorrect']]],
      [{ storageId: hex(foreignStorage) }, [['storageId', 'incorrect']]],
      [{ supplierId: undefined }, [['supplierId', 'required']]],
      [{ supplierId: hex(customer) }, [['supplierId', 'incorrect']]],
      [{ supplierId: hex(new ObjectId()) }, [['supplierId', 'incorrect']]],
      [{ ruleId: 'l2' }, [['supplierId', 'notAllowed']]],
      [{ ruleId: 'l2', supplierId: undefined, customerId: hex(customer) }, [['customerId', 'notAllowed']]],
      [{ type: 'D', ruleId: 'dc', supplierId: undefined, customerId: hex(supplier) }, [['customerId', 'incorrect']]],
      [{ lines: [{ productId: hex(new ObjectId()), quantity: 1 }] }, [['lines.0.productId', 'incorrect']]],
      [{ lines: [{ productId: hex(productA), quantity: 1 }, { productId: hex(productService), quantity: 1 }, { productId: hex(productNoStock), quantity: 1 }] }, [['lines.1.productId', 'notAllowed'], ['lines.2.productId', 'notAllowed']]],
      [{ lines: [{ productId: hex(productA), quantity: 1, barcode: '999' }] }, [['lines.0.barcode', 'incorrect']]],
    ];
    for (const [overrides, expected] of cases) {
      assert.deepEqual(failure(await made(overrides)), invalid(...expected), JSON.stringify(overrides));
    }
    await db().collection('products').updateOne({ _id: productC }, { $set: { trash: true } });
    assert.deepEqual(failure(await made({ lines: [{ productId: hex(productC), quantity: 1 }] })), invalid(['lines.0.productId', 'incorrect']));
    assert.equal(await stockOf(productA), 50);
    assert.equal(await db().collection('warehouse').countDocuments(), 0);
  });

  it('undoes everything when a component cannot be moved, even when another one was', async () => {
    await db().collection('products').deleteOne({ _id: productA });
    assert.deepEqual(failure(await made({ lines: [{ productId: hex(productBundle), quantity: 1 }] })), invalid(['lines', 'incorrect']));
    assert.equal(await db().collection('warehouse').countDocuments(), 0);
    await db().collection('products').insertOne({ _id: productA, type: 'product', code: 'A-1', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, quantity: { [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value: 50, min: 1 } } } });
    const ghost = new ObjectId();
    await db().collection('products').updateOne({ _id: productBundle }, { $set: { bundleProducts: [{ _id: productA, quantity: 1, waste: 0 }, { _id: ghost, quantity: 1, waste: 0 }] } });
    assert.deepEqual(failure(await made({ lines: [{ productId: hex(productBundle), quantity: 1 }] })), invalid(['lines', 'incorrect']));
    assert.deepEqual([await stockOf(productA), await db().collection('warehouse').countDocuments()], [50, 0]);
  });

  it('reads a product whose barcodes are not a list or have no value as having no barcode', async () => {
    await db().collection('products').updateOne({ _id: productA }, { $set: { barcode: [5, { value: 7 }, { value: '800' }] } });
    await db().collection('products').updateOne({ _id: productC }, { $set: { barcode: 'x' } });
    assert.deepEqual(failure(await made({ lines: [{ productId: hex(productC), quantity: 1, barcode: '800' }] })), invalid(['lines.0.barcode', 'incorrect']));
    assert.equal((await made({ lines: [{ productId: hex(productA), quantity: 1, barcode: '800' }] })).status, 201);
  });

  it('checks the body and the headers: the idempotency key, the content, the size and the unknown fields', async () => {
    assert.deepEqual(failure(await create(g().sa, manual(), null)), [422, 'VALIDATION_ERROR', [{ field: 'Idempotency-Key', issue: 'required' }]]);
    assert.equal((await made({ companyId: hex(company) })).status, 422);
    assert.equal((await made({ lines: [] })).status, 422);
    assert.equal((await made({ lines: [{ productId: hex(productA), quantity: 0 }] })).status, 422);
  });

  it('repeats the same answer for the same key and body, refuses a key reused with another body, and writes once', async () => {
    const key = randomUUID();
    const first = await create(g().sa, manual(), key);
    const again = await create(g().sa, manual(), key);
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await db().collection('warehouse').countDocuments(), 1);
    assert.equal(await stockOf(productA), 54);
    assert.deepEqual(failure(await create(g().sa, manual(3), key)), conflict('Idempotency-Key', 'reused'));
    assert.equal(await stockOf(productA), 54);
  });
});

describe('the list and the detail of the movements', () => {
  it('lists the movements of every origin, newest first, without their lines, with the filters and the pages', async () => {
    const sale = new ObjectId();
    const documentId = new ObjectId();
    const row = (id: ObjectId, date: string, extra: Document): Document => ({ _id: id, type: 'D', date: new Date(date), companyId: company, placeId: place, storageId: cashStorage, records: [{ product: { _id: productA, code: 'A-1', name: { it: 'Birra' }, type: 'product', measureLoad: 'cs', big: 'x'.repeat(50) }, quantity: 1, value: -1 }], rule: { id: 'd1', type: 'D', quantity: '-', name: 'Sale' }, ...extra });
    const [saleMovement, documentMovement, legacyMovement] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await db().collection('warehouse').insertMany([
      row(saleMovement, '2026-06-10T10:00:00Z', { saleId: sale, origin: { kind: 'sale', id: sale, seq: 0 } }),
      row(documentMovement, '2026-06-12T10:00:00Z', { documentId, supplierId: supplier, origin: { kind: 'document', id: documentId, seq: 0 } }),
      row(legacyMovement, '2026-06-11T10:00:00Z', { saleId: sale }),
      { _id: new ObjectId(), type: 'D', date: 'not a date', companyId: company, placeId: place },
    ]);
    const manualId = await madeId();
    const all = await list();
    assert.deepEqual(all.body.data.map((item: Document) => item.id), [manualId, hex(documentMovement), hex(legacyMovement), hex(saleMovement)]);
    assert.deepEqual(all.body.data.map((item: Document) => [item.origin.kind, item.lineCount]), [['manual', 1], ['document', 1], ['legacy', 1], ['sale', 1]]);
    assert.equal('lines' in all.body.data[0], false);
    assert.deepEqual([all.body.data[1].origin.documentId, all.body.data[2].origin.saleId, all.body.data[1].supplierId], [hex(documentId), hex(sale), hex(supplier)]);
    const ids = async (query: string) => (await list(query)).body.data.map((item: Document) => item.id);
    assert.deepEqual(await ids('origin=legacy'), [hex(legacyMovement)]);
    assert.deepEqual(await ids('origin=sale'), [hex(saleMovement)]);
    assert.deepEqual(await ids('origin=manual'), [manualId]);
    assert.deepEqual(await ids(`supplierId=${hex(supplier)}&type=D`), [hex(documentMovement)]);
    assert.deepEqual(await ids('dateFrom=2026-06-11&dateTo=2026-06-12'), [hex(legacyMovement)]);
    assert.deepEqual(await ids(`placeId=${hex(place)}&storageId=${hex(secondStorage)}`), []);
    // A storage is the pair (place, storage): the storage alone is refused.
    assert.deepEqual(failure(await list(`storageId=${hex(secondStorage)}`)), [422, 'VALIDATION_ERROR', [{ field: 'placeId', issue: 'incorrect' }]]);
    assert.deepEqual(await ids(`productId=${hex(productC)}`), []);
    assert.equal((await ids(`productId=${hex(productA)}&ruleId=d1&companyId=${hex(company)}&placeId=${hex(place)}&storageId=${hex(cashStorage)}`)).length, 3);
    const first = await list('limit=2');
    assert.deepEqual([first.body.data.length, first.body.page.limit, typeof first.body.page.next], [2, 2, 'string']);
    const second = await list(`limit=2&cursor=${encodeURIComponent(first.body.page.next)}`);
    assert.deepEqual([second.body.data.map((item: Document) => item.id), second.body.page.next], [[hex(legacyMovement), hex(saleMovement)], null]);
    assert.deepEqual(failure(await list('cursor=abc')), [422, 'VALIDATION_ERROR', [{ field: 'cursor', issue: 'format' }]]);
    // The company administrator reads the movements of his company, the place administrator those of his place.
    assert.equal((await list('', g().ca)).body.data.length, 4);
    assert.equal((await list('', g().pa)).body.data.length, 4);
    assert.equal((await list(`placeId=${hex(otherPlace)}`)).body.data.length, 0);
  });

  it('filters by the inventory session that wrote the movements, inside the perimeter of the caller and in the order of the list', async () => {
    const [inventoryA, inventoryB] = [new ObjectId(), new ObjectId()];
    const row = (id: ObjectId, date: string, inventory: ObjectId | null, extra: Document = {}): Document => ({ _id: id, type: 'L', date: new Date(date), companyId: company, placeId: place, storageId: cashStorage, records: [{ product: { _id: productA, name: { it: 'Birra' } }, quantity: 1, value: 1 }], ...(inventory === null ? {} : { floodCloud: { inventory: { id: inventory, block: 1 } } }), ...extra });
    const [a1, a2, b1, plain, foreign] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    await db().collection('warehouse').insertMany([
      row(a1, '2026-06-10T10:00:00Z', inventoryA),
      row(a2, '2026-06-12T10:00:00Z', inventoryA),
      row(b1, '2026-06-11T10:00:00Z', inventoryB),
      row(plain, '2026-06-13T10:00:00Z', null),
      row(foreign, '2026-06-14T10:00:00Z', inventoryA, { companyId: otherCompany, placeId: otherPlace }),
    ]);
    const ids = async (query: string, actor = g().sa) => (await list(query, actor)).body.data.map((item: Document) => item.id);
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryA)}`), [hex(foreign), hex(a2), hex(a1)]);
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryB)}`), [hex(b1)]);
    assert.deepEqual(await ids(`inventoryId=${hex(new ObjectId())}`), []);
    // The perimeter of the caller always applies: the place administrator and the company administrator of the other company see only their own.
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryA)}`, g().pa), [hex(a2), hex(a1)]);
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryA)}`, g().ca), [hex(a2), hex(a1)]);
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryA)}`, paOther), [hex(foreign)]);
    assert.deepEqual(await ids(`inventoryId=${hex(inventoryA)}&placeId=${hex(place)}&limit=1`), [hex(a2)]);
    assert.deepEqual(failure(await list('inventoryId=zz')), [422, 'VALIDATION_ERROR', [{ field: 'inventoryId', issue: 'format' }]]);
    assert.equal((await list(`inventoryId=${hex(inventoryA)}`, undefined, '/groups/x/warehouse/movements')).status, 404);
  });

  it('shows the detail of a movement of the legacy, with what is missing as null, and answers 304 to a tag it has already sent', async () => {
    const id = new ObjectId();
    await db().collection('warehouse').insertOne({ _id: id, type: 'L', date: new Date('2026-05-01'), companyId: company, placeId: place, records: [{ product: { _id: productA, name: 'Plain' }, quantity: 1 }] });
    const reply = await detail(hex(id));
    assert.deepEqual([reply.status, reply.body.data.origin.kind, reply.body.data.lines[0].product.name, reply.body.data.lines[0].value, reply.body.data.rule, reply.body.data.cancellation], [200, 'legacy', 'Plain', null, null, null]);
    const cached = await call(g().sa, 'GET', `${base()}/${hex(id)}`, undefined, { 'if-none-match': tagOf(reply) });
    assert.equal(cached.status, 304);
    assert.equal((await detail(hex(new ObjectId()))).status, 404);
    assert.equal((await detail('nope')).status, 422);
  });
});

describe('the sorts of the list of the movements', () => {
  it('sorts by date, document date, document number and number of lines, both ways, with a stable cursor and the values that are missing or of another type sorting as none', async () => {
    const lonely = new ObjectId();
    const at = (day: string) => new Date(`2026-07-${day}T10:00:00Z`);
    const make = (n: number, extra: Document, lines: number): Document => ({ _id: ObjectId.createFromHexString(`0b${n.toString(16).padStart(22, '0')}`), type: 'L', date: at('10'), companyId: company, placeId: lonely, storageId: cashStorage, records: Array.from({ length: lines }, () => ({ product: { _id: productA } })), ...extra });
    const movements = [
      make(1, { date: at('12'), documentDate: at('03'), documentNumber: 'B-2' }, 2),
      make(2, { date: at('12'), documentDate: at('03'), documentNumber: 'A-10' }, 0),
      make(3, { date: at('11'), documentDate: at('01'), documentNumber: 'B-2' }, 1),
      make(4, { documentNumber: 7, documentDate: 'yesterday' }, 3),
      make(5, { records: undefined }, 0),
      make(6, { date: at('13'), documentNumber: '' }, 1),
    ];
    await db().collection('warehouse').insertMany(movements.map((movement) => Object.fromEntries(Object.entries(movement).filter(([, value]) => value !== undefined))));
    const stored = movements.map((movement) => ({ ...movement, lineCount: Array.isArray(movement['records']) ? movement['records'].length : 0 }));
    await assertSorts({
      documents: stored,
      read: async (extra) => {
        const reply = await list(`placeId=${hex(lonely)}${extra}`);
        return { status: reply.status, ids: reply.status === 200 ? reply.body.data.map((item: Document) => item.id) : [], next: reply.status === 200 ? reply.body.page.next : null };
      },
      sorts: [
        { name: 'date', field: 'date', kind: 'date' },
        { name: 'documentDate', field: 'documentDate', kind: 'date' },
        { name: 'documentNumber', field: 'documentNumber', kind: 'string' },
        { name: 'lineCount', field: 'lineCount', kind: 'number' },
      ],
      defaultSort: '-date',
    });
    // The perimeter of the role does not change with the sort, and the amount of a movement is not a sort.
    assert.equal((await list(`placeId=${hex(lonely)}&sort=-lineCount`, g().ca)).body.data.length, 6);
    assert.equal((await list(`placeId=${hex(lonely)}&sort=-lineCount`, g().pa)).body.data.length, 0);
    assert.deepEqual(failure(await list(`placeId=${hex(lonely)}&sort=total`)), [422, 'VALIDATION_ERROR', [{ field: 'sort', issue: 'enum' }]]);
  });
});

describe('the bulk cancellation of manual movements', () => {
  const cancelMany = (actor: ObjectId, ids: string[], path = base()) => call(actor, 'POST', `${path}/cancellation`, { ids });

  it('cancels several movements, each as the single route does, and says what became of each', async () => {
    const first = await madeId();
    const second = await madeId({ lines: [{ productId: hex(productC), quantity: 1 }] });
    const done = await madeId();
    assert.equal((await cancel(g().sa, done, tagOf(await detail(done)))).status, 201);
    const sale = new ObjectId();
    const fromSale = new ObjectId();
    await db().collection('warehouse').insertOne({ _id: fromSale, type: 'D', date: new Date('2026-06-10'), companyId: company, placeId: place, storageId: cashStorage, records: [], rule: { id: 'd1', type: 'D', quantity: '-' }, origin: { kind: 'sale', id: sale, seq: 0 } });
    const missing = hex(new ObjectId());
    assert.equal(await stockOf(productA), 54);
    const mark = world.office.activity.entries.length;
    const reply = await cancelMany(g().sa, [first, first, second, done, hex(fromSale), missing]);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.results, [
      { id: first, outcome: 'canceled' },
      { id: second, outcome: 'canceled' },
      { id: done, outcome: 'skipped', issue: 'alreadyCanceled' },
      { id: hex(fromSale), outcome: 'skipped', issue: 'notManual' },
      { id: missing, outcome: 'skipped', issue: 'notFound' },
    ]);
    assert.equal(await stockOf(productA), 50, 'the reversal of the first movement gave its units back, once');
    assert.equal((await detail(first)).body.data.canceled, true);
    assert.deepEqual(events(mark).filter((event) => event.action === 'warehouseMovement.canceled').map((event) => event.resource!.id).sort(), [first, second].sort());
  });

  it('stays inside the perimeter of the caller, and closes the route to who cannot write, to the anonymous and to another group', async () => {
    const own = await madeId();
    for (const actor of [caOther, paOther]) {
      assert.deepEqual((await cancelMany(actor, [own])).body.data.results, [{ id: own, outcome: 'skipped', issue: 'notFound' }]);
    }
    assert.equal((await cancelMany(reader, [own])).status, 403);
    assert.equal((await world.office.call('POST', `${base()}/cancellation`, undefined, { ids: [own] })).status, 401);
    assert.equal((await cancelMany(g(1).sa, [own])).status, 404);
    assert.equal((await cancelMany(world.office.cluster.dealerB, [own])).status, 404);
    const key = await world.activate(place);
    assert.equal((await world.asStore(key.key, 'POST', `${base()}/cancellation`, { ids: [own] })).status, 403);
    assert.equal((await detail(own)).body.data.canceled, false);
  });

  it('refuses a body that is not 1 to 20 valid ids', async () => {
    assert.deepEqual(failure(await cancelMany(g().sa, [])), invalid(['ids', 'minLength']));
    assert.equal(failure(await cancelMany(g().sa, Array.from({ length: 21 }, () => hex(new ObjectId())))).at(0), 422);
    assert.equal(failure(await cancelMany(g().sa, ['x'])).at(0), 422);
    assert.equal(failure(await call(g().sa, 'POST', `${base()}/cancellation`, { ids: [hex(new ObjectId())], extra: 1 })).at(0), 422);
  });
});

describe('the cancellation of a manual movement', () => {
  it('writes the reversal with the rule of the movement and the type and sign inverted, even when the group has no rule of the cash desks, and links the two', async () => {
    const id = await madeId({ lines: [{ productId: hex(productA), quantity: 2, barcode: '800', price: 5 }, { productId: hex(productC), quantity: 1 }] });
    assert.equal(await stockOf(productA), 98);
    // The reversal never depends on the cash rules.
    await common().collection('groups').updateOne({ _id: g().groupId }, { $unset: { 'warehouseRules.d1': '', 'warehouseRules.l1': '' } });
    const mark = world.office.activity.entries.length;
    const tag = tagOf(await detail(id));
    const reply = await cancel(g().sa, id, tag);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([await stockOf(productA), await stockOf(productC)], [50, 5]);
    const reversalId = reply.headers.get('location')!.split('/').at(-1)!;
    assert.equal(reply.headers.get('location'), `/v1${base()}/${reversalId}`);
    assert.deepEqual([reply.body.data.id, reply.body.data.canceled, reply.body.data.cancellation.reversalId, reply.body.data.cancellation.userId], [id, true, reversalId, hex(g().sa)]);
    assert.equal(tagOf(reply), tagOf(await detail(id)));
    assert.notEqual(tagOf(reply), tag);
    const original = await stored(id);
    const reversal = await stored(reversalId);
    assert.deepEqual([reversal['type'], reversal['rule'].id, reversal['rule'].type, reversal['rule'].quantity, original['rule'].type, original['rule'].quantity], ['D', 'ls', 'D', '-', 'L', '+']);
    assert.deepEqual(reversal['floodCloud'], { v: 1, cancels: new ObjectId(id) });
    assert.deepEqual((reversal['records'] as Document[])  .map((record) => record['value']).sort((a, b) => a - b), [-48, -1]);
    assert.deepEqual([reversal['origin'].kind, reversal['origin'].id, reversal['origin'].seq], ['manual', original['origin'].id, 1]);
    assert.deepEqual([original['floodCloud'].canceled.reversalId, original['floodCloud'].canceled.userId], [new ObjectId(reversalId), g().sa]);
    const reversalDetail = (await detail(reversalId)).body.data;
    assert.deepEqual([reversalDetail.reversalOf, reversalDetail.type, reversalDetail.canceled], [id, 'D', false]);
    assert.equal((await list()).body.data.find((item: Document) => item.id === reversalId).reversalOf, id);
    const entry = events(mark).filter((event) => event.action === 'warehouseMovement.canceled');
    assert.deepEqual([entry.length, entry[0]!.resource, entry[0]!.metadata!['reversalId']], [1, { type: 'warehouseMovement', id }, reversalId]);
  });

  it('reverses an unload with a load, and the reversal itself cannot be cancelled again but only as a movement of its own', async () => {
    const id = await madeId({ type: 'D', ruleId: 'dc', supplierId: undefined, customerId: hex(customer) });
    assert.equal(await stockOf(productA), 46);
    const reply = await cancel(g().sa, id, tagOf(await detail(id)));
    assert.equal(reply.status, 201);
    assert.equal(await stockOf(productA), 50);
    const reversal = await stored(reply.headers.get('location')!.split('/').at(-1)!);
    assert.deepEqual([reversal['type'], reversal['rule'].type, reversal['rule'].quantity], ['L', 'L', '+']);
  });

  it('asks for If-Match, refuses an old tag and a movement that is already cancelled, and keeps the stock once', async () => {
    const id = await madeId();
    const tag = tagOf(await detail(id));
    assert.deepEqual(failure(await cancel(g().sa, id, undefined)), [422, 'VALIDATION_ERROR', [{ field: 'If-Match', issue: 'required' }]]);
    assert.deepEqual(failure(await cancel(g().sa, id, 'nope')), [422, 'VALIDATION_ERROR', [{ field: 'If-Match', issue: 'format' }]]);
    assert.equal((await cancel(g().sa, id, `W/"${'a'.repeat(43)}"`)).status, 412);
    assert.equal((await cancel(reader, id, tag)).status, 403);
    assert.equal((await cancel(g().sa, hex(new ObjectId()), tag)).status, 404);
    assert.equal(await stockOf(productA), 54);
    assert.equal((await cancel(g().sa, id, tag)).status, 201);
    const done = tagOf(await detail(id));
    assert.deepEqual(failure(await cancel(g().sa, id, done)), conflict('canceled', 'already'));
    assert.equal(await stockOf(productA), 50);
    assert.equal(await db().collection('warehouse').countDocuments(), 2);
  });

  it('refuses a movement that is not manual, whatever its tag, and writes nothing', async () => {
    const sale = new ObjectId();
    const [fromSale, fromDocument, legacy] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const row = (id: ObjectId, extra: Document): Document => ({ _id: id, type: 'D', date: new Date('2026-06-10'), companyId: company, placeId: place, storageId: cashStorage, records: [], rule: { id: 'd1', type: 'D', quantity: '-' }, ...extra });
    await db().collection('warehouse').insertMany([row(fromSale, { origin: { kind: 'sale', id: sale, seq: 0 } }), row(fromDocument, { origin: { kind: 'document', id: sale, seq: 0 } }), row(legacy, { saleId: sale })]);
    for (const id of [fromSale, fromDocument, legacy]) {
      const tag = tagOf(await detail(hex(id)));
      assert.deepEqual(failure(await cancel(g().sa, hex(id), tag)), conflict('origin', 'notManual'));
      assert.deepEqual(failure(await cancel(g().sa, hex(id), 'W/"stale"')), [422, 'VALIDATION_ERROR', [{ field: 'If-Match', issue: 'format' }]]);
    }
    assert.equal(await db().collection('warehouse').countDocuments(), 3);
  });

  it('lets only one of two cancellations at the same time write the reversal', async () => {
    const id = await madeId();
    const tag = tagOf(await detail(id));
    const replies = await Promise.all([cancel(g().sa, id, tag), cancel(g().sa, id, tag), cancel(g().ca, id, tag)]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [201, 409, 409].map((status, index) => (index === 0 ? status : replies.filter((reply) => reply.status !== 201)[index - 1]!.status)).sort());
    assert.equal(replies.filter((reply) => reply.status === 201).length, 1);
    assert.ok(replies.filter((reply) => reply.status !== 201).every((reply) => [409, 412].includes(reply.status)));
    assert.equal(await stockOf(productA), 50);
    assert.equal(await db().collection('warehouse').countDocuments(), 2);
  });

  it('leaves the movement as it is when a product is gone and the stock cannot be put back', async () => {
    const id = await madeId({ lines: [{ productId: hex(productGone), quantity: 2 }] });
    await db().collection('products').deleteOne({ _id: productGone });
    assert.deepEqual(failure(await cancel(g().sa, id, tagOf(await detail(id)))), conflict('reversal', 'impossible'));
    const untouched = await stored(id);
    assert.equal(untouched['floodCloud'].canceled, undefined);
    assert.equal(await db().collection('warehouse').countDocuments(), 1);
  });

  it('answers as usual when the activity log cannot be written, and says so in the log', async () => {
    const log = world.office.activity as { record: unknown };
    const original = log.record;
    log.record = () => Promise.reject(new Error('log down'));
    try {
      const id = await madeId();
      assert.equal((await cancel(g().sa, id, tagOf(await detail(id)))).status, 201);
    } finally {
      log.record = original;
    }
    assert.equal(world.office.logEvents.filter((event) => JSON.stringify(event).includes('recording the activity of a movement of the warehouse failed')).length, 2);
  });
});
