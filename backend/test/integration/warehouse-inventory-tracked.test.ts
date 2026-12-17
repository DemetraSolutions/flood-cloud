import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { newKey, startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';

/** The inventory over lots and serial numbers (D-42, step LT4): the counts, the lines and differences per lot, and the confirmation, over a real MongoDB. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse/inventories`;
const sa = () => w.world.group(0).sa;
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;

let milk: ObjectId;
let flour: ObjectId;
let phone: ObjectId;
let plain: ObjectId;
let lotA: ObjectId;
let lotB: ObjectId;
let lotX: ObjectId;
const lotOf = (_id: ObjectId, code: string, expiry: string | null, day: number): Document => ({ _id, code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });
const stock = (value: number, lots: Record<string, number> = {}): Document => ({ [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value, min: 1, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([id, amount]) => [`__${id}`, amount])) }) } } });
const create = (extra: Document = {}) => w.call(sa(), 'POST', root(), { placeId: hex(w.place), storageId: hex(w.cashStorage), name: 'Inventario', ...extra }, { 'idempotency-key': newKey() });
const detail = (id: string) => w.call(sa(), 'GET', `${root()}/${id}`);
const put = (id: string, items: Document[]) => w.call(sa(), 'PUT', `${root()}/${id}/counts`, { counts: items });
const confirm = async (id: string, uncounted: 'keep' | 'zero' = 'keep') => w.call(sa(), 'POST', `${root()}/${id}/confirmation`, { uncounted }, { 'idempotency-key': newKey(), 'if-match': (await detail(id)).headers.get('etag')! });
const lineOf = async (id: string, productId: ObjectId): Promise<Document> => ((await w.call(sa(), 'GET', `${root()}/${id}/lines`)).body.data as Document[]).find((line) => line['productId'] === hex(productId))!;
const product = async (productId: ObjectId): Promise<Document> => (await w.db().collection('products').findOne({ _id: productId }))!;
const leaf = async (productId: ObjectId): Promise<{ value: number; lots: Record<string, number> }> => {
  const found = (((await product(productId))['quantity'] as Document)[`__${hex(w.place)}`] as Document)[`__${hex(w.cashStorage)}`] as Document;
  return { value: found['value'] as number, lots: Object.fromEntries(Object.entries((found['lots'] as Document | undefined) ?? {}).map(([key, amount]) => [key.slice(2), amount as number])) };
};
const numbers = async (productId: ObjectId): Promise<string[]> => (((await product(productId))['serials'] as Document[] | undefined) ?? []).map((entry) => entry['number'] as string).sort();
const counted = (productId: ObjectId, extra: Document): Document => ({ productId: hex(productId), ...extra });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  [milk, flour, phone, plain, lotA, lotB, lotX] = Array.from({ length: 7 }, () => new ObjectId()) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await Promise.all(['warehouse_inventories', 'warehouse_inventory_counts', 'warehouse_storage_resets'].map((name) => w.db().collection(name).deleteMany({})));
  await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': true } });
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, measureLoad: 'cs' };
  await w.db().collection('products').insertMany([
    { ...shared, _id: milk, code: 'M-1', name: { it: 'Milk' }, tracking: 'lotExpiry', lots: [lotOf(lotA, 'A', '2026-12-01', 1), lotOf(lotB, 'B', '2027-03-01', 2)], quantity: stock(10, { [hex(lotA)]: 3, [hex(lotB)]: 5 }) },
    { ...shared, _id: flour, code: 'F-1', name: { it: 'Flour' }, tracking: 'lot', lots: [lotOf(lotX, 'X', null, 3)], quantity: stock(4, { [hex(lotX)]: 4 }) },
    { ...shared, _id: phone, code: 'S-1', name: { it: 'Phone' }, tracking: 'serial', serials: [{ number: 'S1', placeId: w.place, storageId: w.cashStorage, insertDate: new Date('2026-01-01') }, { number: 'S2', placeId: w.place, storageId: w.cashStorage, insertDate: new Date('2026-01-02') }], quantity: stock(2) },
    { ...shared, _id: plain, code: 'P-1', name: { it: 'Plain' }, quantity: stock(20) },
  ]);
});

describe('the counts of tracked products', () => {
  it('saves a count by lot with the sum of the lots, and replaces it whole with the next one', async () => {
    const id = (await create()).body.data.id as string;
    const saved = await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 2 }, { newLot: { code: 'N-1', expiry: '2028-01-01' }, countedQuantity: 1.5 }], unassigned: 1 })]);
    assert.deepEqual([saved.status, saved.body.data], [200, { saved: 1, removed: 0 }]);
    const stored = (await w.db().collection('warehouse_inventory_counts').findOne({ productId: milk }))!;
    assert.equal(stored['countedQuantity'], 4.5);
    assert.equal(stored['unassigned'], 1);
    assert.deepEqual((stored['lots'] as Document[]).map((entry) => [entry['lotId']?.toString() ?? null, entry['code'], entry['countedQuantity']]), [[hex(lotA), 'A', 2], [null, 'N-1', 1.5]]);
    await put(id, [counted(milk, { countedQuantity: 7 })]);
    const plainCount = (await w.db().collection('warehouse_inventory_counts').findOne({ productId: milk }))!;
    assert.deepEqual([plainCount['countedQuantity'], 'lots' in plainCount, 'unassigned' in plainCount, 'serials' in plainCount], [7, false, false, false]);
    await put(id, [counted(milk, { countedQuantity: 0, unassigned: 0 })]);
    assert.equal((await w.db().collection('warehouse_inventory_counts').findOne({ productId: milk }))!['unassigned'], 0);
    assert.deepEqual((await put(id, [counted(milk, { countedQuantity: null })])).body.data, { saved: 0, removed: 1 });
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({}), 0);
  });

  it('counts a serial product by its numbers, and takes them away with the count', async () => {
    const id = (await create()).body.data.id as string;
    assert.equal((await put(id, [counted(phone, { serials: ['S2', 'S3'] })])).status, 200);
    const stored = (await w.db().collection('warehouse_inventory_counts').findOne({ productId: phone }))!;
    assert.deepEqual([stored['countedQuantity'], stored['serials']], [2, ['S2', 'S3']]);
    assert.equal((await put(id, [counted(phone, { countedQuantity: null })])).status, 200);
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({}), 0);
  });

  it('refuses what does not fit the product, the group or the request', async () => {
    const id = (await create()).body.data.id as string;
    const refused = async (item: Document, ...expected: Array<[string, string]>) => assert.deepEqual(failure(await put(id, [item])), invalid(...expected));
    await refused(counted(plain, { lots: [{ lotId: hex(lotA), countedQuantity: 1 }] }), ['counts.0.lots', 'notTracked']);
    await refused(counted(plain, { unassigned: 1 }), ['counts.0.unassigned', 'notTracked']);
    await refused(counted(plain, { serials: ['S1'] }), ['counts.0.serials', 'notTracked']);
    await refused(counted(milk, { serials: ['S1'] }), ['counts.0.serials', 'notTracked']);
    await refused(counted(phone, { lots: [{ lotId: hex(lotA), countedQuantity: 1 }] }), ['counts.0.lots', 'notTracked']);
    await refused(counted(phone, { countedQuantity: 2 }), ['counts.0.serials', 'serialsRequired']);
    await refused(counted(phone, { countedQuantity: 3, serials: ['S1'] }), ['counts.0.countedQuantity', 'serialQuantity']);
    await refused(counted(milk, { lots: [{ lotId: hex(new ObjectId()), countedQuantity: 1 }] }), ['counts.0.lots.0.lotId', 'lotUnknown']);
    await refused(counted(milk, { lots: [{ newLot: { code: 'a', expiry: '2028-01-01' }, countedQuantity: 1 }] }), ['counts.0.lots.0.newLot.code', 'lotCodeTaken']);
    await refused(counted(milk, { lots: [{ newLot: { code: 'Z' }, countedQuantity: 1 }] }), ['counts.0.lots.0.newLot.expiry', 'expiryRequired']);
    await refused(counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 1 }], countedQuantity: 5 }), ['counts.0.countedQuantity', 'countMismatch']);
    // Shape: a lot is either known or new, once; nothing at all, a removal with lots, serials with lots.
    await refused(counted(milk, { lots: [{ lotId: hex(lotA), newLot: { code: 'Z', expiry: '2028-01-01' }, countedQuantity: 1 }] }), ['counts.0.lots.0.lotId', 'incorrect']);
    await refused(counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 1 }, { lotId: hex(lotA), countedQuantity: 1 }] }), ['counts.0.lots.1.lotId', 'incorrect']);
    await refused(counted(milk, { lots: [{ newLot: { code: 'z', expiry: '2028-01-01' }, countedQuantity: 1 }, { newLot: { code: 'Z', expiry: '2028-01-01' }, countedQuantity: 1 }] }), ['counts.0.lots.1.newLot.code', 'incorrect']);
    await refused({ productId: hex(milk) }, ['counts.0.countedQuantity', 'incorrect']);
    await refused(counted(milk, { countedQuantity: null, unassigned: 1 }), ['counts.0.countedQuantity', 'incorrect']);
    await refused(counted(milk, { serials: ['S1'], unassigned: 1 }), ['counts.0.serials', 'incorrect']);
    assert.equal((await put(id, [counted(milk, { lots: [], countedQuantity: 1 })])).status, 422);
    // Too many lots and serial numbers in one request.
    const heavy = Array.from({ length: 11 }, () => ({ productId: hex(new ObjectId()), serials: Array.from({ length: 300 }, (_, index) => `N${String(index)}`) }));
    assert.deepEqual(failure(await put(id, heavy)), invalid(['counts', 'tooManyAllocations']));
  });

  it('allows only the total in a group that does not track', async () => {
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
    const id = (await create()).body.data.id as string;
    assert.deepEqual(failure(await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 1 }] })])), invalid(['counts.0.lots', 'notAllowed']));
    assert.deepEqual(failure(await put(id, [counted(milk, { unassigned: 1 })])), invalid(['counts.0.unassigned', 'notAllowed']));
    assert.deepEqual(failure(await put(id, [counted(phone, { serials: ['S1'] })])), invalid(['counts.0.serials', 'notAllowed']));
    assert.equal((await put(id, [counted(milk, { countedQuantity: 9 }), counted(phone, { countedQuantity: null })])).status, 200);
  });
});

describe('the lines and the differences of tracked products', () => {
  it('show each lot, the part with no lot and the serial numbers, with their stock now', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 4 }, { newLot: { code: 'N', expiry: '2028-01-01' }, countedQuantity: 1 }], unassigned: 2 }), counted(phone, { serials: ['S2', 'S3'] }), counted(plain, { countedQuantity: 20 })]);
    const milkLine = await lineOf(id, milk);
    assert.deepEqual(milkLine['tracked'], {
      tracking: 'lotExpiry',
      lots: [
        { lotId: hex(lotA), code: 'A', expiry: '2026-12-01', expected: 3, counted: 4, difference: 1 },
        { lotId: hex(lotB), code: 'B', expiry: '2027-03-01', expected: 5, counted: 0, difference: -5 },
        { lotId: null, code: 'N', expiry: '2028-01-01', expected: 0, counted: 1, difference: 1 },
      ],
      unassigned: { expected: 2, counted: 2, difference: 0 },
    });
    assert.deepEqual((await lineOf(id, phone))['tracked'], { tracking: 'serial', serials: { expectedCount: 2, counted: ['S2', 'S3'], missing: ['S1'], extra: ['S3'] } });
    assert.equal('tracked' in (await lineOf(id, plain)), false);
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    // The plain product has no difference; the milk has the same total (7 counted, 10 in stock: -3) and the phone has the same total with other numbers.
    assert.deepEqual(differences.map((row) => row['productId']).sort(), [hex(milk), hex(phone)].sort());
    assert.equal((differences.find((row) => row['productId'] === hex(phone))!['tracked'] as Document)['tracking'], 'serial');
  });

  it('lists a count whose lots differ although its total does not, and drops one with no difference at all', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 5 }, { lotId: hex(lotB), countedQuantity: 3 }], unassigned: 2 }), counted(flour, { lots: [{ lotId: hex(lotX), countedQuantity: 4 }] }), counted(phone, { serials: ['S1', 'S2'] })]);
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences?limit=1`));
    assert.deepEqual(differences.body.data.map((row: Document) => [row['productId'], row['difference']]), [[hex(milk), 0]]);
    assert.ok(differences.body.page.next === null || typeof differences.body.page.next === 'string');
    const all = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(all.map((row) => row['productId']), [hex(milk)]);
    // The counted-only filter of the lines goes with the tracked part.
    const countedLines = (await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true`)).body.data as Document[];
    assert.equal(countedLines.length, 3);
    assert.ok(countedLines.every((line) => 'tracked' in line));
  });

  it('list in the differences, with their figures, the products of a blind count whose lots or numbers differ, and list no lot that was not counted in its lines', async () => {
    const id = (await create({ blind: true })).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 5 }, { lotId: hex(lotB), countedQuantity: 3 }], unassigned: 2 }), counted(phone, { serials: ['S1', 'S2'] })]);
    const rows = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(rows.map((row) => row['productId']), [hex(milk)]);
    const tracked = rows[0]!['tracked'] as { lots: Document[] };
    assert.deepEqual(tracked.lots.map((lot) => [lot['code'], lot['expected'], lot['difference']]), [['A', 3, 2], ['B', 5, -2]]);
  });

  it('hide the stock and the differences of a blind count', async () => {
    const id = (await create({ blind: true })).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 4 }], unassigned: 0 }), counted(phone, { serials: ['S2'] })]);
    assert.deepEqual((await lineOf(id, milk))['tracked'], {
      tracking: 'lotExpiry',
      lots: [
        { lotId: hex(lotA), code: 'A', expiry: '2026-12-01', counted: 4 },
      ],
      unassigned: { counted: 0 },
    });
    assert.deepEqual((await lineOf(id, phone))['tracked'], { tracking: 'serial', serials: { counted: ['S2'] } });
  });
});

describe('the confirmation of tracked counts', () => {
  it('brings each lot, the part with no lot and the serial numbers to what was counted, and writes one record for each lot', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [
      counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 4 }, { newLot: { code: 'N', expiry: '2028-01-01' }, countedQuantity: 1.5 }], unassigned: 1 }),
      counted(phone, { serials: ['S2', 'S3'] }),
      counted(flour, { countedQuantity: 6 }),
      counted(plain, { countedQuantity: 18 }),
    ]);
    const done = await confirm(id);
    assert.equal(done.body.data.state, 'confirmed', JSON.stringify(done.body));
    const created = ((await product(milk))['lots'] as Document[]).find((entry) => entry['code'] === 'N')!;
    assert.deepEqual(await leaf(milk), { value: 6.5, lots: { [hex(lotA)]: 4, [hex(lotB)]: 0, [hex(created['_id'] as ObjectId)]: 1.5 } });
    assert.deepEqual([await numbers(phone), (await leaf(phone)).value], [['S2', 'S3'], 2]);
    // The flour was counted by its total alone: a surplus goes to the part with no lot.
    assert.deepEqual(await leaf(flour), { value: 6, lots: { [hex(lotX)]: 4 } });
    assert.equal((await leaf(plain)).value, 18);
    const movements = await w.db().collection('warehouse').find({}).toArray();
    const records = movements.flatMap((movement) => movement['records'] as Document[]);
    const milkRecords = records.filter((record) => hex(record['product']['_id'] as ObjectId) === hex(milk));
    assert.ok(milkRecords.some((record) => record['lot'] !== undefined && hex(record['lot']['id'] as ObjectId) === hex(lotA)));
    assert.ok(milkRecords.some((record) => record['lot'] !== undefined && record['lot']['code'] === 'N'));
    const phoneRecords = records.filter((record) => hex(record['product']['_id'] as ObjectId) === hex(phone));
    assert.deepEqual(phoneRecords.map((record) => [record['value'], record['serials']]).sort(), [[-1, ['S1']], [1, ['S3']]]);
    assert.ok(movements.every((movement) => hex((movement['floodCloud'] as Document)['inventory']['id'] as ObjectId) === (done.body.data.confirmation.jobId ?? hex((movement['floodCloud'] as Document)['inventory']['id'] as ObjectId))));
  });

  it('takes a shortage of the total alone from the part with no lot and then from the lots, soonest expiry first', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(milk, { countedQuantity: 4 })]);
    assert.equal((await confirm(id)).body.data.state, 'confirmed');
    // 10 in stock (A 3, B 5, none 2): 6 are taken, the part with no lot first.
    assert.deepEqual(await leaf(milk), { value: 4, lots: { [hex(lotA)]: 0, [hex(lotB)]: 4 } });
  });

  it('zeroes the lots, the part with no lot and the serial numbers of the products that were not counted, when asked', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(plain, { countedQuantity: 20 })]);
    const done = await confirm(id, 'zero');
    assert.equal(done.body.data.state, 'confirmed', JSON.stringify(done.body));
    assert.deepEqual(await leaf(milk), { value: 0, lots: { [hex(lotA)]: 0, [hex(lotB)]: 0 } });
    assert.deepEqual(await leaf(flour), { value: 0, lots: { [hex(lotX)]: 0 } });
    assert.deepEqual([await numbers(phone), (await leaf(phone)).value], [[], 0]);
  });

  it('leaves the products that were not counted as they are when it is not asked to', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(plain, { countedQuantity: 20 })]);
    assert.equal((await confirm(id)).body.data.state, 'confirmed');
    assert.deepEqual([(await leaf(milk)).value, await numbers(phone)], [10, ['S1', 'S2']]);
  });

  it('counts in the part with no lot what it cannot write, and says so: a lot deleted, a code taken, the most lots', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotB), countedQuantity: 2 }, { newLot: { code: 'Taken', expiry: '2028-01-01' }, countedQuantity: 1 }], unassigned: 0 }), counted(flour, { lots: [{ newLot: { code: 'Extra' }, countedQuantity: 3 }, { lotId: hex(lotX), countedQuantity: 1 }] })]);
    // Meanwhile: the lot B is deleted, a lot with the code of the new one appears, and the flour reaches the most lots.
    await w.db().collection('products').updateOne({ _id: milk }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.lots.__${hex(lotB)}`]: 0, [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: 5, lots: [lotOf(lotA, 'A', '2026-12-01', 1), lotOf(new ObjectId(), 'taken', '2029-01-01', 5)] } });
    await w.db().collection('products').updateOne({ _id: flour }, { $set: { lots: [lotOf(lotX, 'X', null, 3), ...Array.from({ length: 99 }, (_, index) => lotOf(new ObjectId(), `F${String(index)}`, null, 4))] } });
    const done = await confirm(id);
    assert.equal(done.body.data.state, 'confirmed', JSON.stringify(done.body));
    assert.deepEqual(done.body.data.confirmation.anomalies, { lotUnknown: 1, lotCodeTaken: 1, lotLimitReached: 1 });
    const takenLot = ((await product(milk))['lots'] as Document[]).find((entry) => entry['code'] === 'taken')!;
    const milkLeaf = await leaf(milk);
    assert.equal(milkLeaf.value, 3);
    assert.equal(milkLeaf.lots[hex(takenLot['_id'] as ObjectId)], 1);
    assert.equal((await leaf(flour)).value, 4);
  });

  it('leaves the serial numbers over the limit out and says so', async () => {
    await w.db().collection('products').updateOne(
      { _id: phone },
      { $set: { serials: [{ number: 'S1', placeId: w.place, storageId: w.cashStorage, insertDate: new Date() }, ...Array.from({ length: 299 }, (_, index) => ({ number: `O${String(index)}`, placeId: w.sisterPlace, storageId: w.sisterStorage, insertDate: new Date() }))] } },
    );
    const id = (await create()).body.data.id as string;
    await put(id, [counted(phone, { serials: ['S1', 'N1', 'N2'] })]);
    const done = await confirm(id);
    assert.equal(done.body.data.state, 'confirmed', JSON.stringify(done.body));
    assert.deepEqual(done.body.data.confirmation.anomalies, { serialLimitReached: 1 });
    assert.equal((await numbers(phone)).length, 300);
  });

  it('keeps what a confirmed inventory showed, whatever the stock does afterwards', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(milk, { lots: [{ lotId: hex(lotA), countedQuantity: 4 }, { lotId: hex(lotB), countedQuantity: 5 }], unassigned: 2 }), counted(phone, { serials: ['S2', 'S3'] })]);
    const before = await w.call(sa(), 'GET', `${root()}/${id}/lines`);
    assert.equal((await confirm(id)).body.data.state, 'confirmed');
    const after = await lineOf(id, milk);
    assert.deepEqual(after['tracked'], {
      tracking: 'lotExpiry',
      lots: [
        { lotId: hex(lotA), code: 'A', expiry: '2026-12-01', expected: 3, counted: 4, difference: 1 },
        { lotId: hex(lotB), code: 'B', expiry: '2027-03-01', expected: 5, counted: 5, difference: 0 },
      ],
      unassigned: { expected: 2, counted: 2, difference: 0 },
    });
    assert.deepEqual((await lineOf(id, phone))['tracked'], { tracking: 'serial', serials: { expectedCount: 2, counted: ['S2', 'S3'], missing: ['S1'], extra: ['S3'] } });
    assert.ok(before.status === 200);
    // A later movement changes the stock, and the confirmed session still shows the figures it applied.
    await w.db().collection('products').updateOne({ _id: milk }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.lots.__${hex(lotA)}`]: 99, [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: 150 } });
    assert.deepEqual(((await lineOf(id, milk))['tracked'] as Document)['lots'][0], { lotId: hex(lotA), code: 'A', expiry: '2026-12-01', expected: 3, counted: 4, difference: 1 });
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(differences.map((row) => row['productId']).sort(), [hex(milk), hex(phone)].sort());
  });

  it('shows the counters of the anomalies in the detail, tolerantly', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(plain, { countedQuantity: 20 })]);
    assert.equal((await confirm(id)).body.data.state, 'confirmed');
    assert.equal('anomalies' in (await detail(id)).body.data.confirmation, false);
    const set = async (anomalies: unknown) => w.db().collection('warehouse_inventories').updateOne({ _id: new ObjectId(id) }, { $set: { 'confirmation.anomalies': anomalies } });
    await set({ lotUnknown: 2, other: 'x', zero: 0, bad: Number.NaN });
    assert.deepEqual((await detail(id)).body.data.confirmation.anomalies, { lotUnknown: 2 });
    await set('text');
    assert.equal('anomalies' in (await detail(id)).body.data.confirmation, false);
    await set(null);
    assert.equal('anomalies' in (await detail(id)).body.data.confirmation, false);
  });

  it('leaves untracked products and untracked groups exactly as before', async () => {
    const id = (await create()).body.data.id as string;
    await put(id, [counted(plain, { countedQuantity: 15 })]);
    assert.equal((await confirm(id)).body.data.state, 'confirmed');
    assert.equal((await leaf(plain)).value, 15);
    assert.equal((await lineOf(id, plain))['tracked'], undefined);
  });
});
