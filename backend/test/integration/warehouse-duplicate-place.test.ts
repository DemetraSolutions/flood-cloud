import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { addUser } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { newKey, startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { createWarehouseInventoryIndexes } from '../../src/modules/warehouse/warehouse-inventory.indexes.ts';
import { createWarehouseResetIndexes } from '../../src/modules/warehouse/warehouse-reset.indexes.ts';

/**
 * A storage is the pair (point of sale, storage): a duplicated point of sale has storages with the same ids, so a reset, an inventory, the stock and the reports of one must never touch the other. The point of sale B here is a copy of the point of sale A of the warehouse world, with
 * the same storages.
 */
let w: WarehouseWorld;
let ctx: TestDatabases;
let placeB: ObjectId;
let product: ObjectId;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;

const newSa = async (): Promise<ObjectId> => (await addUser(ctx, w.world.office, { permissions: legacyPermissions({ status: false, modules: { warehouse: { r: true, w: true } } }) })).id;
const adjust = (actor: ObjectId, place: ObjectId, counted: number, storage = w.cashStorage) =>
  w.call(actor, 'POST', `${root()}/adjustments`, { date: '2026-06-15T10:00:00.000Z', placeId: hex(place), storageId: hex(storage), lines: [{ productId: hex(product), countedQuantity: counted }] }, { 'idempotency-key': newKey() });
const reset = (actor: ObjectId, place: ObjectId, storage = w.cashStorage) => w.call(actor, 'POST', `${root()}/storage-resets`, { placeId: hex(place), storageId: hex(storage), storageName: 'Shop' }, { 'idempotency-key': newKey() });
const createInventory = (actor: ObjectId, place: ObjectId, storage = w.cashStorage) => w.call(actor, 'POST', `${root()}/inventories`, { placeId: hex(place), storageId: hex(storage), name: 'Count' }, { 'idempotency-key': newKey() });
const stockAt = async (place: ObjectId, storage = w.cashStorage): Promise<number | undefined> => {
  const quantity = (await w.db().collection('products').findOne({ _id: product }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document | undefined)?.[`__${hex(storage)}`] as Document | undefined)?.['value'] as number | undefined;
};
const movementsOf = (place: ObjectId) => w.db().collection('warehouse').find({ placeId: place, storageId: w.cashStorage }).sort({ _id: 1 }).toArray();
const resets = () => w.db().collection('warehouse_storage_resets');
const inventories = () => w.db().collection('warehouse_inventories');

/** Gives the movements an id from an hour ago, in order: the reset deletes what was written before its cutoff. */
async function age(): Promise<void> {
  const all = await w.db().collection('warehouse').find({}).toArray();
  await w.db().collection('warehouse').deleteMany({});
  const base = Math.floor(Date.now() / 1000) - 3600;
  await w.db().collection('warehouse').insertMany(all.map((movement, index) => ({ ...movement, _id: ObjectId.createFromTime(base + index) })));
}

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  const copy = (await ctx.databases.common().collection('places').findOne({ _id: w.place }))!;
  placeB = new ObjectId();
  await ctx.databases.common().collection('places').insertOne({ ...copy, _id: placeB, name: `${String(copy['name'])} (Copy)`, storeKeyId: undefined });
  product = new ObjectId();
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await Promise.all([resets().deleteMany({}), inventories().deleteMany({}), w.db().collection('warehouse_inventory_counts').deleteMany({}), w.world.office.jobs.idle()]);
  await w.db().collection('products').insertOne({ _id: product, type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', quantity: {} });
});

describe('the reset of a storage of a point of sale that has a duplicate', () => {
  it('deletes the movements and recomputes the stock of that point of sale alone: the duplicate, with the same storage ids, keeps both', async () => {
    const sa = await newSa();
    assert.equal((await adjust(sa, w.place, 80)).status, 201);
    assert.equal((await adjust(sa, placeB, 10)).status, 201);
    await age();
    assert.equal((await adjust(sa, w.place, 85)).status, 201);
    assert.equal((await adjust(sa, placeB, 12)).status, 201);
    assert.deepEqual([await stockAt(w.place), await stockAt(placeB)], [85, 12]);
    assert.deepEqual([(await movementsOf(w.place)).length, (await movementsOf(placeB)).length], [2, 2]);
    const baseline = await movementsOf(placeB);

    const started = await reset(sa, w.place);
    assert.equal(started.status, 202);
    await w.world.office.jobs.idle();
    const done = await w.call(sa, 'GET', `${root()}/storage-resets/${started.body.data.id}`);
    assert.deepEqual([done.body.data.state, done.body.data.progress.movementsDeleted, done.body.data.progress.movementsTotal], ['completed', 1, 1]);
    // A: the old movement is gone, the stock is the sum of the movements that remain (the +5 of the new count). B: nothing moved.
    assert.deepEqual((await movementsOf(w.place)).map((movement) => movement['_id'].getTimestamp().getTime() > Date.now() - 600_000), [true]);
    assert.equal(await stockAt(w.place), 5);
    assert.deepEqual(await movementsOf(placeB), baseline);
    assert.equal(await stockAt(placeB), 12);
    // The report of B knows nothing of the reset of A; the one of A knows it.
    const at = (place: ObjectId, date: string) => w.call(sa, 'GET', `${root()}/stock-at-date?placeId=${hex(place)}&storageId=${hex(w.cashStorage)}&date=${date}`);
    assert.deepEqual([(await at(placeB, '2026-03-01')).body.complete, (await at(placeB, '2026-03-01')).body.resetAt], [true, null]);
    assert.equal((await at(w.place, '2026-03-01')).body.complete, false);
  });

  it('does not block the manual writes and the inventory of the duplicate while the storage of the other is being reset, nor the reset of the duplicate while the other has an inventory', async () => {
    const sa = await newSa();
    await resets().insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.cashStorage, active: true, state: 'running' });
    assert.deepEqual(failure(await adjust(sa, w.place, 5)), [409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]]);
    assert.equal((await adjust(sa, placeB, 5)).status, 201);
    assert.deepEqual(failure(await createInventory(sa, w.place)), [409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]]);
    assert.equal((await createInventory(sa, placeB)).status, 201);
    assert.deepEqual(failure(await reset(sa, w.place)), [409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]]);
    // Each point of sale has its own inventory of the same storage; the second of the same pair is refused.
    await resets().deleteMany({});
    assert.equal((await createInventory(sa, w.place)).status, 201);
    assert.deepEqual(failure(await createInventory(sa, w.place)), [409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]]);
    // The reset of one point of sale is refused by its own inventory only.
    await inventories().deleteMany({ placeId: placeB });
    assert.deepEqual(failure(await reset(sa, w.place)), [409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]]);
    const duplicate = await reset(sa, placeB);
    assert.equal(duplicate.status, 202);
    await w.world.office.jobs.idle();
  });

  it('asks for the point of sale whenever a list is filtered by storage, so the storages of two points of sale are never mixed', async () => {
    const sa = await newSa();
    const invalid = [422, 'VALIDATION_ERROR', [{ field: 'placeId', issue: 'incorrect' }]] as const;
    const period = 'dateFrom=2026-01-01&dateTo=2026-12-31';
    for (const path of [`movements?storageId=${hex(w.cashStorage)}`, `inventories?storageId=${hex(w.cashStorage)}`, `storage-resets?storageId=${hex(w.cashStorage)}`, `movements/lines?${period}&storageId=${hex(w.cashStorage)}`, `movements/lines.csv?${period}&storageId=${hex(w.cashStorage)}`]) {
      assert.deepEqual(failure(await w.call(sa, 'GET', `${root()}/${path}`)), invalid, path);
    }
    for (const path of [`movements?placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`, `inventories?placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`, `storage-resets?placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`]) {
      assert.equal((await w.call(sa, 'GET', `${root()}/${path}`)).status, 200, path);
    }
  });
});

