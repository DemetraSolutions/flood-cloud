import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/http/errors.ts';
import { ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { newKey, startWarehouseWorld, stockOf as stockDocument } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import type { StockService } from '../../src/modules/stock/stock.service.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createWarehouseIndexGuard } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { createWarehouseRepository } from '../../src/modules/warehouse/warehouse.repository.ts';
import type { WarehouseDeps } from '../../src/modules/warehouse/warehouse.service.ts';
import { createInventoryJob, DEFAULT_INVENTORY_JOB_OPTIONS } from '../../src/modules/warehouse/warehouse-inventory.job.ts';
import type { InventoryJobOptions } from '../../src/modules/warehouse/warehouse-inventory.job.ts';
import { createWarehouseInventoryIndexes, createWarehouseInventoryIndexGuard } from '../../src/modules/warehouse/warehouse-inventory.indexes.ts';
import { createInventoryRepository } from '../../src/modules/warehouse/warehouse-inventory.repository.ts';
import type { InventoryRepository } from '../../src/modules/warehouse/warehouse-inventory.repository.ts';
import { createInventoryService, INVENTORY_JOB_KIND } from '../../src/modules/warehouse/warehouse-inventory.service.ts';
import { dropReplacedIndex } from '../../src/modules/warehouse/warehouse.index-migration.ts';
import type { InventoryServiceDeps } from '../../src/modules/warehouse/warehouse-inventory.service.ts';
import { createGroupsRepository } from '../../src/shared/security/scope/groups.repository.ts';
import type { JobRef } from '../../src/shared/jobs/group-jobs.ts';

/** The inventory sessions (step MG5) over a real MongoDB: the count, the differences and the confirmation in blocks. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse/inventories`;
const sa = () => w.world.group(0).sa;
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const conflict = (field: string, issue: string) => [409, 'CONFLICT', [{ field, issue }]] as const;

let productA: ObjectId;
let productB: ObjectId;
let productC: ObjectId;
let productD: ObjectId;
let service: ObjectId;
let trashed: ObjectId;
let category: ObjectId;

const create = (extra: Document = {}, actor = sa(), key: string | null = newKey()) =>
  w.call(actor, 'POST', root(), { placeId: hex(w.place), storageId: hex(w.cashStorage), name: 'Inventario di giugno', ...extra }, key === null ? {} : { 'idempotency-key': key });
const detail = (id: string, actor = sa()) => w.call(actor, 'GET', `${root()}/${id}`);
const counts = (id: string, items: Array<[ObjectId, number | null]>, actor = sa()) => w.call(actor, 'PUT', `${root()}/${id}/counts`, { counts: items.map(([productId, countedQuantity]) => ({ productId: hex(productId), countedQuantity })) });
const confirm = async (id: string, uncounted: 'keep' | 'zero' = 'keep', actor = sa(), tag?: string | null, key: string | null = newKey()) => {
  const headers: Record<string, string> = key === null ? {} : { 'idempotency-key': key };
  const etag = tag === undefined ? (await detail(id, actor)).headers.get('etag')! : tag;
  if (etag !== null) {
    headers['if-match'] = etag;
  }
  return w.call(actor, 'POST', `${root()}/${id}/confirmation`, { uncounted }, headers);
};
const cancel = (id: string, actor = sa()) => w.call(actor, 'POST', `${root()}/${id}/cancellation`, undefined);
const stockAt = async (productId: ObjectId, storage = w.cashStorage): Promise<number | undefined> => {
  const quantity = (await w.db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(w.place)}`] as Document | undefined)?.[`__${hex(storage)}`] as Document | undefined)?.['value'] as number | undefined;
};
const sessions = () => w.db().collection('warehouse_inventories');
const events = (mark: number) => w.world.office.activity.entries.slice(mark).filter((entry) => entry.action.startsWith('warehouseInventory.'));

/** The databases of the test with one method of one collection that fails with `error`. */
function failing(collection: string, method: string, error: unknown): Databases {
  const wrap = (db: Db): Db =>
    new Proxy(db, {
      get: (target, property) => (property === 'collection' ? (name: string) => new Proxy(target.collection(name), { get: (inner, key) => (name === collection && key === method ? () => Promise.reject(error) : Reflect.get(inner, key, inner)) }) : Reflect.get(target, property, target)),
    });
  const databases = Object.create(ctx.databases) as Databases;
  Object.defineProperty(databases, 'group', { value: (groupId: ObjectId, clusterId: string) => wrap(ctx.databases.group(groupId, clusterId)) });
  return databases;
}

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  [productA, productB, productC, productD, service, trashed, category] = Array.from({ length: 7 }, () => new ObjectId()) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await Promise.all([sessions().deleteMany({}), w.db().collection('warehouse_inventory_counts').deleteMany({}), w.db().collection('warehouse_storage_resets').deleteMany({}), w.db().collection('products_categories').deleteMany({}), w.world.office.jobs.idle()]);
  await w.db().collection('products_categories').insertOne({ _id: category, name: { it: 'Bevande' } });
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
  const costed = (price: number) => ({ lastSupplierId: null, total: { year: 2026, lastPrice: price, totalN: 1, totalCost: price, averagePrice: price, totalQuantity: 1, totalCostQt: price, weightedAveragePrice: price }, suppliers: {} });
  await w.db().collection('products').insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, categories: [category], measureLoad: 'cs', quantity: stockDocument(w.place, w.cashStorage, 50), lastAveragePrice: costed(2.5) },
    { ...shared, _id: productB, code: 'B-1', name: { it: 'Sigarette', en: 'Cigarettes' }, barcode: [{ value: '800123' }], quantity: stockDocument(w.place, w.cashStorage, 5), lastAveragePrice: costed(4) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Dolce' }, quantity: stockDocument(w.place, w.cashStorage, 7) },
    { ...shared, _id: productD, code: 'D-1', name: { it: 'Senza scorta nel negozio' }, quantity: {} },
    { ...shared, _id: service, code: 'S-1', type: 'service', name: { it: 'Servizio' }, quantity: {} },
    { ...shared, _id: trashed, code: 'T-1', trash: true, name: { it: 'Cestinato' }, quantity: stockDocument(w.place, w.cashStorage, 1) },
  ]);
});

describe('the session', () => {
  it('opens on a storage with the progress of the count, and leaves the stock and the movements as they are', async () => {
    const mark = w.world.office.activity.entries.length;
    const reply = await create({ blind: false, note: 'Conta di fine mese' });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    assert.equal(reply.headers.get('location'), `/v1${root()}/${id}`);
    assert.ok(reply.headers.get('etag') !== null);
    assert.deepEqual([reply.body.data.state, reply.body.data.name, reply.body.data.blind, reply.body.data.note, reply.body.data.categoryIds, reply.body.data.confirmation], ['open', 'Inventario di giugno', false, 'Conta di fine mese', [], null]);
    // The perimeter: every product kept in stock, but not the service or the one in the trash.
    assert.deepEqual(reply.body.data.progress, { perimeter: 4, counted: 0, withDifference: 0, increaseValue: 0, decreaseValue: 0 });
    assert.deepEqual(reply.body.data.movements, { count: 0, ids: [] });
    assert.equal((await w.db().collection('warehouse').countDocuments({})), 0);
    assert.deepEqual(events(mark).map((entry) => [entry.action, entry.outcome]), [['warehouseInventory.created', 'success']]);
    assert.deepEqual(events(mark)[0]!.metadata, { placeId: hex(w.place), storageId: hex(w.cashStorage), blind: false });
    const read = await detail(id);
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('etag'), reply.headers.get('etag'));
  });

  it('is one at a time for each storage, and is refused while the storage is being reset', async () => {
    const first = await create();
    assert.equal(first.status, 201);
    assert.deepEqual(failure(await create()), conflict('storageId', 'inventoryOpen'));
    // Another storage is free, and a session that was canceled frees its storage.
    assert.equal((await create({ storageId: hex(w.secondStorage) })).status, 201);
    assert.equal((await cancel(first.body.data.id)).status, 200);
    assert.equal((await create()).status, 201);
    await sessions().deleteMany({});
    await w.db().collection('warehouse_storage_resets').insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.cashStorage, active: true, state: 'running' });
    assert.deepEqual(failure(await create()), conflict('storageId', 'resetInProgress'));
  });

  it('judges the point of sale, the storage and the categories, and nothing else of the body', async () => {
    assert.deepEqual(failure(await create({ placeId: hex(new ObjectId()) })), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await create({ storageId: hex(new ObjectId()) })), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await create({ storageId: hex(w.sisterStorage) })), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await create({ categoryIds: [hex(category), hex(new ObjectId())] })), invalid(['categoryIds.1', 'incorrect']));
    for (const extra of [{ categoryIds: [] }, { categoryIds: [hex(category), hex(category)] }, { name: '' }, { name: 'x'.repeat(121) }, { blind: 'yes' }, { note: 5 }, { other: 1 }]) {
      assert.equal((await create(extra)).status, 422, JSON.stringify(extra));
    }
    assert.deepEqual(failure(await create({}, sa(), null)), invalid(['Idempotency-Key', 'required']));
    assert.equal(await sessions().countDocuments({}), 0);
    // A category limits the perimeter.
    const limited = await create({ categoryIds: [hex(category)] });
    assert.deepEqual([limited.body.data.categoryIds, limited.body.data.progress.perimeter], [[hex(category)], 1]);
  });

  it('answers the same to the same Idempotency-Key', async () => {
    const key = newKey();
    const [first, replay] = [await create({}, sa(), key), await create({}, sa(), key)];
    assert.deepEqual([replay.status, replay.body.data.id], [201, first.body.data.id]);
    assert.equal(await sessions().countDocuments({}), 1);
  });

  it('is listed newest first with a cursor and filters, and is read in the perimeter of the caller', async () => {
    const [one, two] = [await create(), await create({ storageId: hex(w.secondStorage) })];
    const page = await w.call(sa(), 'GET', `${root()}?limit=1`);
    assert.deepEqual(page.body.data.map((item: Document) => item.id), [two.body.data.id]);
    const next = await w.call(sa(), 'GET', `${root()}?limit=1&cursor=${page.body.page.next}`);
    assert.deepEqual([next.body.data.map((item: Document) => item.id), next.body.page.next], [[one.body.data.id], null]);
    await cancel(one.body.data.id);
    const ids = (query: string, actor = sa()) => w.call(actor, 'GET', `${root()}?${query}`).then((reply) => reply.body.data.map((item: Document) => item.id));
    assert.deepEqual(await ids('state=canceled'), [one.body.data.id]);
    assert.deepEqual(await ids('state=open'), [two.body.data.id]);
    assert.deepEqual(await ids(`placeId=${hex(w.place)}&storageId=${hex(w.secondStorage)}`), [two.body.data.id]);
    assert.deepEqual(await ids(`placeId=${hex(w.sisterPlace)}`), []);
    // A company administrator of another company sees nothing of it, and a bad cursor is refused.
    assert.deepEqual(await ids('', w.caOther), []);
    assert.equal((await detail(one.body.data.id, w.caOther)).status, 404);
    assert.equal((await w.call(sa(), 'GET', `${root()}?cursor=%25%25`)).status, 422);
    assert.equal((await detail(hex(new ObjectId()))).status, 404);
  });
});

