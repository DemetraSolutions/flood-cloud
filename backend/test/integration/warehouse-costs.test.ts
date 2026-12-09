import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { newKey, startWarehouseWorld, stockOf as stockDocument } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { createWarehouseRepository } from '../../src/modules/warehouse/warehouse.repository.ts';

/** The costs of the products and the suppliers of a load (step MG2) over a real MongoDB: the costs are recomputed from the saved movements, never added to. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const base = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse/movements`;
const sa = () => w.world.group(0).sa;
let productA: ObjectId;
let productC: ObjectId;
let productBundle: ObjectId;

const load = async (overrides: Document = {}, actor = sa()) => w.call(actor, 'POST', base(), { type: 'L', date: '2026-03-10T10:00:00.000Z', placeId: hex(w.place), storageId: hex(w.cashStorage), ruleId: 'ls', supplierId: hex(w.supplier), lines: [{ productId: hex(productA), quantity: 1 }], ...overrides }, { 'idempotency-key': newKey() });
const loaded = async (overrides: Document = {}): Promise<string> => {
  const reply = await load(overrides);
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
};
const cancel = async (id: string) => {
  const tag = (await w.call(sa(), 'GET', `${base()}/${id}`)).headers.get('etag')!;
  const reply = await w.call(sa(), 'POST', `${base()}/${id}/cancellation`, undefined, { 'if-match': tag });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
};
const product = async (id: ObjectId): Promise<Document> => (await w.db().collection('products').findOne({ _id: id }))!;
const costs = async (id: ObjectId): Promise<Document> => (await product(id))['lastAveragePrice'] as Document;
/** The record of the costs the way a new product has it: nothing loaded yet. */
const ZERO = { lastSupplierId: null, total: { year: null, lastPrice: 0, totalN: 0, totalCost: 0, averagePrice: 0, totalQuantity: 0, totalCostQt: 0, weightedAveragePrice: 0 }, suppliers: {} };
const record = (year: number, lastPrice: number, totalN: number, totalCost: number, averagePrice: number, totalQuantity: number, totalCostQt: number, weightedAveragePrice: number) => ({ year, lastPrice, totalN, totalCost, averagePrice, totalQuantity, totalCostQt, weightedAveragePrice });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  [productA, productC, productBundle] = [new ObjectId(), new ObjectId(), new ObjectId()];
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, suppliers: [], lastAveragePrice: ZERO };
  await w.db().collection('products').insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', barcode: [{ value: '800', qtLoad: 24 }, { value: '801', qtLoad: 1 }], quantity: stockDocument(w.place, w.cashStorage, 50) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Sigarette' }, quantity: stockDocument(w.place, w.cashStorage, 5) },
    { ...shared, _id: productBundle, code: 'B-1', name: { it: 'Panino' }, availability: { pos: true, warehouse: false }, bundleProducts: [{ _id: productA, quantity: 2, waste: 0 }], quantity: {} },
  ]);
});

