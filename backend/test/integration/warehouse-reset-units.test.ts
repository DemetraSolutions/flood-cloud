import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import type { Databases } from '../../src/db/databases.ts';
import { createWarehouseResetIndexes, createWarehouseResetIndexGuard } from '../../src/modules/warehouse/warehouse-reset.indexes.ts';
import { createResetRepository } from '../../src/modules/warehouse/warehouse-reset.repository.ts';
import { createResetRoutes } from '../../src/modules/warehouse/warehouse-reset.routes.ts';
import { decodeIdCursor, encodeIdCursor } from '../../src/modules/warehouse/warehouse-reset.schemas.ts';
import { createResetService } from '../../src/modules/warehouse/warehouse-reset.service.ts';
import type { ResetRepository } from '../../src/modules/warehouse/warehouse-reset.repository.ts';

/** The edges of the reset of a storage that a request cannot reach: a database that fails, the cursor, the limit of a user. */
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

/** The databases of the test with one method of one collection that fails with `error`. */
function failing(collection: string, method: string, error: unknown): Databases {
  const wrap = (db: Db): Db =>
    new Proxy(db, {
      get: (target, property) => {
        if (property !== 'collection') {
          return Reflect.get(target, property, target);
        }
        return (name: string) =>
          new Proxy(target.collection(name), {
            get: (inner, key) => (name === collection && key === method ? () => Promise.reject(error) : Reflect.get(inner, key, inner)),
          });
      },
    });
  const databases = Object.create(ctx.databases) as Databases;
  Object.defineProperty(databases, 'group', { value: (groupId: ObjectId, clusterId: string) => wrap(ctx.databases.group(groupId, clusterId)) });
  return databases;
}

describe('the cursor of the list of the jobs', () => {
  it('carries an id and refuses everything else', () => {
    const id = new ObjectId();
    assert.equal(decodeIdCursor(encodeIdCursor(id)).equals(id), true);
    const text = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const raw of ['%%', 'not json', Buffer.from('not json').toString('base64url'), text([1]), text(null), text({ ver: 1 }), text({ ver: 2, i: id.toHexString() }), text({ ver: 1, i: 'zz' }), text({ ver: 1, i: 5 })]) {
      assert.throws(() => decodeIdCursor(raw), { code: 'VALIDATION_ERROR' }, raw);
    }
  });
});

describe('the limit of a user', () => {
  it('counts by user, and has none for a request without one', () => {
    const rule = createResetRoutes({ create: () => undefined, get: () => undefined, list: () => undefined }, { begin: async () => ({ kind: 'new' as const, id: new ObjectId() }), complete: async () => undefined, abandon: async () => undefined } as never)[0]!.rateLimit![0]!;
    const userId = new ObjectId();
    assert.equal(rule.key({} as never, { locals: { auth: { userId } } } as never), userId.toHexString());
    assert.equal(rule.key({} as never, { locals: {} } as never), null);
  });
});

describe('the indexes of the resets', () => {
  it('are created once, and a failure that is not "there already" is logged and tried again later', async () => {
    const groupId = new ObjectId();
    const logs = memoryLogger();
    assert.equal(await createWarehouseResetIndexes(ctx.databases.group(groupId, 'cluster0'), groupId, logs.logger), true);
    assert.equal(await createWarehouseResetIndexes(ctx.databases.group(groupId, 'cluster0'), groupId, logs.logger), true);
    const index = (await ctx.databases.group(groupId, 'cluster0').collection('warehouse_storage_resets').indexes()).find((entry) => entry.name === 'placeId_1_storageId_1_active')!;
    assert.deepEqual([index.unique, index.partialFilterExpression, index.key], [true, { active: true }, { placeId: 1, storageId: 1 }]);
    const db = (error: unknown): Db => ({ collection: () => ({ createIndexes: async () => Promise.reject(error), createIndex: async () => Promise.reject(error), indexExists: async () => false }) }) as unknown as Db;
    assert.equal(await createWarehouseResetIndexes(db({ name: 'MongoServerError', code: 85, codeName: 'IndexOptionsConflict' }), groupId, logs.logger), true);
    assert.equal(await createWarehouseResetIndexes(db({ name: 'MongoServerError', code: 2 }), groupId, logs.logger), false);
    assert.equal(await createWarehouseResetIndexes(db(new Error('boom')), groupId, logs.logger), false);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 2);
  });

  it('are made by the guard once for each group and process', async () => {
    const groupId = new ObjectId();
    const owner = principalOf('SA', { groupId });
    const access = (await accessFor(owner, groupId))!;
    let clock = 0;
    const guard = createWarehouseResetIndexGuard(ctx.databases, memoryLogger().logger, () => clock);
    await guard.ensure(owner, access);
    await guard.ensure(owner, access);
    assert.equal((await ctx.databases.group(groupId, 'cluster0').collection('warehouse_storage_resets').indexes()).length, 3);
    clock += 1;
  });
});