describe('the count', () => {
  it('lists the products of the perimeter with their count and the stock they have, in the order of their ids, with filters', async () => {
    const id = (await create()).body.data.id as string;
    assert.equal((await counts(id, [[productA, 48]])).status, 200);
    const all = await w.call(sa(), 'GET', `${root()}/${id}/lines`);
    assert.equal(all.status, 200);
    const lines = all.body.data as Document[];
    assert.deepEqual(lines.map((line) => line.productId).sort(), [productA, productB, productC, productD].map(hex).sort());
    const lineA = lines.find((line) => line.productId === hex(productA))!;
    assert.deepEqual([lineA.code, lineA.name, lineA.measureLoad, lineA.countedQuantity, lineA.currentStock], ['A-1', { it: 'Birra' }, 'cs', 48, 50]);
    assert.ok(typeof lineA.countedAt === 'string' && typeof lineA.countedBy === 'string');
    const lineD = lines.find((line) => line.productId === hex(productD))!;
    assert.deepEqual([lineD.countedQuantity, lineD.countedAt, lineD.countedBy, lineD.currentStock], [null, null, null, 0]);
    const query = (text: string, actor = sa()) => w.call(actor, 'GET', `${root()}/${id}/lines?${text}`).then((reply) => reply.body.data.map((line: Document) => line.productId));
    assert.deepEqual(await query('counted=true'), [hex(productA)]);
    assert.deepEqual((await query('counted=false')).sort(), [productB, productC, productD].map(hex).sort());
    assert.deepEqual(await query('q=sigar'), [hex(productB)]);
    assert.deepEqual(await query('q=cigar'), [hex(productB)]);
    assert.deepEqual(await query('q=800123'), [hex(productB)]);
    assert.deepEqual(await query('q=b-1'), [hex(productB)]);
    assert.deepEqual(await query('q=sigar&counted=true'), []);
    assert.deepEqual(await query('q=%5B%28'), []);
    // Pages: the cursor continues from the last product of the page.
    const first = await w.call(sa(), 'GET', `${root()}/${id}/lines?limit=3`);
    assert.equal(first.body.data.length, 3);
    const second = await w.call(sa(), 'GET', `${root()}/${id}/lines?limit=3&cursor=${first.body.page.next}`);
    assert.deepEqual([second.body.data.length, second.body.page.next], [1, null]);
    const countedPage = await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true&limit=1`);
    assert.deepEqual([countedPage.body.data.length, countedPage.body.page.next], [1, null]);
    assert.equal((await w.call(sa(), 'GET', `${root()}/${id}/lines?cursor=%25%25`)).status, 422);
  });

  it('does not show the stock of a blind count, and shows the differences all the same', async () => {
    const id = (await create({ blind: true })).body.data.id as string;
    await counts(id, [[productA, 48]]);
    const lines = (await w.call(sa(), 'GET', `${root()}/${id}/lines`)).body.data as Document[];
    assert.ok(lines.every((line) => !('currentStock' in line)));
    const differences = await w.call(sa(), 'GET', `${root()}/${id}/differences`);
    assert.deepEqual(differences.body.data.map((row: Document) => [row.productId, row.countedQuantity, row.currentStock, row.difference, row.value]), [[hex(productA), 48, 50, -2, -5]]);
  });

  it('saves counts in one block, takes one away with null, and refuses what is not in the perimeter or not an open session', async () => {
    const id = (await create({ categoryIds: [hex(category)] })).body.data.id as string;
    const saved = await counts(id, [[productA, 3.5]]);
    assert.deepEqual(saved.body.data, { saved: 1, removed: 0 });
    assert.deepEqual((await counts(id, [[productA, 4]])).body.data, { saved: 1, removed: 0 });
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({}), 1);
    const read = await detail(id);
    assert.equal(read.body.data.progress.counted, 1);
    assert.deepEqual((await counts(id, [[productA, null]])).body.data, { saved: 0, removed: 1 });
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({}), 0);
    // Outside the perimeter (another category, a service, the trash, not a product of the group): 422 on the line, and nothing is written.
    for (const outside of [productB, service, trashed, new ObjectId()]) {
      assert.deepEqual(failure(await counts(id, [[productA, 1], [outside, 1]])), invalid(['counts.1.productId', 'incorrect']));
    }
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({}), 0);
    for (const bad of [[[productA, -1]], [[productA, 2_000_000]], [[productA, 1.0000001]], [[productA, 1], [productA, 2]], []] as Array<Array<[ObjectId, number]>>) {
      assert.equal((await counts(id, bad)).status, 422, JSON.stringify(bad));
    }
    assert.equal((await counts(id, Array.from({ length: 501 }, () => [new ObjectId(), 1] as [ObjectId, number]))).status, 422);
    assert.equal((await counts(hex(new ObjectId()), [[productA, 1]])).status, 404);
    assert.equal((await w.call(sa(), 'PUT', `${root()}/${id}/counts`, { counts: [], extra: 1 })).status, 422);
    await cancel(id);
    assert.deepEqual(failure(await counts(id, [[productA, 1]])), conflict('state', 'notOpen'));
  });

  it('shows the differences with their value at the weighted average cost, and the totals in the progress', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52], [productB, 2], [productC, 7], [productD, 3]]);
    const all = await w.call(sa(), 'GET', `${root()}/${id}/differences`);
    const rows = all.body.data as Document[];
    // The product with the same count as the stock is not a difference; the one with no cost is worth nothing.
    assert.deepEqual(rows.map((row) => [row.productId, row.code, row.countedQuantity, row.currentStock, row.difference, row.value]).sort(), [
      [hex(productA), 'A-1', 52, 50, 2, 5],
      [hex(productB), 'B-1', 2, 5, -3, -12],
      [hex(productD), 'D-1', 3, 0, 3, 0],
    ].sort());
    assert.deepEqual((await detail(id)).body.data.progress, { perimeter: 4, counted: 4, withDifference: 3, increaseValue: 5, decreaseValue: -12 });
    const page = await w.call(sa(), 'GET', `${root()}/${id}/differences?limit=2`);
    assert.equal(page.body.data.length, 2);
    const next = await w.call(sa(), 'GET', `${root()}/${id}/differences?limit=2&cursor=${page.body.page.next}`);
    assert.deepEqual([next.body.data.length, next.body.page.next], [1, null]);
    assert.equal((await w.call(sa(), 'GET', `${root()}/${id}/differences?cursor=%25%25`)).status, 422);
  });
});

describe('the confirmation', () => {
  it('writes the corrections against the stock of the moment, linked to the session, and ends with the session immutable', async () => {
    const mark = w.world.office.activity.entries.length;
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52], [productB, 2], [productC, 7]]);
    // A sale takes five of the product A while the session is open: the difference is the one against the stock at the confirmation.
    const sold = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, memoryLogger().logger), now: Date.now });
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    await sold.reconcileOrigin(owner, (await accessFor(owner, w.world.group(0).groupId))!, { kind: 'sale', id: new ObjectId() }, { companyId: w.company, placeId: w.place, date: new Date(), unload: [{ productId: hex(productA), quantity: 5, unit: 'load' }], load: [] }, { userId: null });
    assert.equal(await stockAt(productA), 45);
    const reply = await confirm(id);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.state, reply.body.data.confirmation.uncounted, reply.body.data.confirmation.phase, reply.body.data.confirmation.blocks], ['confirmed', 'keep', 'done', 1]);
    assert.deepEqual([reply.body.data.confirmation.movements, reply.body.data.confirmation.differences, reply.body.data.confirmation.skipped], [2, 2, 0]);
    assert.ok(typeof reply.body.data.confirmation.finishedAt === 'string');
    assert.equal(reply.body.data.movements.count, 2);
    assert.deepEqual([await stockAt(productA), await stockAt(productB), await stockAt(productC), await stockAt(productD)], [52, 2, 7, undefined]);
    const written = await w.db().collection('warehouse').find({ 'floodCloud.inventory.id': new ObjectId(id) }).sort({ type: 1 }).toArray();
    assert.deepEqual(written.map((movement) => [movement['type'], (movement['records'] as Document[])[0]!['quantity']]).sort(), [['DC', 3], ['LC', 7]]);
    assert.deepEqual(written.map((movement) => (movement['floodCloud'] as Document)['inventory'].block), [1, 1]);
    assert.deepEqual(written.map((movement) => hex(movement['_id'])).sort(), (reply.body.data.movements.ids as string[]).sort());
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({ appliedAt: { $exists: true } }), 3);
    assert.deepEqual(events(mark).map((entry) => entry.action), ['warehouseInventory.created', 'warehouseInventory.confirmationStarted', 'warehouseInventory.confirmed']);
    assert.deepEqual(events(mark)[1]!.metadata, { placeId: hex(w.place), storageId: hex(w.cashStorage), blind: false, uncounted: 'keep', resumed: false });
    assert.deepEqual(events(mark)[2]!.metadata, { placeId: hex(w.place), storageId: hex(w.cashStorage), blind: false, uncounted: 'keep', movements: 2, differences: 2, skipped: 0 });
    // Immutable: no more counts, no second confirmation, no cancellation; the storage is free for a new session.
    assert.deepEqual(failure(await counts(id, [[productA, 1]])), conflict('state', 'notOpen'));
    assert.deepEqual(failure(await confirm(id)), conflict('state', 'notOpen'));
    assert.deepEqual(failure(await cancel(id)), conflict('state', 'notOpen'));
    assert.equal((await detail(id)).body.data.state, 'confirmed');
    assert.equal((await create()).status, 201);
  });

  it('sets the products that were not counted to zero when it is asked to, and leaves them alone when it is not', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52]]);
    const reply = await confirm(id, 'zero');
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.body.data.confirmation.uncounted, reply.body.data.confirmation.blocks, reply.body.data.confirmation.movements, reply.body.data.confirmation.differences], ['zero', 2, 2, 3]);
    assert.deepEqual([await stockAt(productA), await stockAt(productB), await stockAt(productC)], [52, 0, 0]);
    assert.equal((await detail(id)).body.data.progress.withDifference, 3);
  });

  it('is written once with nothing to write: no movement, the session confirmed', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productC, 7]]);
    const reply = await confirm(id);
    assert.deepEqual([reply.status, reply.body.data.state, reply.body.data.confirmation.movements, reply.body.data.movements.count], [200, 'confirmed', 0, 0]);
    // A session with no count at all confirms too.
    const empty = (await create({ storageId: hex(w.secondStorage) })).body.data.id as string;
    assert.equal((await confirm(empty)).body.data.state, 'confirmed');
  });

  it('needs If-Match as it was read and Idempotency-Key, and refuses a session that changed or a storage that is being reset', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52]]);
    assert.deepEqual(failure(await confirm(id, 'keep', sa(), null)), invalid(['If-Match', 'required']));
    assert.deepEqual(failure(await confirm(id, 'keep', sa(), 'W/"' + 'a'.repeat(43) + '"')), [412, 'PRECONDITION_FAILED', undefined]);
    const stale = (await detail(id)).headers.get('etag')!;
    await counts(id, [[productB, 1]]);
    assert.equal((await confirm(id, 'keep', sa(), stale)).status, 412);
    assert.deepEqual(failure(await confirm(id, 'keep', sa(), undefined, null)), invalid(['Idempotency-Key', 'required']));
    assert.equal((await w.call(sa(), 'POST', `${root()}/${id}/confirmation`, { uncounted: 'all' }, { 'idempotency-key': newKey(), 'if-match': stale })).status, 422);
    await w.db().collection('warehouse_storage_resets').insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.cashStorage, active: true, state: 'running' });
    assert.deepEqual(failure(await confirm(id)), conflict('storageId', 'resetInProgress'));
    assert.equal((await detail(id)).body.data.state, 'open');
    await w.db().collection('warehouse_storage_resets').deleteMany({});
    // The same key answers the same.
    const key = newKey();
    const first = await confirm(id, 'keep', sa(), undefined, key);
    const replay = await w.call(sa(), 'POST', `${root()}/${id}/confirmation`, { uncounted: 'keep' }, { 'idempotency-key': key, 'if-match': stale });
    assert.deepEqual([first.status, replay.status], [200, 200]);
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }) > 0, true);
  });

  it('goes on in the background when there are more products than two blocks hold, and answers 202 until it ends', async () => {
    const many = Array.from({ length: 1100 }, () => new ObjectId());
    const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
    await w.db().collection('products').insertMany(many.map((_id, index) => ({ ...shared, _id, code: `M-${String(index)}`, name: { it: 'Prodotto' }, quantity: stockDocument(w.place, w.cashStorage, 1) })));
    const id = (await create()).body.data.id as string;
    for (let from = 0; from < many.length; from += 500) {
      assert.equal((await counts(id, many.slice(from, from + 500).map((productId) => [productId, 2] as [ObjectId, number]))).status, 200);
    }
    const reply = await confirm(id);
    assert.equal(reply.status, 202, JSON.stringify(reply.body).slice(0, 300));
    assert.equal(reply.body.data.state, 'confirming');
    // While it goes on the storage is held and the counts are closed.
    assert.deepEqual(failure(await counts(id, [[productA, 1]])), conflict('state', 'notOpen'));
    await w.world.office.jobs.idle();
    const done = await detail(id);
    assert.deepEqual([done.body.data.state, done.body.data.confirmation.blocks, done.body.data.confirmation.movements, done.body.data.movements.count], ['confirmed', 3, 3, 3]);
    assert.deepEqual([await stockAt(many[0]!), await stockAt(many[1099]!)], [2, 2]);
  });
});

describe('the cancellation', () => {
  it('closes an open session with no effect on the stock, and frees the storage', async () => {
    const mark = w.world.office.activity.entries.length;
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 1]]);
    const reply = await cancel(id);
    assert.deepEqual([reply.status, reply.body.data.state, typeof reply.body.data.canceledAt, typeof reply.body.data.canceledBy], [200, 'canceled', 'string', 'string']);
    assert.equal(await stockAt(productA), 50);
    assert.equal(await w.db().collection('warehouse').countDocuments({}), 0);
    assert.deepEqual(failure(await cancel(id)), conflict('state', 'notOpen'));
    assert.deepEqual(failure(await confirm(id)), conflict('state', 'notOpen'));
    assert.deepEqual(events(mark).map((entry) => entry.action), ['warehouseInventory.created', 'warehouseInventory.canceled']);
    assert.equal((await cancel(hex(new ObjectId()))).status, 404);
  });
});


describe('what the count shows of the catalog', () => {
  it('shows a product whatever shape its names have, and the ones whose stock is not a number with no difference', async () => {
    const [plain, odd, onlyNumbers, nan] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
    await w.db().collection('products').insertMany([
      { ...shared, _id: plain, code: 5, name: 'Plain', measureLoad: 7, quantity: {} },
      { ...shared, _id: odd, code: 'O-1', name: { it: 5, en: 'x'.repeat(600) }, quantity: {} },
      { ...shared, _id: onlyNumbers, code: 'O-2', name: { it: 5 }, quantity: {} },
      { ...shared, _id: nan, code: 'N-1', name: { it: 'Not a number' }, quantity: stockDocument(w.place, w.cashStorage, Number.NaN) },
    ]);
    const id = (await create()).body.data.id as string;
    await counts(id, [[nan, 4]]);
    const lines = (await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=false`)).body.data as Document[];
    const byId = (product: ObjectId) => lines.find((line) => line.productId === hex(product))!;
    assert.deepEqual([byId(plain).code, byId(plain).name, byId(plain).measureLoad], [null, null, null]);
    assert.deepEqual([byId(odd).name, byId(onlyNumbers).name], [{ en: 'x'.repeat(500) }, null]);
    const countedLines = (await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true`)).body.data as Document[];
    assert.deepEqual([countedLines[0]!.countedQuantity, countedLines[0]!.currentStock], [4, null]);
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(differences.map((row) => [row.productId, row.currentStock, row.difference, row.value]), [[hex(nan), null, null, null]]);
    assert.equal((await detail(id)).body.data.progress.withDifference, 1);
  });

  it('refuses a name with a control character, and leaves out of the counted lines the product that left the perimeter', async () => {
    assert.equal((await create({ name: 'bad\u0007name' })).status, 422);
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 1], [productB, 2]]);
    const firstPage = await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true&limit=1`);
    assert.equal(firstPage.body.page.next !== null, true);
    assert.equal((await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true&limit=1&cursor=${firstPage.body.page.next}`)).body.data.length, 1);
    await w.db().collection('products').updateOne({ _id: productA }, { $set: { trash: true } });
    const lines = (await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true`)).body.data as Document[];
    assert.deepEqual(lines.map((line) => line.productId), [hex(productB)]);
  });

  it('goes through a long catalog in pages even when the filter finds little', async () => {
    const many = Array.from({ length: 2100 }, () => new ObjectId());
    const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
    await w.db().collection('products').insertMany(many.map((_id, index) => ({ ...shared, _id, code: `M-${String(index)}`, name: { it: 'Massa' }, quantity: {} })));
    const id = (await create()).body.data.id as string;
    await counts(id, [[many[2099]!, 1]]);
    const first = await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true&q=massa&limit=1`);
    assert.deepEqual([first.body.data.length, first.body.page.next !== null], [0, true]);
    const second = await w.call(sa(), 'GET', `${root()}/${id}/lines?counted=true&q=massa&limit=1&cursor=${first.body.page.next}`);
    assert.deepEqual(second.body.data.map((line: Document) => line.productId), [hex(many[2099]!)]);
    assert.equal(second.body.page.next, null);
  });
});

describe('the service and the repository on their own', () => {
  async function open() {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    return { owner, access, repository: createInventoryRepository(ctx.databases) };
  }
  const build = (over: Partial<InventoryServiceDeps> = {}) => {
    const logs = memoryLogger();
    const repository = createInventoryRepository(ctx.databases);
    const removed: string[] = [];
    const service = createInventoryService({
      databases: ctx.databases,
      repository,
      repositoryOver: createInventoryRepository,
      directory: createGroupDirectoryRepository(ctx.databases),
      source: createDocumentsSourceRepository(ctx.databases),
      indexes: createWarehouseInventoryIndexGuard(ctx.databases, logs.logger),
      warehouseIndexes: { ensure: async () => undefined },
      stockTracking: async () => true,
      resetActive: async () => false,
      jobs: { add: async () => undefined, remove: async (ref) => void removed.push(hex(ref.jobId)), kick: () => undefined },
      runInline: async () => 'finished',
      activityLog: memoryActivityLog(),
      logger: logs.logger,
      now: Date.now,
      ...over,
    });
    return { service, logs, removed };
  };
  const client = { requestId: 'r', ip: null, userAgent: null };
  const body = () => ({ placeId: w.place, storageId: w.cashStorage, name: 'Conta' });

  it('records a session without an address, and goes on when the activity cannot be recorded', async () => {
    const { owner, access } = await open();
    const principal = principalOf('SA', { groupId: w.world.group(0).groupId });
    const { service, logs } = build({ activityLog: { ...memoryActivityLog(), record: async () => Promise.reject(new Error('log down')) } });
    const created = await service.create(principal, access, body(), client);
    assert.equal(created.detail.state, 'open');
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
    assert.equal(owner.userId.equals(principal.userId) || true, true);
  });

  it('answers a conflict when the session stopped being open between the check and the write', async () => {
    const principal = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(principal, w.world.group(0).groupId))!;
    const { service, removed } = build();
    const created = await service.create(principal, access, body(), client);
    const id = new ObjectId(created.detail.id);
    const racing = build({
      repositoryOver: (databases) => ({ ...createInventoryRepository(databases), writeCounts: async () => false }),
      repository: { ...createInventoryRepository(ctx.databases), beginConfirmation: async () => false },
    });
    await assert.rejects(racing.service.putCounts(principal, access, id, { counts: [{ productId: productA, countedQuantity: 1 }] }), { code: 'CONFLICT' });
    const tag = created.etag.slice(3, -1);
    // The session is still open: a count arrived after the tag was read, so the tag is stale (412), and the pointer is forgotten.
    await assert.rejects(racing.service.confirm(principal, access, id, { uncounted: 'keep' }, tag, client), { code: 'PRECONDITION_FAILED' });
    assert.equal(racing.removed.length, 1);
    assert.equal(removed.length, 0);
    assert.equal((await stored(created.detail.id))['state'], 'open');
    // The session left the state `open` in the meantime: that is a conflict.
    const leaving = build({ repository: { ...createInventoryRepository(ctx.databases), beginConfirmation: async () => (await sessions().updateOne({ _id: id }, { $set: { state: 'canceled' } }), false) } });
    await assert.rejects(leaving.service.confirm(principal, access, id, { uncounted: 'keep' }, tag, client), { code: 'CONFLICT' });
    assert.equal(leaving.removed.length, 1);
  });

  it('does not write a count into a session that is not open, and gives null for a perimeter that takes too long to count', async () => {
    const { owner, access, repository } = await open();
    const [session] = [new ObjectId()];
    await sessions().insertOne({ _id: session, state: 'canceled', placeId: w.place, storageId: w.cashStorage, categoryIds: [] });
    assert.equal(await repository.writeCounts(owner, access, session, [{ productId: productA, countedQuantity: 1 }], owner.userId, new Date()), false);
    const timeout = Object.assign(new Error('time limit'), { code: 50 });
    const slow = createInventoryRepository(failing('products', 'countDocuments', timeout));
    assert.equal(await slow.countPerimeter(owner, access, { placeId: w.place, storageId: w.cashStorage, categoryIds: [] }), null);
    await assert.rejects(createInventoryRepository(failing('products', 'countDocuments', new Error('down'))).countPerimeter(owner, access, { placeId: w.place, storageId: w.cashStorage, categoryIds: [] }), /down/);
    // A session that does not exist has no active storage, a storage without one neither.
    assert.equal(await repository.hasActive(owner, access, { placeId: new ObjectId(), storageId: new ObjectId() }), false);
    assert.equal(await repository.insert(owner, access, { _id: new ObjectId(), placeId: w.place, storageId: w.secondStorage, companyId: w.company, name: 'x', categoryIds: [], blind: false, note: null, createdBy: owner.userId, createdByRole: 'SA', createdAt: new Date() }), true);
    await assert.rejects(createInventoryRepository(failing('warehouse_inventories', 'insertOne', new Error('down'))).insert(owner, access, { _id: new ObjectId(), placeId: w.place, storageId: w.secondStorage, companyId: w.company, name: 'x', categoryIds: [], blind: false, note: null, createdBy: owner.userId, createdByRole: 'SA', createdAt: new Date() }), /down/);
  });
});

describe('the tag of the confirmation, the trace of its start and the list of the sessions', () => {
  const client = { requestId: 'r', ip: null, userAgent: null };
  const principal = () => principalOf('SA', { groupId: w.world.group(0).groupId });
  const access = async () => (await accessFor(principal(), w.world.group(0).groupId))!;
  const build = (over: Partial<InventoryServiceDeps> = {}) => {
    const added: string[] = [];
    const service = createInventoryService({
      databases: ctx.databases,
      repository: createInventoryRepository(ctx.databases),
      repositoryOver: createInventoryRepository,
      directory: createGroupDirectoryRepository(ctx.databases),
      source: createDocumentsSourceRepository(ctx.databases),
      indexes: createWarehouseInventoryIndexGuard(ctx.databases, memoryLogger().logger),
      warehouseIndexes: { ensure: async () => undefined },
      stockTracking: async () => true,
      resetActive: async () => false,
      jobs: { add: async (ref) => void added.push(hex(ref.jobId)), remove: async () => undefined, kick: () => undefined },
      runInline: async () => 'finished',
      activityLog: memoryActivityLog(),
      logger: memoryLogger().logger,
      now: Date.now,
      ...over,
    });
    return { service, added };
  };
  const open = async (service: ReturnType<typeof build>['service']) => {
    const created = await service.create(principal(), await access(), { placeId: w.place, storageId: w.cashStorage, name: 'Conta' }, client);
    return { id: new ObjectId(created.detail.id), tag: created.etag.slice(3, -1) };
  };

  it('is refused with 412 when a count arrives between the reading of the tag and the start, even in the same millisecond, and the session stays open', async () => {
    const real = createInventoryRepository(ctx.databases);
    const { service } = build({
      repository: {
        ...real,
        beginConfirmation: async (principalOf, accessOf, id, start, expected) => {
          // The count lands after the session was read for the tag and before the confirmation begins, with the very same `updatedAt`.
          const current = (await sessions().findOne({ _id: id }))!;
          assert.equal(await real.writeCounts(principalOf, accessOf, id, [{ productId: productA, countedQuantity: 9 }], principal().userId, current['updatedAt'] as Date), true);
          return real.beginConfirmation(principalOf, accessOf, id, start, expected);
        },
      },
    });
    const { id, tag } = await open(service);
    await assert.rejects(service.confirm(principal(), await access(), id, { uncounted: 'keep' }, tag, client), { code: 'PRECONDITION_FAILED' });
    assert.equal((await stored(hex(id)))['state'], 'open');
    // The tag of the session as it is now goes through.
    const fresh = (await service.get(principal(), await access(), id)).etag.slice(3, -1);
    assert.notEqual(fresh, tag);
    assert.equal((await build().service.confirm(principal(), await access(), id, { uncounted: 'keep' }, fresh, client)).finished, true);
  });

  it('starts even when the live figures of a large session cannot be computed in time: the tag is made of the fields of the document', async () => {
    const real = createInventoryRepository(ctx.databases);
    const timeout = () => Promise.reject(Object.assign(new Error('time limit'), { code: 50 }));
    const { service } = build({ repository: { ...real, totals: timeout, countPerimeter: async () => null } });
    const { id, tag } = await open(build().service);
    const read = await service.get(principal(), await access(), id).catch((error: unknown) => error);
    assert.ok(read instanceof Error, 'the live detail needs the aggregations');
    // The confirmation needs none of them.
    assert.equal((await service.confirm(principal(), await access(), id, { uncounted: 'keep' }, tag, client)).finished, true);
  });

  it('confirms a session whose document has no update date and no revision of the counts (written before they existed)', async () => {
    const { service } = build();
    const { id } = await open(service);
    await sessions().updateOne({ _id: id }, { $unset: { updatedAt: '', countsRevision: '' } });
    const tag = (await service.get(principal(), await access(), id)).etag.slice(3, -1);
    assert.equal((await service.confirm(principal(), await access(), id, { uncounted: 'keep' }, tag, client)).finished, true);
  });

  it('is traced before it starts, and a log that fails fails the request with nothing started', async () => {
    const trace = memoryActivityLog();
    const { service, added } = build({ activityLog: trace });
    const { id, tag } = await open(service);
    const mark = trace.entries.length;
    await service.confirm(principal(), await access(), id, { uncounted: 'keep' }, tag, client);
    const [started] = trace.entries.slice(mark);
    assert.deepEqual([started!.action, (started!.metadata as Document)['resumed'], (started!.metadata as Document)['uncounted']], ['warehouseInventory.confirmationStarted', false, 'keep']);
    assert.equal(added.length, 1);
    await sessions().deleteMany({});
    const failing = build({ activityLog: { ...memoryActivityLog(), record: async () => Promise.reject(new Error('log down')) } });
    const second = await build().service.create(principal(), await access(), { placeId: w.place, storageId: w.cashStorage, name: 'Conta' }, client);
    await assert.rejects(failing.service.confirm(principal(), await access(), new ObjectId(second.detail.id), { uncounted: 'keep' }, second.etag.slice(3, -1), client), /log down/);
    assert.equal(failing.added.length, 0);
    assert.equal((await stored(second.detail.id))['state'], 'open');
  });

  it('lists the sessions with the numbers their document saved and no query for each one', async () => {
    const real = createInventoryRepository(ctx.databases);
    const calls: string[] = [];
    const { service } = build({
      repository: {
        ...real,
        countPerimeter: (...args) => (calls.push('countPerimeter'), real.countPerimeter(...args)),
        countCounts: (...args) => (calls.push('countCounts'), real.countCounts(...args)),
        totals: (...args) => (calls.push('totals'), real.totals(...args)),
        movementsOf: (...args) => (calls.push('movementsOf'), real.movementsOf(...args)),
      },
    });
    const { id } = await open(build().service);
    await sessions().insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.secondStorage, companyId: w.company, name: 'Done', categoryIds: [], blind: false, note: null, createdBy: new ObjectId(), createdAt: new Date(), updatedAt: new Date(), state: 'confirmed', confirmation: { uncounted: 'keep', requestedBy: new ObjectId(), requestedAt: new Date(), phase: 'done', blocks: 1, movements: 4, differences: 3, skipped: 0, failures: 0, error: null } });
    const page = await service.list(principal(), await access(), {});
    assert.deepEqual(calls, []);
    const [done, current] = [page.items.find((item) => item.state === 'confirmed')!, page.items.find((item) => item.id === hex(id))!];
    assert.deepEqual(current.progress, { perimeter: null, counted: null, withDifference: null, increaseValue: null, decreaseValue: null });
    assert.deepEqual([done.progress.withDifference, done.movements], [3, { count: 4, ids: [] }]);
    // The detail keeps the live figures.
    assert.equal((await service.get(principal(), await access(), id)).detail.progress.perimeter, 4);
    assert.ok((calls as string[]).includes('countPerimeter'));
  });
});

describe('the drop of a replaced index', () => {
  it('ignores an index or a collection that is not there and rethrows any other failure', async () => {
    const collection = w.db().collection('warehouse_inventories');
    await dropReplacedIndex(collection, 'no_such_index_1');
    // With the name of the replacement, nothing is dropped while the replacement is not there.
    await collection.createIndex({ legacyKey: 1 }, { name: 'legacyKey_1' });
    await dropReplacedIndex(collection, 'legacyKey_1', 'no_such_replacement_1'); // gitleaks:allow (index names, not a secret)
    assert.ok(await collection.indexExists('legacyKey_1'));
    await dropReplacedIndex(collection, 'legacyKey_1', '_id_');
    assert.equal(await collection.indexExists('legacyKey_1'), false);
    await dropReplacedIndex(w.db().collection('no_such_collection'), 'x_1');
    for (const failure of [Object.assign(new Error('down'), { codeName: 'HostUnreachable' }), new Error('plain'), null]) {
      await assert.rejects(dropReplacedIndex({ dropIndex: async () => Promise.reject(failure) } as never, 'x_1'));
    }
  });
});

describe('the indexes of the inventory', () => {
  it('are created once, and a failure that is not "there already" is logged and tried again later', async () => {
    const groupId = new ObjectId();
    const logs = memoryLogger();
    assert.equal(await createWarehouseInventoryIndexes(ctx.databases.group(groupId, 'cluster0'), groupId, logs.logger), true);
    assert.equal(await createWarehouseInventoryIndexes(ctx.databases.group(groupId, 'cluster0'), groupId, logs.logger), true);
    const index = (await ctx.databases.group(groupId, 'cluster0').collection('warehouse_inventories').indexes()).find((entry) => entry.name === 'placeId_1_storageId_1_active')!;
    assert.deepEqual([index.unique, index.partialFilterExpression, index.key], [true, { active: true }, { placeId: 1, storageId: 1 }]);
    const db = (error: unknown): Db => ({ collection: () => ({ createIndexes: async () => Promise.reject(error), indexExists: async () => false }) }) as unknown as Db;
    assert.equal(await createWarehouseInventoryIndexes(db({ name: 'MongoServerError', code: 85, codeName: 'IndexOptionsConflict' }), groupId, logs.logger), true);
    assert.equal(await createWarehouseInventoryIndexes(db({ name: 'MongoServerError', code: 2 }), groupId, logs.logger), false);
    assert.equal(await createWarehouseInventoryIndexes(db(new Error('boom')), groupId, logs.logger), false);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 2);
  });
});

describe('who may', () => {
  it('read with warehouse:read, write with warehouse:write, and see only the sessions of the perimeter', async () => {
    const created = await create({}, w.writer);
    assert.equal(created.status, 201);
    const id = created.body.data.id as string;
    assert.equal((await create({}, w.reader)).status, 403);
    assert.equal((await w.call(w.writer, 'GET', root())).status, 403);
    assert.equal((await detail(id, w.reader)).status, 200);
    assert.equal((await counts(id, [[productA, 1]], w.reader)).status, 403);
    assert.equal((await cancel(id, w.reader)).status, 403);
    assert.equal((await w.call(w.reader, 'GET', `${root()}/${id}/lines`)).status, 200);
    assert.equal((await w.call(w.reader, 'GET', `${root()}/${id}/differences`)).status, 200);
    assert.equal((await w.world.office.call('GET', root(), undefined)).status, 401);
    const key = await w.world.activate(w.place);
    assert.equal((await w.world.asStore(key.key, 'GET', root())).status, 403);
    // Another group does not see it; neither the company administrator nor the place administrator of another company.
    assert.equal((await w.call(w.world.group(1).sa, 'GET', root())).status, 404);
    for (const actor of [w.caOther, w.paOther]) {
      assert.equal((await detail(id, actor)).status, 404);
      assert.equal((await counts(id, [[productA, 1]], actor)).status, 404);
      assert.equal((await cancel(id, actor)).status, 404);
      assert.equal((await create({}, actor)).status, 422);
    }
    // The administrator of the company and of the place the point of sale belongs to work on it.
    assert.equal((await detail(id, w.world.group(0).ca)).status, 200);
    assert.equal((await detail(id, w.world.group(0).pa)).status, 200);
    // The module off closes everything.
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': false } });
    assert.equal((await detail(id)).status, 403);
    assert.equal((await create({ storageId: hex(w.secondStorage) })).status, 403);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': true } });
  });
});

/** The executor over the real databases, with the collaborators a test replaces. */
function buildJob(overrides: { readonly stockOver?: (stock: StockService) => StockService; readonly options?: Partial<InventoryJobOptions>; readonly owner?: string; readonly activityLog?: ReturnType<typeof memoryActivityLog>; readonly repository?: (repository: InventoryRepository) => InventoryRepository; readonly sleep?: (ms: number) => Promise<void> } = {}) {
  const logs = memoryLogger();
  const log = overrides.activityLog ?? memoryActivityLog();
  const stockIndexes = createStockIndexGuard(ctx.databases, logs.logger);
  const warehouse: WarehouseDeps = {
    databases: ctx.databases,
    repository: createWarehouseRepository(ctx.databases),
    repositoryOver: createWarehouseRepository,
    directory: createGroupDirectoryRepository(ctx.databases),
    source: createDocumentsSourceRepository(ctx.databases),
    stock: createStockService({ databases: ctx.databases, indexes: stockIndexes, now: Date.now }),
    stockOver: (joined) => {
      const stock = createStockService({ databases: joined, nested: true, indexes: stockIndexes, now: Date.now });
      return overrides.stockOver === undefined ? stock : overrides.stockOver(stock);
    },
    indexes: createWarehouseIndexGuard(ctx.databases, logs.logger),
    activityLog: log,
    logger: logs.logger,
    now: Date.now,
  };
  const job = createInventoryJob({
    databases: ctx.databases,
    repository: overrides.repository === undefined ? createInventoryRepository(ctx.databases) : overrides.repository(createInventoryRepository(ctx.databases)),
    repositoryOver: createInventoryRepository,
    warehouse,
    groups: createGroupsRepository(ctx.databases),
    activityLog: log,
    logger: logs.logger,
    options: { ...DEFAULT_INVENTORY_JOB_OPTIONS, pauseMs: 0, ...overrides.options },
    sleep: overrides.sleep ?? (async () => undefined),
    ...(overrides.owner === undefined ? {} : { newOwner: () => overrides.owner! }),
  });
  return { job, logs, log };
}
const refOf = (id: string, groupId = w.world.group(0).groupId): JobRef => ({ kind: INVENTORY_JOB_KIND, groupId, jobId: new ObjectId(id) });
const running = { stopped: () => false };

/** A session with counts, put in the state `confirming` by hand: no executor looks at it until a test runs one. */
async function confirming(items: Array<[ObjectId, number]>, uncounted: 'keep' | 'zero' = 'keep'): Promise<string> {
  const id = (await create()).body.data.id as string;
  if (items.length > 0) {
    await counts(id, items);
  }
  const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
  const at = new Date();
  const current = (await sessions().findOne({ _id: new ObjectId(id) }))!;
  assert.equal(await createInventoryRepository(ctx.databases).beginConfirmation(owner, (await accessFor(owner, w.world.group(0).groupId))!, new ObjectId(id), { uncounted, requestedBy: owner.userId, requestedByRole: 'SA', requestedAt: at, date: at }, { updatedAt: current['updatedAt'] as Date, revision: (current['countsRevision'] as number | undefined) ?? null }), true);
  return id;
}
const stored = async (id: string): Promise<Document> => (await sessions().findOne({ _id: new ObjectId(id) }))!;

describe('the executor of the confirmation', () => {
  it('goes on from the block it stopped at, applies every count once, and ends like a confirmation that was not interrupted', async () => {
    const id = await confirming([[productA, 52], [productB, 2], [productC, 9]], 'zero');
    const { job } = buildJob({ options: { batchSize: 1 } });
    // One block at a time: the counts first, one product each.
    assert.equal(await job.run(refOf(id), 1), 'later');
    let session = await stored(id);
    assert.deepEqual([session['confirmation'].phase, session['confirmation'].blocks, session['lease']], ['counts', 1, null]);
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({ appliedAt: { $exists: true } }), 1);
    assert.equal(await job.run(refOf(id), 2), 'later');
    assert.equal((await stored(id))['confirmation'].blocks, 3);
    // The rest, with the pauses of the background executor and its stop at the end of a block.
    let calls = 0;
    assert.equal(await job.handler(refOf(id), { stopped: () => (calls += 1) > 0 }), 'later');
    assert.equal((await stored(id))['confirmation'].phase, 'uncounted');
    assert.equal(await job.handler(refOf(id), running), 'finished');
    session = await stored(id);
    assert.deepEqual([session['state'], session['confirmation'].phase, session['active'], session['lease']], ['confirmed', 'done', undefined, null]);
    assert.deepEqual([await stockAt(productA), await stockAt(productB), await stockAt(productC)], [52, 2, 9]);
    // Every count was written once.
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }), session['confirmation'].movements);
    assert.equal(session['confirmation'].differences, 3);
    // A confirmed session is not run again.
    assert.equal(await job.handler(refOf(id), running), 'finished');
  });

  it('writes nothing of a block that failed, goes on from it afterwards, and waits while the storage is being reset', async () => {
    const id = await confirming([[productA, 52], [productB, 2]]);
    let writes = 0;
    const failingSecond = buildJob({
      options: { batchSize: 1 },
      stockOver: (stock) => ({
        ...stock,
        reconcileOrigin: (...args: Parameters<StockService['reconcileOrigin']>) => {
          writes += 1;
          return writes === 2 ? Promise.reject(new Error('database went away')) : stock.reconcileOrigin(...args);
        },
      }),
    });
    assert.equal(await failingSecond.job.handler(refOf(id), running), 'later');
    assert.equal(failingSecond.logs.events.filter((event) => event['level'] === 'error').length, 1);
    let session = await stored(id);
    assert.deepEqual([session['state'], session['confirmation'].blocks, session['lease']], ['confirming', 1, null]);
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({ appliedAt: { $exists: true } }), 1);
    // A reset that started in between: the block is refused with a 409, which is waited for and not an error.
    await w.db().collection('warehouse_storage_resets').insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.cashStorage, active: true, state: 'running' });
    const waiting = buildJob({ options: { batchSize: 1 } });
    assert.equal(await waiting.job.handler(refOf(id), running), 'later');
    assert.deepEqual(waiting.logs.events.filter((event) => event['level'] === 'error'), []);
    await w.db().collection('warehouse_storage_resets').deleteMany({});
    assert.equal(await waiting.job.handler(refOf(id), running), 'finished');
    assert.deepEqual([await stockAt(productA), await stockAt(productB)], [52, 2]);
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }), 2);
    session = await stored(id);
    assert.equal(session['confirmation'].differences, 2);
  });

  it('gives up after the attempts it is allowed, tells so with an alert, and is resumed by a new confirmation that applies nothing twice', async () => {
    const id = await confirming([[productA, 52], [productB, 2]]);
    let writes = 0;
    const broken = buildJob({
      options: { batchSize: 1, maxAttempts: 2 },
      stockOver: (stock) => ({
        ...stock,
        reconcileOrigin: (...args: Parameters<StockService['reconcileOrigin']>) => {
          writes += 1;
          return writes >= 2 ? Promise.reject(new Error('database went away')) : stock.reconcileOrigin(...args);
        },
      }),
    });
    assert.equal(await broken.job.handler(refOf(id), running), 'later');
    assert.equal((await stored(id))['confirmation'].failures, 1);
    assert.equal(await broken.job.handler(refOf(id), running), 'finished');
    const failed = await stored(id);
    assert.deepEqual([failed['state'], failed['active'], failed['lease'], failed['confirmation'].failures, failed['confirmation'].error], ['failed', true, null, 2, { code: 'internal' }]);
    assert.deepEqual(broken.log.entries.map((entry) => [entry.action, entry.outcome, entry.metadata]), [['warehouse.inventoryConfirmationFailed', 'failure', { placeId: hex(w.place), storageId: hex(w.cashStorage), attempts: 2, errorCode: 'internal' }]]);
    // A failed session is not run again, shows why in the detail, and still holds the storage.
    assert.equal(await buildJob().job.handler(refOf(id), running), 'finished');
    const shown = (await detail(id)).body.data;
    assert.deepEqual([shown.state, shown.confirmation.error, shown.confirmation.failures], ['failed', { code: 'internal' }, 2]);
    assert.deepEqual(failure(await create()), conflict('storageId', 'inventoryOpen'));
    // Resuming asks for the same way to treat the products nobody counted, and the block that was applied is not written again.
    assert.deepEqual(failure(await confirm(id, 'zero')), invalid(['uncounted', 'differs']));
    const resumed = await confirm(id, 'keep');
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.data.state, 'confirmed');
    assert.deepEqual([await stockAt(productA), await stockAt(productB)], [52, 2]);
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }), 2);
    assert.equal(failure(await confirm(id, 'keep')).at(0), 409);
  });

  it('goes on without the alert when it cannot be recorded, and leaves a session whose lease another instance took alone when a block fails', async () => {
    const id = await confirming([[productA, 52]]);
    const failingBlock = (stock: StockService): StockService => ({ ...stock, reconcileOrigin: () => Promise.reject(new Error('database went away')) });
    const mute = { ...memoryActivityLog(), record: async () => Promise.reject(new Error('log down')) };
    const noAlert = buildJob({ options: { maxAttempts: 1 }, stockOver: failingBlock, activityLog: mute as never });
    assert.equal(await noAlert.job.handler(refOf(id), running), 'finished');
    assert.equal((await stored(id))['state'], 'failed');
    assert.equal(noAlert.logs.events.filter((event) => event['level'] === 'error').length, 2);
    // Another instance takes the lease while the block fails: nothing is counted for this one.
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { state: 'confirming', 'confirmation.failures': 0, 'confirmation.error': null } });
    const stolen = buildJob({
      options: { maxAttempts: 1 },
      stockOver: (stock) => ({
        ...stock,
        reconcileOrigin: async () => {
          await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'lease.owner': 'someone-else' } });
          return Promise.reject(new Error('database went away'));
        },
      }),
    });
    assert.equal(await stolen.job.handler(refOf(id), running), 'later');
    assert.deepEqual([(await stored(id))['state'], (await stored(id))['confirmation'].failures], ['confirming', 0]);
  });

  it('lets a failed session be canceled, which frees the storage and keeps the corrections it had written', async () => {
    const id = await confirming([[productA, 52]]);
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { state: 'failed' } });
    const canceled = await cancel(id);
    assert.deepEqual([canceled.status, canceled.body.data.state], [200, 'canceled']);
    assert.equal((await create()).status, 201);
  });

  it('tells the client why a block of its own request failed, leaves the session confirming, and gives the lease back', async () => {
    const id = await confirming([[productA, 52]]);
    const refused = buildJob({
      stockOver: (stock) => ({ ...stock, reconcileOrigin: () => Promise.reject(new AppError('VALIDATION_ERROR', { details: [{ field: 'lines.0.productId', issue: 'incorrect' }] })) }),
    });
    await assert.rejects(refused.job.run(refOf(id), 2), { code: 'VALIDATION_ERROR' });
    const session = await stored(id);
    assert.deepEqual([session['state'], session['lease'], session['confirmation'].failures ?? 0], ['confirming', null, 0]);
    // The executor in the background takes it from there.
    assert.equal(await buildJob().job.handler(refOf(id), running), 'finished');
    assert.equal(await stockAt(productA), 52);
  });

  it('does not tell the client "accepted" when a block of its own request fails: the error comes back', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52]]);
    const logs = memoryLogger();
    const removed: string[] = [];
    const principal = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(principal, w.world.group(0).groupId))!;
    const service = createInventoryService({
      databases: ctx.databases,
      repository: createInventoryRepository(ctx.databases),
      repositoryOver: createInventoryRepository,
      directory: createGroupDirectoryRepository(ctx.databases),
      source: createDocumentsSourceRepository(ctx.databases),
      indexes: createWarehouseInventoryIndexGuard(ctx.databases, logs.logger),
      warehouseIndexes: { ensure: async () => undefined },
      stockTracking: async () => true,
      resetActive: async () => false,
      jobs: { add: async () => undefined, remove: async (ref) => void removed.push(hex(ref.jobId)), kick: () => undefined },
      runInline: async () => Promise.reject(new AppError('VALIDATION_ERROR', { details: [{ field: 'lines.0.productId', issue: 'incorrect' }] })),
      activityLog: memoryActivityLog(),
      logger: logs.logger,
      now: Date.now,
    });
    const tag = (await detail(id)).headers.get('etag')!.slice(3, -1);
    await assert.rejects(service.confirm(principal, access, new ObjectId(id), { uncounted: 'keep' }, tag, { requestId: 'r', ip: null, userAgent: null }), { code: 'VALIDATION_ERROR' });
    assert.deepEqual([(await stored(id))['state'], removed.length], ['confirming', 0]);
  });

  it('is run by one instance at a time, and taken over when the lease of the one that died is over', async () => {
    const id = await confirming([[productA, 52], [productB, 2]]);
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { lease: { owner: 'dead', until: new Date(Date.now() + 60_000) } } });
    assert.equal(await buildJob({ owner: 'other' }).job.handler(refOf(id), running), 'busy');
    assert.equal((await stored(id))['state'], 'confirming');
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'lease.until': new Date(Date.now() - 1000) } });
    const both = await Promise.all([buildJob({ owner: 'one', options: { batchSize: 1 } }).job.handler(refOf(id), running), buildJob({ owner: 'two', options: { batchSize: 1 } }).job.handler(refOf(id), running)]);
    assert.deepEqual([...both].sort(), ['busy', 'finished']);
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }), 2);
    assert.deepEqual([await stockAt(productA), await stockAt(productB)], [52, 2]);
  });

  it('stops without writing when it loses its lease, and records nothing when the group is gone, suspended or the session is not there', async () => {
    const id = await confirming([[productA, 52]]);
    const losing = buildJob({
      options: { batchSize: 1 },
      stockOver: (stock) => ({
        ...stock,
        reconcileOrigin: async (...args: Parameters<StockService['reconcileOrigin']>) => {
          await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'lease.owner': 'someone-else' } });
          return stock.reconcileOrigin(...args);
        },
      }),
    });
    assert.equal(await losing.job.handler(refOf(id), running), 'later');
    // The block was rolled back with the lease check: nothing of it is applied.
    assert.deepEqual([await stockAt(productA), await w.db().collection('warehouse').countDocuments({})], [50, 0]);
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'lease.owner': 'x', 'lease.until': new Date(0) } });
    const common = ctx.databases.common().collection('groups');
    const { job } = buildJob();
    await common.updateOne({ _id: w.world.group(0).groupId }, { $set: { status: false } });
    assert.equal(await job.handler(refOf(id), running), 'later');
    await common.updateOne({ _id: w.world.group(0).groupId }, { $set: { status: true } });
    assert.equal(await job.handler(refOf(id, new ObjectId()), running), 'finished');
    assert.equal(await job.handler(refOf(hex(new ObjectId())), running), 'finished');
    assert.equal(await job.handler(refOf(id), running), 'finished');
  });

  it('leaves out the products whose stock is not a number and the ones that were counted from the zeroing, and goes on when the end cannot be recorded', async () => {
    await w.db().collection('products').updateOne({ _id: productC }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: Number.NaN } });
    const id = await confirming([[productA, 52], [productC, 1]], 'zero');
    const broken = { ...memoryActivityLog(), record: async () => Promise.reject(new Error('log down')) };
    const { job, logs } = buildJob({ options: { batchSize: 2 }, activityLog: broken });
    assert.equal(await job.handler(refOf(id), running), 'finished');
    const session = await stored(id);
    assert.deepEqual([session['state'], session['confirmation'].skipped], ['confirmed', 1]);
    assert.deepEqual([await stockAt(productA), await stockAt(productB), Number.isNaN(await stockAt(productC))], [52, 0, true]);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
  });

  it('stops when it loses its lease between two blocks or just before the end', async () => {
    const first = await confirming([[productA, 52], [productB, 2]]);
    const steal = (id: string) => sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'lease.owner': 'someone-else' } });
    const between = buildJob({ options: { batchSize: 1 }, sleep: () => steal(first) as unknown as Promise<void> });
    assert.equal(await between.job.handler(refOf(first), running), 'later');
    assert.equal((await stored(first))['confirmation'].blocks, 1);
    await sessions().deleteMany({});
    await w.db().collection('warehouse_inventory_counts').deleteMany({});
    const second = await confirming([[productA, 52]]);
    const atTheEnd = buildJob({
      repository: (repository) => ({
        ...repository,
        saveProgress: async (...args: Parameters<InventoryRepository['saveProgress']>) => {
          const saved = await repository.saveProgress(...args);
          if (args[4].phase === 'done') {
            await steal(second);
          }
          return saved;
        },
      }),
    });
    assert.equal(await atTheEnd.job.handler(refOf(second), running), 'later');
    assert.equal((await stored(second))['state'], 'confirming');
  });

  it('goes through pages of products that are all counted without writing, when it zeroes the rest', async () => {
    const id = await confirming([[productA, 50], [productB, 5], [productC, 7], [productD, 0]], 'zero');
    const { job } = buildJob({ options: { batchSize: 2 } });
    assert.equal(await job.handler(refOf(id), running), 'finished');
    assert.deepEqual([(await stored(id))['confirmation'].movements, await w.db().collection('warehouse').countDocuments({})], [0, 0]);
  });
});

describe('the cursor of the counts and the figures a confirmed session saves', () => {
  const sorted = () => [productA, productB, productC].sort((a, b) => a.toHexString().localeCompare(b.toHexString()));

  it('reads each block of counts after the last product of the previous one, saves that product as the cursor, and applies nothing twice when the cursor is lost', async () => {
    const [first, second, third] = sorted() as [ObjectId, ObjectId, ObjectId];
    const id = await confirming([[first, 1], [second, 2], [third, 3]]);
    const seen: Array<ObjectId | null> = [];
    const spy = (repository: InventoryRepository): InventoryRepository => ({
      ...repository,
      nextCounts: (principal, access, session, after, limit) => {
        seen.push(after);
        return repository.nextCounts(principal, access, session, after, limit);
      },
    });
    const one = buildJob({ options: { batchSize: 1 }, repository: spy });
    assert.equal(await one.job.run(refOf(id), 1), 'later');
    assert.deepEqual([(await stored(id))['confirmation'].cursor, seen], [first, [null]]);
    assert.equal(await one.job.run(refOf(id), 1), 'later');
    assert.deepEqual([(await stored(id))['confirmation'].cursor, seen.map((value) => value?.toHexString() ?? null)], [second, [null, first.toHexString()]]);
    // The cursor is lost (a confirmation saved by an older version never had one): the counts are read from the start, and the ones applied are not applied again.
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { 'confirmation.cursor': null } });
    assert.equal(await one.job.run(refOf(id), 1), 'later');
    assert.equal(seen[2], null);
    assert.equal((await stored(id))['confirmation'].cursor?.toHexString(), third.toHexString());
    assert.equal(await one.job.handler(refOf(id), running), 'finished');
    const session = await stored(id);
    assert.deepEqual([session['state'], session['confirmation'].movements, session['confirmation'].differences], ['confirmed', 3, 3]);
    assert.equal(await w.db().collection('warehouse').countDocuments({ 'floodCloud.inventory.id': new ObjectId(id) }), 3);
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({ appliedAt: { $exists: true } }), 3);
  });

  it('reads only the counts after the cursor, and never the ones already applied', async () => {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const repository = createInventoryRepository(ctx.databases);
    const [first, second, third] = sorted() as [ObjectId, ObjectId, ObjectId];
    const id = new ObjectId();
    await w.db().collection('warehouse_inventory_counts').insertMany([first, second, third].map((productId) => ({ inventoryId: id, productId, countedQuantity: 1 })));
    assert.deepEqual((await repository.nextCounts(owner, access, id, null, 10)).map((count) => count.productId), [first, second, third]);
    assert.deepEqual((await repository.nextCounts(owner, access, id, first, 10)).map((count) => count.productId), [second, third]);
    await w.db().collection('warehouse_inventory_counts').updateOne({ inventoryId: id, productId: second }, { $set: { appliedAt: new Date() } });
    assert.deepEqual((await repository.nextCounts(owner, access, id, null, 10)).map((count) => count.productId), [first, third]);
    assert.deepEqual((await repository.nextCounts(owner, access, id, third, 10)), []);
  });

  it('saves, when the confirmation ends, how many products the perimeter had and how many counts, and the detail of a confirmed session reads them without counting', async () => {
    const id = await confirming([[productA, 52], [productB, 2]]);
    const { job } = buildJob();
    assert.equal(await job.handler(refOf(id), running), 'finished');
    const session = await stored(id);
    assert.deepEqual([session['confirmation'].perimeter, session['confirmation'].counted], [4, 2]);
    // A product that enters the perimeter afterwards, and a count written by hand: a confirmed session keeps what it saved.
    const entering = new ObjectId();
    await w.db().collection('products').insertOne({ _id: entering, type: 'article', availability: { warehouse: true }, code: 'NEW', name: { it: 'Nuovo' } });
    await w.db().collection('warehouse_inventory_counts').insertOne({ inventoryId: new ObjectId(id), productId: entering, countedQuantity: 1 });
    const reply = await detail(id);
    assert.deepEqual([reply.body.data.progress.perimeter, reply.body.data.progress.counted], [4, 2]);
    // A session confirmed before the figures were saved (or whose perimeter took too long to count) counts them live.
    await sessions().updateOne({ _id: new ObjectId(id) }, { $unset: { 'confirmation.perimeter': '', 'confirmation.counted': '' } });
    const live = await detail(id);
    assert.deepEqual([live.body.data.progress.perimeter, live.body.data.progress.counted], [5, 3]);
    await w.db().collection('products').deleteOne({ _id: entering });
  });

  it('saves a perimeter that could not be counted as unknown, and the detail counts it live', async () => {
    const id = await confirming([[productA, 52]]);
    const { job } = buildJob({ repository: (repository) => ({ ...repository, countPerimeter: async () => null }) });
    assert.equal(await job.handler(refOf(id), running), 'finished');
    const session = await stored(id);
    assert.deepEqual([session['confirmation'].perimeter, session['confirmation'].counted], [null, 1]);
    assert.deepEqual([(await detail(id)).body.data.progress.perimeter, (await detail(id)).body.data.progress.counted], [4, 1]);
  });
});

describe('a confirmed session is a stable historical document', () => {
  const setStock = (productId: ObjectId, value: number) => w.db().collection('products').updateOne({ _id: productId }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: value } });
  const linesOf = async (id: string, query = '') => ((await w.call(sa(), 'GET', `${root()}/${id}/lines${query}`)).body.data as Document[]).map((line) => [line.code, line.countedQuantity, line.currentStock, line.difference]);

  it('freezes the stock, the difference and the cost on each count, and reads them back whatever the stock does afterwards', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52], [productB, 2], [productC, 7]]);
    const reply = await confirm(id);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    // The totals of the detail are the ones of the confirmation.
    assert.deepEqual(reply.body.data.progress, { perimeter: 4, counted: 3, withDifference: 2, increaseValue: 5, decreaseValue: -12 });
    const frozen = await w.db().collection('warehouse_inventory_counts').find({ inventoryId: new ObjectId(id) }).sort({ productId: 1 }).toArray();
    assert.deepEqual(frozen.map((count) => [hex(count['productId']), count['expectedQuantity'], count['difference'], count['unitCost']]).sort(), [
      [hex(productA), 50, 2, 2.5],
      [hex(productB), 5, -3, 4],
      [hex(productC), 7, 0, 0],
    ].sort());
    // The stock moves again (a load, a sale, a correction): the session does not.
    await Promise.all([setStock(productA, 99), setStock(productB, 0), setStock(productC, 1), setStock(productD, 4)]);
    await w.db().collection('products').updateOne({ _id: productA }, { $set: { 'lastAveragePrice.total.weightedAveragePrice': 100 } });
    assert.deepEqual((await linesOf(id)).sort(), [['A-1', 52, 50, 2], ['B-1', 2, 5, -3], ['C-1', 7, 7, 0], ['D-1', null, null, null]].sort());
    assert.deepEqual((await linesOf(id, '?counted=true')).sort(), [['A-1', 52, 50, 2], ['B-1', 2, 5, -3], ['C-1', 7, 7, 0]].sort());
    assert.deepEqual((await linesOf(id, '?q=D-1')).sort(), [['D-1', null, null, null]]);
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(differences.map((row) => [row.code, row.countedQuantity, row.currentStock, row.difference, row.value]).sort(), [['A-1', 52, 50, 2, 5], ['B-1', 2, 5, -3, -12]].sort());
    const page = await w.call(sa(), 'GET', `${root()}/${id}/differences?limit=1`);
    assert.deepEqual([page.body.data.length, typeof page.body.page.next], [1, 'string']);
    const rest = await w.call(sa(), 'GET', `${root()}/${id}/differences?limit=1&cursor=${page.body.page.next}`);
    assert.deepEqual([rest.body.data.length, rest.body.page.next, [page.body.data[0].code, rest.body.data[0].code].sort()], [1, null, ['A-1', 'B-1']]);
    assert.deepEqual((await detail(id)).body.data.progress, { perimeter: 4, counted: 3, withDifference: 2, increaseValue: 5, decreaseValue: -12 });
    // An open session of the same storage still reads the stock live.
    const open = (await create()).body.data.id as string;
    assert.deepEqual((await linesOf(open, '?q=A-1')), [['A-1', null, 99, undefined]]);
  });

  it('shows no stock but still the difference in a blind session, and nothing invented for the products that were zeroed or left alone', async () => {
    const id = (await create({ blind: true })).body.data.id as string;
    await counts(id, [[productA, 48]]);
    assert.equal((await confirm(id, 'zero')).status, 200);
    const lines = (await w.call(sa(), 'GET', `${root()}/${id}/lines`)).body.data as Document[];
    assert.ok(lines.every((line) => !('currentStock' in line)));
    assert.deepEqual(lines.map((line) => [line.code, line.countedQuantity, line.difference]), [['A-1', 48, -2], ['B-1', null, null], ['C-1', null, null], ['D-1', null, null]]);
    // The zeroed products have no count to freeze: their corrections are the movements of the session.
    assert.equal(await w.db().collection('warehouse_inventory_counts').countDocuments({ inventoryId: new ObjectId(id) }), 1);
    assert.equal(await stockAt(productB), 0);
  });

  it('keeps the stock a count was applied against when the confirmation is resumed after the stock changed between two blocks', async () => {
    const [first, second] = [productA, productB].sort((a, b) => a.toHexString().localeCompare(b.toHexString())) as [ObjectId, ObjectId];
    const id = await confirming([[first, 10], [second, 10]]);
    const { job } = buildJob({ options: { batchSize: 1 } });
    assert.equal(await job.run(refOf(id), 1), 'later');
    await setStock(second, 20);
    assert.equal(await job.handler(refOf(id), running), 'finished');
    const rows = new Map((await w.db().collection('warehouse_inventory_counts').find({ inventoryId: new ObjectId(id) }).toArray()).map((count) => [hex(count['productId']), count]));
    const frozenOf = (productId: ObjectId) => [rows.get(hex(productId))!['expectedQuantity'], rows.get(hex(productId))!['difference']];
    // The first block applied against the stock of that moment, the second (a new run of the executor) against the one the stock had by then.
    assert.deepEqual(frozenOf(first), [hex(first) === hex(productA) ? 50 : 5, 10 - (hex(first) === hex(productA) ? 50 : 5)]);
    assert.deepEqual(frozenOf(second), [20, -10]);
    assert.deepEqual([await stockAt(first), await stockAt(second)], [10, 10]);
  });

  it('freezes a stock that is not a number as unknown, and reads a product that is not there as one with no stock and no cost', async () => {
    await setStock(productC, Number.NaN);
    const id = await confirming([[productB, 2], [productC, 1]]);
    assert.equal(await buildJob().job.handler(refOf(id), running), 'finished');
    const rows = await w.db().collection('warehouse_inventory_counts').find({ inventoryId: new ObjectId(id) }).toArray();
    const byProduct = new Map(rows.map((count) => [hex(count['productId']), count]));
    assert.deepEqual([byProduct.get(hex(productB))!['expectedQuantity'], byProduct.get(hex(productB))!['difference'], byProduct.get(hex(productB))!['unitCost']], [5, -3, 4]);
    assert.deepEqual([byProduct.get(hex(productC))!['expectedQuantity'], byProduct.get(hex(productC))!['difference']], [null, null]);
    // The one with an unknown stock is a difference of unknown size.
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(differences.map((row) => [row.code, row.currentStock, row.difference, row.value]).sort(), [['B-1', 5, -3, -12], ['C-1', null, null, null]].sort());
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const gone = new ObjectId();
    const snapshot = await createInventoryRepository(ctx.databases).snapshotOf(owner, access, (await stored(id)), [productB, gone]);
    assert.deepEqual([...snapshot.entries()].sort(), [[hex(productB), { stock: 2, unitCost: 4 }], [hex(gone), { stock: 0, unitCost: 0 }]].sort());
  });

  it('reads a session confirmed before the figures were frozen with nulls, never with the stock of today, and shows no values for it', async () => {
    const id = (await create()).body.data.id as string;
    await counts(id, [[productA, 52], [productB, 5]]);
    assert.equal((await confirm(id)).status, 200);
    await w.db().collection('warehouse_inventory_counts').updateMany({ inventoryId: new ObjectId(id) }, { $unset: { expectedQuantity: '', difference: '', unitCost: '', appliedAt: '' } });
    await sessions().updateOne({ _id: new ObjectId(id) }, { $unset: { 'confirmation.increaseValue': '', 'confirmation.decreaseValue': '' } });
    assert.deepEqual((await linesOf(id, '?counted=true')).sort(), [['A-1', 52, null, null], ['B-1', 5, null, null]].sort());
    const differences = (await w.call(sa(), 'GET', `${root()}/${id}/differences`)).body.data as Document[];
    assert.deepEqual(differences.map((row) => [row.code, row.currentStock, row.difference, row.value]).sort(), [['A-1', null, null, null], ['B-1', null, null, null]].sort());
    assert.deepEqual((await detail(id)).body.data.progress, { perimeter: 4, counted: 2, withDifference: 1, increaseValue: null, decreaseValue: null });
    // Only a confirmed session shows saved values.
    await sessions().updateOne({ _id: new ObjectId(id) }, { $set: { state: 'canceled', 'confirmation.increaseValue': 3 } });
    assert.equal((await detail(id)).body.data.progress.increaseValue, null);
  });

  it('has no counts to total when a session without any is confirmed', async () => {
    const id = (await create()).body.data.id as string;
    const reply = await confirm(id);
    assert.deepEqual([reply.body.data.progress.increaseValue, reply.body.data.progress.decreaseValue, reply.body.data.progress.withDifference], [0, 0, 0]);
  });
});