describe('the costs of a product', () => {
  it('are computed from the loads of the year of the latest one: the barcode quantity, two suppliers, a movement dated back, a change of year and the cancellations', async () => {
    // 2 x barcode 800 (24 each) at 48 a pack: 48 units, a unit costs 2 and the line 96.
    await loaded({ lines: [{ productId: hex(productA), quantity: 2, barcode: '800', price: 48 }] });
    assert.deepEqual(await costs(productA), { lastSupplierId: w.supplier, total: record(2026, 2, 1, 2, 2, 48, 96, 2), suppliers: { [hex(w.supplier)]: record(2026, 2, 1, 2, 2, 48, 96, 2) } });
    // 10 units at 3 a month later: the last price is the newer one.
    const second = await loaded({ date: '2026-04-01T10:00:00.000Z', lines: [{ productId: hex(productA), quantity: 10, price: 3 }] });
    assert.deepEqual((await costs(productA))['total'], record(2026, 3, 2, 5, 2.5, 58, 126, 2.17));
    // Another supplier, dated before the other two: it adds to the totals and does not become the last.
    await loaded({ date: '2026-02-01T10:00:00.000Z', supplierId: hex(w.supplier2), lines: [{ productId: hex(productA), quantity: 5, price: 4 }] });
    const afterThree = await costs(productA);
    assert.deepEqual(afterThree['total'], record(2026, 3, 3, 9, 3, 63, 146, 2.32));
    assert.deepEqual(afterThree['lastSupplierId'], w.supplier);
    assert.deepEqual(afterThree['suppliers'], { [hex(w.supplier)]: record(2026, 3, 2, 5, 2.5, 58, 126, 2.17), [hex(w.supplier2)]: record(2026, 4, 1, 4, 4, 5, 20, 4) });
    // A load dated in the previous year never zeroes the year in progress.
    await loaded({ date: '2025-11-01T10:00:00.000Z', supplierId: hex(w.supplier2), lines: [{ productId: hex(productA), quantity: 1, price: 100 }] });
    assert.deepEqual(await costs(productA), afterThree);
    // A load of the next year starts it: the old years are not in it.
    const next = await loaded({ date: '2027-01-05T10:00:00.000Z', lines: [{ productId: hex(productA), quantity: 4, price: 5 }] });
    assert.deepEqual(await costs(productA), { lastSupplierId: w.supplier, total: record(2027, 5, 1, 5, 5, 4, 20, 5), suppliers: { [hex(w.supplier)]: record(2027, 5, 1, 5, 5, 4, 20, 5) } });
    // Cancelling it puts back the values of the year before, computed from the movements that remain.
    await cancel(next);
    assert.deepEqual(await costs(productA), afterThree);
    // Cancelling the second one leaves the first one and the other supplier.
    await cancel(second);
    assert.deepEqual(await costs(productA), {
      lastSupplierId: w.supplier,
      total: record(2026, 2, 2, 6, 3, 53, 116, 2.19),
      suppliers: { [hex(w.supplier)]: record(2026, 2, 1, 2, 2, 48, 96, 2), [hex(w.supplier2)]: record(2026, 4, 1, 4, 4, 5, 20, 4) },
    });
  });

  it('go back to the zero costs of a new product when the last load of a supplier is cancelled', async () => {
    const id = await loaded({ lines: [{ productId: hex(productC), quantity: 3, price: 7 }] });
    assert.equal((await costs(productC))['total'].totalN, 1);
    await cancel(id);
    assert.deepEqual(await costs(productC), ZERO);
  });

  it('count the movements of the legacy, with the whole product in their records, the id as text and the barcode as an object, and leave out what is not a load of a supplier', async () => {
    const legacy = (extra: Document, records: Document[]): Document => ({ _id: new ObjectId(), type: 'L', date: new Date('2026-05-01T00:00:00Z'), companyId: w.company, placeId: w.place, storageId: w.cashStorage, supplierId: w.supplier, records, ...extra });
    const embedded = { _id: productA, code: 'A-1', name: { it: 'Birra' }, hugeCopy: 'x'.repeat(100), bundleProducts: [] };
    await w.db().collection('warehouse').insertMany([
      // 3 packs of 24 at 48: 72 units, a unit costs 2, the line 144 (the supplier id is text, the product id too).
      legacy({ supplierId: hex(w.supplier) }, [{ product: { ...embedded, _id: hex(productA) }, barcode: { value: '800', qtLoad: 24 }, quantity: 3, price: 48, discountedPrice: 48 }]),
      // A barcode that is only text, a price that is not a number (a cost of zero), a quantity that is not a number (nothing to count).
      legacy({}, [{ product: embedded, barcode: '801', quantity: 2, discountedPrice: 'x' }, { product: embedded, quantity: Number.NaN, discountedPrice: 5 }, { product: embedded, quantity: 0, discountedPrice: 5 }, { product: embedded, barcode: { value: '800', qtLoad: '' }, quantity: 1, discountedPrice: 1 }]),
      // Not counted: an unload, a load with no supplier, a load of a sale or of a document, a reversal, a cancelled one, a correction, a record of another product.
      legacy({ type: 'D' }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ type: 'LC' }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ supplierId: null }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ supplierId: 7 }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ origin: { kind: 'document', id: new ObjectId(), seq: 0 } }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ origin: { kind: 'sale', id: new ObjectId(), seq: 0 } }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ floodCloud: { cancels: new ObjectId() } }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ floodCloud: { canceled: { at: new Date() } } }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({ date: 'yesterday' }, [{ product: embedded, quantity: 99, discountedPrice: 99 }]),
      legacy({}, [{ product: { _id: productC }, quantity: 99, discountedPrice: 99 }, 'junk' as unknown as Document]),
    ]);
    // A new load: 1 unit at 6. The legacy ones are 72 units (cost 144), 2 units at no price, 1 unit at 1.
    await loaded({ date: '2026-06-01T10:00:00.000Z', lines: [{ productId: hex(productA), quantity: 1, price: 6 }] });
    // Rows: 3 packs (unit 2), 2 units (unit 0), 1 unit (unit 1) and the new one (unit 6): 4 rows, 9 in total, 76 units, 144 + 0 + 1 + 6 = 151.
    assert.deepEqual((await costs(productA))['total'], record(2026, 6, 4, 9, 2.25, 76, 151, 1.99));
    assert.deepEqual(Object.keys((await costs(productA))['suppliers']), [hex(w.supplier)]);
  });

  it('are not changed by an unload, a load with no supplier, or the movements of a sale or a document, and a product made of components keeps its own', async () => {
    const before = await costs(productA);
    assert.equal((await w.call(sa(), 'POST', base(), { type: 'D', date: '2026-03-10T10:00:00.000Z', placeId: hex(w.place), storageId: hex(w.cashStorage), ruleId: 'dc', lines: [{ productId: hex(productA), quantity: 1, price: 9 }] }, { 'idempotency-key': newKey() })).status, 201);
    assert.equal((await load({ ruleId: 'l2', supplierId: undefined, lines: [{ productId: hex(productA), quantity: 1, price: 9 }] })).status, 201);
    assert.deepEqual(await costs(productA), before);
    // A load of a product made of components moves the components and writes nothing for the product itself.
    await loaded({ lines: [{ productId: hex(productBundle), quantity: 1, price: 9, supplierCode: 'BB' }] });
    assert.deepEqual([await costs(productBundle), (await product(productBundle))['suppliers']], [ZERO, []]);
    assert.deepEqual(await costs(productA), before);
  });

  it('are recomputed once for two loads at the same time, whatever the order they commit in', async () => {
    const replies = await Promise.all([
      load({ lines: [{ productId: hex(productC), quantity: 2, price: 3 }] }),
      load({ supplierId: hex(w.supplier2), lines: [{ productId: hex(productC), quantity: 4, price: 5 }] }),
      load({ date: '2026-03-11T10:00:00.000Z', lines: [{ productId: hex(productC), quantity: 1, price: 7 }] }),
    ]);
    assert.deepEqual(replies.map((reply) => reply.status), [201, 201, 201]);
    // 3 rows, 15 in unit prices, 7 units, 6 + 20 + 7 = 33: whichever commits last has seen the others.
    assert.deepEqual((await costs(productC))['total'], record(2026, 7, 3, 15, 5, 7, 33, 4.71));
    assert.equal((await product(productC))['suppliers'].length, 2);
  });
});