describe('the repository of the resets', () => {
  const place = new ObjectId();
  const storage = new ObjectId();
  async function open(databases: Databases = ctx.databases) {
    const groupId = new ObjectId();
    const owner = principalOf('SA', { groupId });
    return { owner, access: (await accessFor(owner, groupId))!, repository: createResetRepository(databases) };
  }

  it('answers null when an estimate takes too long, and fails on any other error', async () => {
    const timeout = Object.assign(new Error('time limit'), { code: 50 });
    const { owner, access } = await open();
    const slow = createResetRepository(failing('warehouse', 'countDocuments', timeout));
    assert.equal(await slow.countMovements(owner, access, { placeId: place, storageId: storage }, new ObjectId()), null);
    const slowProducts = createResetRepository(failing('products', 'countDocuments', timeout));
    assert.equal(await slowProducts.countStockedProducts(owner, access, place, storage), null);
    await assert.rejects(createResetRepository(failing('warehouse', 'countDocuments', new Error('down'))).countMovements(owner, access, { placeId: place, storageId: storage }, new ObjectId()), /down/);
    await assert.rejects(createResetRepository(failing('products', 'countDocuments', new Error('down'))).countStockedProducts(owner, access, place, storage), /down/);
  });

  it('inserts a job, tells a second active one for the storage, and fails on any other error', async () => {
    const { owner, access, repository } = await open();
    await createWarehouseResetIndexes(ctx.databases.group(access.groupId, access.clusterId), access.groupId, memoryLogger().logger);
    const fields = (): Parameters<ResetRepository['insert']>[2] => ({ _id: new ObjectId(), placeId: place, storageId: storage, companyId: new ObjectId(), storageName: 'Shop', requestedBy: owner.userId, requestedByRole: 'SA', createdAt: new Date() });
    assert.equal(await repository.insert(owner, access, fields()), true);
    assert.equal(await repository.insert(owner, access, fields()), false);
    const broken = createResetRepository(failing('warehouse_storage_resets', 'insertOne', new Error('down')));
    await assert.rejects(broken.insert(owner, access, fields()), /down/);
  });
});

describe('the name of a storage', () => {
  it('is read from the copy of the place, and is null for a storage or a place that is not there and empty for a storage with no name', async () => {
    const groupId = new ObjectId();
    const owner = principalOf('SA', { groupId });
    const access = (await accessFor(owner, groupId))!;
    const [named, nameless, nothing] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const [withStorages, without] = [new ObjectId(), new ObjectId()];
    await ctx.databases.common().collection('places').insertMany([
      { _id: withStorages, groupId, storages: [{ id: named, name: 'Shop ', cash: true }, { id: nameless, cash: true }, 'bad', null] },
      { _id: without, groupId },
    ]);
    const repository = createResetRepository(ctx.databases);
    assert.equal(await repository.readStorageName(owner, access, withStorages, named), 'Shop ');
    assert.equal(await repository.readStorageName(owner, access, withStorages, nameless), '');
    assert.equal(await repository.readStorageName(owner, access, withStorages, nothing), null);
    assert.equal(await repository.readStorageName(owner, access, without, named), null);
    assert.equal(await repository.readStorageName(owner, access, new ObjectId(), named), null);
  });
});