describe('the indexes of the resets and of the inventories, keyed on the pair', () => {
  it('replace the ones on the storage alone: the old ones are dropped, the new ones are unique on the pair, and doing it again changes nothing', async () => {
    const groupId = new ObjectId();
    const db = ctx.databases.group(groupId, 'cluster0');
    const logs = memoryLogger().logger;
    // A group that has the indexes of the previous version.
    await db.collection('warehouse_storage_resets').createIndex({ storageId: 1 }, { name: 'storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    await db.collection('warehouse_storage_resets').createIndex({ storageId: 1, state: 1, finishedAt: -1 }, { name: 'storageId_1_state_1_finishedAt_-1' });
    await db.collection('warehouse_inventories').createIndex({ storageId: 1 }, { name: 'storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    for (let run = 0; run < 2; run += 1) {
      assert.equal(await createWarehouseResetIndexes(db, groupId, logs), true);
      assert.equal(await createWarehouseInventoryIndexes(db, groupId, logs), true);
    }
    const names = async (collection: string) => (await db.collection(collection).indexes()).map((index) => index.name).sort();
    assert.deepEqual(await names('warehouse_storage_resets'), ['_id_', 'placeId_1_storageId_1_active', 'placeId_1_storageId_1_state_1_finishedAt_-1']);
    assert.deepEqual(await names('warehouse_inventories'), ['_id_', 'placeId_1_storageId_1_active']);
    // Two points of sale with the same storage id each have one active job; the same pair twice is refused.
    const storageId = new ObjectId();
    const [one, two] = [new ObjectId(), new ObjectId()];
    await db.collection('warehouse_storage_resets').insertMany([{ placeId: one, storageId, active: true }, { placeId: two, storageId, active: true }]);
    await assert.rejects(db.collection('warehouse_storage_resets').insertOne({ placeId: one, storageId, active: true }), { code: 11000 });
  });
  /** The database with the creation of the indexes answering `codeName` (a build that is running, or an index that exists already), and `dropIndex` failing with `dropFailure` when given. */
  const refusing = (real: Db, codeName: string, dropFailure?: Error): Db =>
    ({
      collection: (name: string) =>
        new Proxy(real.collection(name), {
          get: (target, key) => {
            if (key === 'createIndexes' || key === 'createIndex') {
              return async () => Promise.reject(Object.assign(new Error('refused'), { codeName, code: 68 }));
            }
            if (key === 'dropIndex' && dropFailure !== undefined) {
              return async () => Promise.reject(dropFailure);
            }
            const member = Reflect.get(target, key) as unknown;
            return typeof member === 'function' ? member.bind(target) : member;
          },
        }),
    }) as unknown as Db;

  it('drop the old indexes as soon as the new ones exist, also when the creation answers that they are being built; never before, and a failing drop is reported', async () => {
    const groupId = new ObjectId();
    const db = ctx.databases.group(groupId, 'cluster0');
    const logs = memoryLogger();
    const names = async (collection: string) => (await db.collection(collection).indexes()).map((index) => index.name).sort();
    await db.collection('warehouse_storage_resets').createIndex({ storageId: 1 }, { name: 'storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    await db.collection('warehouse_storage_resets').createIndex({ storageId: 1, state: 1, finishedAt: -1 }, { name: 'storageId_1_state_1_finishedAt_-1' });
    await db.collection('warehouse_inventories').createIndex({ storageId: 1 }, { name: 'storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    // The build of the new indexes is still running: the new ones are not there, so the old ones stay.
    const building = refusing(db, 'IndexBuildAlreadyInProgress');
    assert.equal(await createWarehouseResetIndexes(building, groupId, logs.logger), true);
    assert.equal(await createWarehouseInventoryIndexes(building, groupId, logs.logger), true);
    assert.deepEqual(await names('warehouse_storage_resets'), ['_id_', 'storageId_1_active', 'storageId_1_state_1_finishedAt_-1']);
    assert.deepEqual(await names('warehouse_inventories'), ['_id_', 'storageId_1_active']);
    // The new ones appear (another instance built them): the same answer now drops the old ones, without waiting for the next start.
    await db.collection('warehouse_storage_resets').createIndex({ placeId: 1, storageId: 1 }, { name: 'placeId_1_storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    await db.collection('warehouse_storage_resets').createIndex({ placeId: 1, storageId: 1, state: 1, finishedAt: -1 }, { name: 'placeId_1_storageId_1_state_1_finishedAt_-1' });
    await db.collection('warehouse_inventories').createIndex({ placeId: 1, storageId: 1 }, { name: 'placeId_1_storageId_1_active', unique: true, partialFilterExpression: { active: true } });
    // A drop that fails for a real reason is logged and reported, so the guard tries again.
    const broken = refusing(db, 'IndexOptionsConflict', Object.assign(new Error('down'), { codeName: 'HostUnreachable' }));
    assert.equal(await createWarehouseResetIndexes(broken, groupId, logs.logger), false);
    assert.equal(await createWarehouseInventoryIndexes(broken, groupId, logs.logger), false);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 2);
    assert.equal(await createWarehouseResetIndexes(building, groupId, logs.logger), true);
    assert.equal(await createWarehouseInventoryIndexes(building, groupId, logs.logger), true);
    assert.deepEqual(await names('warehouse_storage_resets'), ['_id_', 'placeId_1_storageId_1_active', 'placeId_1_storageId_1_state_1_finishedAt_-1']);
    assert.deepEqual(await names('warehouse_inventories'), ['_id_', 'placeId_1_storageId_1_active']);
  });
});