describe('the suppliers of a product', () => {
  const supplierLine = (extra: Document = {}) => ({ productId: hex(productA), quantity: 2, barcode: '800', price: 48, discount1: 10, discount2: 5, supplierListId: 'sl-1', supplierCode: 'S-77', supplierName: 'Beer 33', ...extra });
  const suppliersOf = async (): Promise<Document[]> => (await product(productA))['suppliers'] as Document[];

  it('get the supplier of a load: the first one is the favourite, the second one is not, and nothing else of the product changes', async () => {
    const stockBefore = (await product(productA))['quantity'];
    await loaded({ lines: [supplierLine()] });
    assert.deepEqual(await suppliersOf(), [{ id: w.supplier, code: 'S-77', name: 'Beer 33', minQt: 0, deliveryTime: 0, deliveryTimeUnit: 'days', companyLists: [{ id: 'sl-1', price: 48, discount1: 10, discount2: 5, discount3: 0 }], favorite: true }]);
    await loaded({ supplierId: hex(w.supplier2), lines: [{ productId: hex(productA), quantity: 1 }] });
    const both = await suppliersOf();
    assert.deepEqual(both.map((entry) => [entry['id'], entry['code'], entry['name'], entry['companyLists'], entry['favorite']]), [[w.supplier, 'S-77', 'Beer 33', [{ id: 'sl-1', price: 48, discount1: 10, discount2: 5, discount3: 0 }], true], [w.supplier2, '', '', [], false]]);
    const after = await product(productA);
    assert.deepEqual([after['code'], after['name'], after['barcode'], after['availability']], ['A-1', { it: 'Birra' }, [{ value: '800', qtLoad: 24 }, { value: '801', qtLoad: 1 }], { pos: true, warehouse: true }]);
    assert.notDeepEqual(after['quantity'], stockBefore);
  });

  it('are updated when the product has the supplier: the code, the name and the price and discounts of the list used, and nothing else of the supplier', async () => {
    const other = { id: 'sl-2', price: 1, discount1: 2, discount2: 3, discount3: 4, extra: 'kept' };
    await w.db().collection('products').updateOne(
      { _id: productA },
      // The legacy wrote the id as text, the delivery time under a misspelled key, and more than one list.
      { $set: { suppliers: [{ id: hex(w.supplier2), code: 'X', name: 'Y', favorite: true }, { id: hex(w.supplier), code: 'OLD', name: 'Old name', minQt: 5, delivetyTime: 3, deliveryTimeUnit: 'days', companyLists: [other, { id: 'sl-1', price: 99, discount1: 0, discount2: 0, discount3: 0 }], favorite: false, mine: 1 }] } },
    );
    await loaded({ lines: [supplierLine({ price: 52, discount3: 7 })] });
    const [first, second] = await suppliersOf();
    assert.deepEqual(first, { id: hex(w.supplier2), code: 'X', name: 'Y', favorite: true });
    assert.deepEqual(second, { id: hex(w.supplier), code: 'S-77', name: 'Beer 33', minQt: 5, delivetyTime: 3, deliveryTimeUnit: 'days', companyLists: [other, { id: 'sl-1', price: 52, discount1: 10, discount2: 5, discount3: 7 }], favorite: false, mine: 1 });
    // A line that says nothing of the supplier, or a list the supplier has not, changes nothing (the legacy did not add the list either).
    const unchanged = await suppliersOf();
    await loaded({ lines: [{ productId: hex(productA), quantity: 1 }] });
    await loaded({ lines: [supplierLine({ supplierCode: undefined, supplierName: undefined, supplierListId: 'sl-9' })] });
    assert.deepEqual(await suppliersOf(), unchanged);
  });

  it('are set whole when the product has none to push to, and a supplier that is an object id and one that is text are the same supplier', async () => {
    await w.db().collection('products').updateOne({ _id: productA }, { $unset: { suppliers: '' } });
    await loaded({ lines: [{ productId: hex(productA), quantity: 1 }] });
    const [only] = await suppliersOf();
    assert.deepEqual([only!['id'], only!['favorite'], (await suppliersOf()).length], [w.supplier, true, 1]);
    await w.db().collection('products').updateOne({ _id: productA }, { $set: { suppliers: [{ id: w.supplier, code: 'OID', name: 'n', companyLists: 'x', favorite: true }] } });
    await loaded({ lines: [supplierLine({ supplierListId: undefined })] });
    assert.deepEqual((await suppliersOf()).map((entry) => [entry['code'], entry['companyLists']]), [['S-77', 'x']]);
  });

  it('are not given back by a cancellation, which only recomputes the costs', async () => {
    const id = await loaded({ lines: [supplierLine()] });
    await cancel(id);
    assert.equal((await suppliersOf()).length, 1);
    assert.deepEqual(await costs(productA), ZERO);
  });

  it('are left alone for a product that is gone, by the repository (the stock would have refused the load before)', async () => {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const repository = createWarehouseRepository(ctx.databases);
    const line = { code: 'c', name: 'n', listId: null, price: 1, discount1: 0, discount2: 0, discount3: 0 };
    await repository.registerSupplier(owner, access, new ObjectId(), w.supplier, line);
    assert.equal((await suppliersOf()).length, 0);
    await repository.registerSupplier(owner, access, productA, w.supplier, { ...line, code: null, name: null });
    assert.deepEqual((await suppliersOf()).map((entry) => [entry['code'], entry['name'], entry['companyLists']]), [['', '', []]]);
  });
});

describe('the reads of the costs', () => {
  it('read the products by blocks, and refuse a block that has more groups than the costs read', async () => {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const repository = createWarehouseRepository(ctx.databases);
    await loaded({ lines: [{ productId: hex(productA), quantity: 1, price: 2 }, { productId: hex(productC), quantity: 1, price: 3 }] });
    const ids = [hex(productA), hex(productC), ...Array.from({ length: 150 }, () => hex(new ObjectId()))];
    const groups = await repository.loadCostGroups(owner, access, ids);
    assert.deepEqual(groups.map((group) => [group.product, group.rows, group.quantity, group.cost]).sort(), [[hex(productA), 1, 1, 2], [hex(productC), 1, 1, 3]].sort());
    assert.deepEqual(await repository.loadCostGroups(owner, access, []), []);
    await assert.rejects(createWarehouseRepository(ctx.databases, { maxCostGroups: 1 }).loadCostGroups(owner, access, [hex(productA), hex(productC)]), /more groups than the costs read/);
  });
});