describe('the service of the resets', () => {
  it('forgets the pointer and refuses when another request took the storage first, and fails, leaving nothing behind, when the start cannot be recorded', async () => {
    const groupId = new ObjectId();
    const owner = principalOf('SA', { groupId });
    const access = (await accessFor(owner, groupId))!;
    const place = new ObjectId();
    const storage = new ObjectId();
    const removed: string[] = [];
    const repository = {
      ...createResetRepository(ctx.databases),
      readStorageName: async () => 'Shop',
      findActive: async () => null,
      insert: async () => false,
    } as ResetRepository;
    const build = (record: () => Promise<void>, insert: ResetRepository['insert']) =>
      createResetService({
        repository: { ...repository, insert, findOne: async () => ({ _id: new ObjectId(), state: 'queued' }) },
        directory: { findPlaces: async () => [{ id: place, companyId: new ObjectId() }] } as never,
        source: { findCompany: async () => ({}) } as never,
        indexes: { ensure: async () => undefined },
        warehouseIndexes: { ensure: async () => undefined },
        inventoryActive: async () => false,
        jobs: { add: async () => undefined, remove: async (ref) => void removed.push(ref.jobId.toHexString()), kick: () => undefined },
        activityLog: { ...memoryActivityLog(), record },
        now: Date.now,
      });
    const body = { placeId: place, storageId: storage, storageName: 'Shop' };
    const client = { requestId: 'r', ip: '10.0.0.1', userAgent: null };
    await assert.rejects(build(async () => undefined, async () => false).create(owner, access, body, client), { code: 'CONFLICT' });
    assert.equal(removed.length, 1);
    // A failure of the log fails the request, and no job and no pointer are left: the reset never starts untraced.
    const pointers: string[] = [];
    const failing = createResetService({
      repository: { ...repository, insert: async () => true },
      directory: { findPlaces: async () => [{ id: place, companyId: new ObjectId() }] } as never,
      source: { findCompany: async () => ({}) } as never,
      indexes: { ensure: async () => undefined },
      warehouseIndexes: { ensure: async () => undefined },
      inventoryActive: async () => false,
      jobs: { add: async (ref) => void pointers.push(ref.jobId.toHexString()), remove: async () => undefined, kick: () => undefined },
      activityLog: { ...memoryActivityLog(), record: () => Promise.reject(new Error('log down')) },
      now: Date.now,
    });
    await assert.rejects(failing.create(owner, access, body, { ...client, ip: null }), /log down/);
    assert.deepEqual(pointers, []);
    const created = await build(async () => undefined, async () => true).create(owner, access, body, { ...client, ip: null });
    assert.equal(created.state, 'queued');
  });
});

describe('the name of who asked for a reset', () => {
  const owner = principalOf('SA', { groupId: new ObjectId() });
  const client = {
    list: async () => [] as Document[],
    findOne: async () => null,
  };
  const build = (jobs: Document[], authors?: { authorNames(access: unknown, ids: readonly ObjectId[]): Promise<Map<string, string>> }) =>
    createResetService({
      repository: { ...client, list: async () => jobs, findOne: async () => jobs[0] ?? null } as unknown as ResetRepository,
      directory: {} as never,
      source: {} as never,
      indexes: { ensure: async () => undefined },
      warehouseIndexes: { ensure: async () => undefined },
      ...(authors === undefined ? {} : { authors: authors as never }),
      inventoryActive: async () => false,
      jobs: { add: async () => undefined, remove: async () => undefined, kick: () => undefined },
      activityLog: memoryActivityLog(),
      now: Date.now,
    });

  it('is read with one query for the whole page, once for each distinct user, and is null for a job with no author or an author nobody names', async () => {
    const [anna, gone] = [new ObjectId(), new ObjectId()];
    const job = (requestedBy?: ObjectId): Document => ({ _id: new ObjectId(), state: 'queued', ...(requestedBy === undefined ? {} : { requestedBy }) });
    const asked: string[][] = [];
    const authors = { authorNames: async (_access: unknown, ids: readonly ObjectId[]) => (asked.push(ids.map((id) => id.toHexString())), new Map([[anna.toHexString(), 'Anna Verdi']])) };
    const page = await build([job(anna), job(gone), job(), job(anna)], authors).list(owner, {} as never, {});
    assert.deepEqual(page.items.map((item) => [item.requestedBy === null ? null : item.requestedBy.length, item.requestedByName]), [[24, 'Anna Verdi'], [24, null], [null, null], [24, 'Anna Verdi']]);
    assert.deepEqual(asked, [[anna.toHexString(), gone.toHexString()]]);
    const one = await build([job(anna)], authors).get(owner, {} as never, new ObjectId());
    assert.equal(one.requestedByName, 'Anna Verdi');
    assert.equal(asked.length, 2);
  });

  it('is null where the service has no source of names', async () => {
    const page = await build([{ _id: new ObjectId(), state: 'queued', requestedBy: new ObjectId() }]).list(owner, {} as never, {});
    assert.equal(page.items[0]!.requestedByName, null);
  });
});
