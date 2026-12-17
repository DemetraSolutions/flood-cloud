import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { WAREHOUSE_INDEXES, WAREHOUSE_INDEX_RETRY_MS, WAREHOUSE_REPLACED_INDEXES, WAREHOUSE_STORAGE_INDEX, createWarehouseIndexGuard, createWarehouseIndexes } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { movementsFilter } from '../../src/modules/warehouse/warehouse.filters.ts';
import { costPipeline } from '../../src/modules/warehouse/warehouse.repository.ts';
import { createStockRepository } from '../../src/modules/stock/stock.repository.ts';

/** The indexes of the movements of the warehouse (steps MG1 to MG6): created once behind one guard, replaced without a gap, and every read of the module is served by one of them, in index order. */
const failing = (error: unknown) => ({ collection: () => ({ createIndexes: () => Promise.reject(error) }) }) as never;
const hex = (id: ObjectId) => id.toHexString();

/** The stages of a plan, an index scan with the name of its index (`IXSCAN:name`), whatever the shape of the explain (a find, or an aggregation that was or was not pushed down). */
function stagesOf(explained: Document): string[] {
  const stages: string[] = [];
  const walk = (stage: Document | undefined): void => {
    if (stage === undefined) {
      return;
    }
    stages.push(stage['stage'] === 'IXSCAN' || stage['stage'] === 'COUNT_SCAN' ? `${stage['stage'] as string}:${stage['indexName'] as string}` : (stage['stage'] as string));
    walk(stage['inputStage'] as Document | undefined);
    ((stage['inputStages'] as Document[] | undefined) ?? []).forEach(walk);
  };
  walk((explained['queryPlanner'] ?? (explained['stages'] as Document[])[0]!['$cursor'].queryPlanner).winningPlan as Document);
  return stages;
}

/** The documents and the keys a plan read. */
const effortOf = (explained: Document): { readonly keys: number; readonly docs: number } => {
  const stats = (explained['executionStats'] ?? (explained['stages'] as Document[])[0]!['$cursor'].executionStats) as Document;
  return { keys: stats['totalKeysExamined'] as number, docs: stats['totalDocsExamined'] as number };
};

/** A database whose collection answers `createIndexes` with the given failures in turn (the last one repeats) and passes every other call to the real one. */
const answering = (real: Db, answers: ReadonlyArray<{ codeName?: string; code?: number; name?: string }>, dropFailure?: Error): { readonly db: Db; readonly calls: () => number } => {
  let calls = 0;
  const db = {
    collection: (name: string) =>
      new Proxy(real.collection(name), {
        get: (target, key) => {
          if (key === 'createIndexes') {
            return async () => {
              const answer = answers[Math.min(calls, answers.length - 1)]!;
              calls += 1;
              return Promise.reject(Object.assign(new Error('refused'), answer));
            };
          }
          if (key === 'dropIndex' && dropFailure !== undefined) {
            return async () => Promise.reject(dropFailure);
          }
          const member = Reflect.get(target, key) as unknown;
          return typeof member === 'function' ? member.bind(target) : member;
        },
      }),
  } as unknown as Db;
  return { db, calls: () => calls };
};

describe('the indexes of the movements of the warehouse', () => {
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());
  const names = async (db: Db) => (await db.collection('warehouse').indexes()).map((index) => index.name).sort();
  const wanted = ['_id_', ...WAREHOUSE_INDEXES.map((index) => index.name)].sort();

  it('are created once per group and process, by one call, and a creation next to them changes nothing and logs nothing', async () => {
    const logs = memoryLogger();
    const group = new ObjectId();
    const owner = principalOf('SA', { groupId: group });
    const access = (await accessFor(owner, group))!;
    const guard = createWarehouseIndexGuard(ctx.databases, logs.logger);
    await Promise.all([guard.ensure(owner, access), guard.ensure(owner, access)]);
    const db = ctx.databases.group(group, 'cluster0');
    assert.deepEqual(await names(db), wanted);
    assert.equal(wanted.length, 14);
    // The two partial indexes of the movements of the legacy, with their conditions (the one of the sale holds only the movements whose `saleId` is an id).
    const stored = await db.collection('warehouse').indexes();
    assert.deepEqual(
      ['saleId_1_partial', 'documentId_1_partial'].map((name) => stored.find((index) => index.name === name)).map((index) => [index!.key, index!.partialFilterExpression]),
      [[{ saleId: 1 }, { saleId: { $gt: ObjectId.createFromHexString('000000000000000000000000') } }], [{ documentId: 1 }, { documentId: { $exists: true } }]],
    );
    assert.equal(await createWarehouseIndexes(db, group, logs.logger), true);
    assert.equal(logs.events.length, 0);
    const calls = answering(db, [{ codeName: 'HostUnreachable' }]);
    assert.equal(await createWarehouseIndexes(calls.db, group, logs.logger), false);
    assert.equal(calls.calls(), 1);
  });

  it('say, as information, that an index of the same key and condition exists under another name, and create all the others', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    await db.collection('warehouse').createIndex({ date: -1, _id: -1 }, { name: 'made_by_an_administrator' });
    const logs = memoryLogger();
    assert.equal(await createWarehouseIndexes(db, group, logs.logger), true);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['groupId'], event['index']]), [['info', hex(group), 'date_-1__id_-1']]);
    assert.deepEqual(await names(db), ['_id_', 'made_by_an_administrator', ...WAREHOUSE_INDEXES.filter((index) => index.name !== 'date_-1__id_-1').map((index) => index.name)].sort());
  });

  it('recognise a partial index whose condition holds an ObjectId under another name (information), and warn when the same key has another condition', async () => {
    const zero = ObjectId.createFromHexString('000000000000000000000000');
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    await db.collection('warehouse').createIndex({ saleId: 1 }, { name: 'made_by_an_administrator', partialFilterExpression: { saleId: { $gt: zero } } });
    const logs = memoryLogger();
    assert.equal(await createWarehouseIndexes(db, group, logs.logger), true);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['groupId'], event['index']]), [['info', hex(group), 'saleId_1_partial']]);
    assert.deepEqual(await names(db), ['_id_', 'made_by_an_administrator', ...WAREHOUSE_INDEXES.filter((index) => index.name !== 'saleId_1_partial').map((index) => index.name)].sort());
    // The same name with a condition on another id is not the same index.
    const other = new ObjectId();
    const otherDb = ctx.databases.group(other, 'cluster0');
    await otherDb.collection('warehouse').createIndex({ saleId: 1 }, { name: 'saleId_1_partial', partialFilterExpression: { saleId: { $gt: new ObjectId() } } });
    const warned = memoryLogger();
    assert.equal(await createWarehouseIndexes(otherDb, other, warned.logger), true);
    assert.deepEqual(warned.events.map((event) => [event['level'], event['index']]), [['warn', 'saleId_1_partial']]);
  });

  it('warn, with the name of the index and never the message of the server, when an index of the same name has another specification, and still create all the others', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    // The partial index of the suppliers made by hand without its condition: the same name, another specification (what the old version of this index looked like).
    await db.collection('warehouse').createIndex({ supplierId: 1, date: -1, _id: -1 }, { name: 'supplierId_1_date_-1__id_-1_partial' });
    const logs = memoryLogger();
    assert.equal(await createWarehouseIndexes(db, group, logs.logger), true);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['index'], event['groupId']]), [['warn', 'supplierId_1_date_-1__id_-1_partial', hex(group)]]);
    assert.equal(JSON.stringify(logs.events).includes('already exists'), false);
    assert.deepEqual(await names(db), wanted);
  });

  it('treat an index that is being built as information, one by one, and report a real failure of one of them', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const building = memoryLogger();
    assert.equal(await createWarehouseIndexes(answering(db, [{ codeName: 'IndexBuildAlreadyInProgress', code: 68 }]).db, group, building.logger), true);
    assert.deepEqual([...new Set(building.events.map((event) => event['level']))], ['info']);
    assert.equal(building.events.length, WAREHOUSE_INDEXES.length);
    const broken = memoryLogger();
    // The batch is refused as a conflict; the first index alone then fails for a real reason, the others are in conflict with nothing that exists.
    const mixed = answering(db, [{ codeName: 'IndexOptionsConflict', code: 85 }, { codeName: 'Unauthorized', code: 13, name: 'MongoServerError' }]);
    assert.equal(await createWarehouseIndexes(mixed.db, group, broken.logger), false);
    assert.equal(mixed.calls(), 1 + WAREHOUSE_INDEXES.length);
    assert.equal(broken.events.filter((event) => event['level'] === 'error').length, WAREHOUSE_INDEXES.length);
  });

  it('say in the log, as an error without the message of the server, that they could not be created, and are tried again after ten minutes', async () => {
    const group = new ObjectId();
    const owner = principalOf('SA', { groupId: group });
    const access = (await accessFor(owner, group))!;
    const logs = memoryLogger();
    let clock = 1000;
    let attempts = 0;
    const databases = { ...ctx.databases, group: () => ({ collection: () => ({ createIndexes: () => ((attempts += 1), Promise.reject(new MongoServerError({ message: 'secret detail', code: 13, codeName: 'Unauthorized' }))) }) }) } as unknown as typeof ctx.databases;
    const guard = createWarehouseIndexGuard(databases, logs.logger, () => clock);
    await guard.ensure(owner, access);
    await guard.ensure(owner, access);
    assert.equal(attempts, 1);
    clock += WAREHOUSE_INDEX_RETRY_MS + 1;
    await guard.ensure(owner, access);
    assert.equal(attempts, 2);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['errorCode']]), [['error', 13], ['error', 13]]);
    assert.equal(JSON.stringify(logs.events).includes('secret detail'), false);
    assert.equal(await createWarehouseIndexes(failing(new Error('plain')), group, logs.logger), false);
  });

  it('replace the old indexes: a group with the ones of the previous versions has only the new ones after the guard, and the old ones go only when their replacement exists', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const movements = db.collection('warehouse');
    // What the previous versions left: the one on the storage alone, the non-partial ones of the supplier and of the origin, the two of the inventory and of the reset keyed on the id, the oldest one on the storage alone.
    await movements.createIndexes([
      { key: { storageId: 1, date: -1, _id: -1 }, name: 'storageId_1_date_-1__id_-1' },
      { key: { supplierId: 1, date: -1, _id: -1 }, name: 'supplierId_1_date_-1__id_-1' },
      { key: { 'origin.kind': 1, date: -1, _id: -1 }, name: 'origin.kind_1_date_-1__id_-1' },
      { key: { 'floodCloud.inventory.id': 1, _id: 1 }, name: 'floodCloud.inventory.id_1__id_1', partialFilterExpression: { 'floodCloud.inventory.id': { $exists: true } } },
      { key: { placeId: 1, storageId: 1, _id: 1 }, name: 'placeId_1_storageId_1__id_1' },
      { key: { storageId: 1, _id: 1 }, name: 'storageId_1__id_1' },
    ]);
    assert.equal((await names(db)).length, 7);
    // The creation of the new ones is still being built: nothing of the old ones is dropped.
    const building = memoryLogger();
    assert.equal(await createWarehouseIndexes(answering(db, [{ codeName: 'IndexBuildAlreadyInProgress', code: 68 }]).db, group, building.logger), true);
    assert.equal((await names(db)).length, 7);
    const logs = memoryLogger();
    assert.equal(await createWarehouseIndexes(db, group, logs.logger), true);
    assert.deepEqual(await names(db), wanted);
    assert.equal(logs.events.length, 0);
    assert.deepEqual(WAREHOUSE_REPLACED_INDEXES.filter((index) => !wanted.includes(index.replacedBy)), []);
    assert.deepEqual(WAREHOUSE_REPLACED_INDEXES.filter((index) => wanted.includes(index.name)), []);
    // A drop that fails for a real reason is reported, so the guard tries again.
    await movements.createIndex({ storageId: 1, _id: 1 }, { name: 'storageId_1__id_1' });
    const refused = memoryLogger();
    assert.equal(await createWarehouseIndexes(answering(db, [{ codeName: 'IndexBuildAlreadyInProgress', code: 68 }], Object.assign(new Error('down'), { codeName: 'HostUnreachable' })).db, group, refused.logger), false);
    assert.equal(refused.events.filter((event) => event['level'] === 'error').length, 1);
  });

  describe('serve every read of the warehouse, in index order', () => {
    const group = new ObjectId();
    const place = new ObjectId();
    const otherPlaces = Array.from({ length: 9 }, () => new ObjectId());
    const storage = new ObjectId();
    const company = new ObjectId();
    const supplier = new ObjectId();
    const product = new ObjectId();
    const inventory = new ObjectId();
    const legacySale = new ObjectId();
    const legacyDocument = new ObjectId();
    let db: Db;
    before(async () => {
      db = ctx.databases.group(group, 'cluster0');
      const all = Array.from({ length: 400 }, (_, n) => {
        const load = n % 5 === 0 || n % 10 === 0;
        return {
          type: load ? 'L' : 'D',
          date: new Date(2026, 0, 1, 0, 0, n),
          companyId: n % 10 === 0 ? company : new ObjectId(),
          placeId: n % 10 === 0 ? place : otherPlaces[n % 9],
          storageId: n % 20 === 0 ? storage : new ObjectId(),
          ...(load ? { supplierId: supplier } : {}),
          ...(n % 2 === 0 ? { origin: { kind: n % 4 === 0 ? 'sale' : 'manual', id: new ObjectId(), seq: n } } : {}),
          ...(n % 50 === 0 ? { floodCloud: { inventory: { id: inventory, block: 1 } } } : {}),
          // The legacy writes `saleId: null` on every movement that is not of a sale, and `documentId` only on the ones of a document.
          saleId: n % 100 === 3 ? legacySale : n % 3 === 0 ? new ObjectId() : null,
          ...(n % 100 === 5 ? { documentId: legacyDocument } : n % 9 === 0 ? { documentId: new ObjectId() } : {}),
          rule: { quantity: '-' },
          records: [{ product: { _id: n % 7 === 0 ? product : new ObjectId() }, quantity: 1, value: -1 }],
        };
      });
      await db.collection('warehouse').insertMany(all);
      await createWarehouseIndexes(db, group, memoryLogger().logger);
    });
    const movements = () => db.collection('warehouse');
    const scope = { kind: 'group', groupId: group } as const;

    it('the list: every filter reads its own index, never the collection and never a sort in memory', async () => {
      const cases: Array<[string, Document, string]> = [
        ['the period and the order', { dateFrom: new Date(2026, 0, 1, 0, 1) }, 'date_-1__id_-1'],
        ['the company', { companyId: company }, 'companyId_1_date_-1__id_-1'],
        ['the point of sale', { placeId: place }, 'placeId_1_date_-1__id_-1'],
        ['the storage of a point of sale', { placeId: place, storageId: storage }, WAREHOUSE_STORAGE_INDEX],
        ['the supplier', { supplierId: supplier }, 'supplierId_1_date_-1__id_-1_partial'],
        ['the origin', { origin: 'manual' }, 'origin.kind_1_date_-1__id_-1_partial'],
        ['the product', { productId: product }, 'records.product._id_1_date_-1__id_-1'],
        ['the inventory session', { inventoryId: inventory }, 'floodCloud.inventory.id_1_date_-1__id_-1'],
        ['the supplier of a point of sale', { placeId: place, supplierId: supplier }, 'supplierId_1_date_-1__id_-1_partial'],
        ['the origin and the company', { companyId: company, origin: 'sale' }, 'origin.kind_1_date_-1__id_-1_partial'],
      ];
      for (const [what, filters, index] of cases) {
        const stages = stagesOf(await movements().find(movementsFilter(scope, filters, null)).sort({ date: -1, _id: -1 }).limit(51).explain('queryPlanner'));
        assert.ok(!stages.includes('COLLSCAN') && !stages.includes('SORT'), `${what}: ${stages.join(' > ')}`);
        if (what.includes(' and ') || what === 'the supplier of a point of sale') {
          // Two filters: the planner chooses the more selective of the two indexes, whichever it is.
          assert.ok(stages.some((stage) => stage.startsWith('IXSCAN:')), `${what}: ${stages.join(' > ')}`);
        } else {
          assert.ok(stages.includes(`IXSCAN:${index}`), `${what}: ${stages.join(' > ')}`);
        }
      }
      // The filter of the legacy movements (no origin) cannot use the partial index of the origins and reads in the order of the date.
      const legacy = stagesOf(await movements().find(movementsFilter(scope, { origin: 'legacy' }, null)).sort({ date: -1, _id: -1 }).limit(51).explain('queryPlanner'));
      assert.ok(legacy.includes('IXSCAN:date_-1__id_-1') && !legacy.includes('SORT'), legacy.join(' > '));
    });

    it('the costs: the recalculation of the products reads their loads and never their sales', async () => {
      const ids = [product, product.toHexString()];
      const explained = await movements().aggregate(costPipeline(ids, 100), { maxTimeMS: 10_000 }).explain('executionStats');
      const stages = stagesOf(explained);
      assert.ok(stages.includes('IXSCAN:records.product._id_1_date_-1_loads') && !stages.includes('COLLSCAN') && !stages.includes('SORT'), stages.join(' > '));
      // The loads of the product are what the index holds: the sales of the same product (400/7 products, 4/5 of them sales) are never read.
      const loads = await movements().countDocuments({ type: 'L', 'records.product._id': product });
      assert.ok(loads > 0 && effortOf(explained).docs <= loads, `${String(effortOf(explained).docs)} documents for ${String(loads)} loads`);
    });

    it('the stock at a date and the inventory of a session read their indexes in order', async () => {
      const at = await movements().find({ $and: [{ placeId: place }, { storageId: storage }, { date: { $type: 'date', $lte: new Date(2026, 5, 1) } }, { 'records.product._id': { $in: [product, product.toHexString()] } }] }).explain('queryPlanner');
      assert.ok(!stagesOf(at).includes('COLLSCAN'), stagesOf(at).join(' > '));
      const ofSession = movements().find({ 'floodCloud.inventory.id': inventory }, { projection: { _id: 1 }, sort: { date: 1, _id: 1 }, limit: 100 });
      const stages = stagesOf(await ofSession.explain('queryPlanner'));
      assert.ok(stages.includes('IXSCAN:floodCloud.inventory.id_1_date_-1__id_-1') && !stages.includes('SORT') && !stages.includes('COLLSCAN'), stages.join(' > '));
      const counted = await db.command({ explain: { count: 'warehouse', query: { 'floodCloud.inventory.id': inventory } }, verbosity: 'queryPlanner' });
      assert.ok(stagesOf(counted).includes('COUNT_SCAN:floodCloud.inventory.id_1_date_-1__id_-1'), stagesOf(counted).join(' > '));
    });

    it('the blocks of the reset read the index of the storage from its keys: no sort, no document read to count, and the recomputation of the stock reads the same index', async () => {
      const before = ObjectId.createFromTime(Math.floor(Date.now() / 1000) + 3600);
      const either = (value: ObjectId) => ({ $in: [value, value.toHexString()] });
      const inStorage = { placeId: either(place), storageId: either(storage), _id: { $lt: before } };
      const block = await movements().find(inStorage, { projection: { _id: 1 }, limit: 50 }).explain('executionStats');
      const blockStages = stagesOf(block);
      assert.ok(blockStages.includes(`IXSCAN:${WAREHOUSE_STORAGE_INDEX}`) && !blockStages.includes('SORT') && !blockStages.includes('COLLSCAN') && !blockStages.includes('FETCH'), blockStages.join(' > '));
      assert.equal(effortOf(block).docs, 0);
      const counted = await db.command({ explain: { count: 'warehouse', query: inStorage }, verbosity: 'executionStats' });
      assert.ok(stagesOf(counted).includes(`IXSCAN:${WAREHOUSE_STORAGE_INDEX}`) && !stagesOf(counted).includes('FETCH'), stagesOf(counted).join(' > '));
      assert.equal(effortOf(counted).docs, 0);
      // The stock: the repository reads the movements of the storage through the same index, with the hint, and the sum is right.
      const recompute = await movements()
        .aggregate([{ $match: { placeId: { $in: [place, hex(place)] }, storageId: { $in: [storage, hex(storage)] }, 'records.product._id': { $in: [product, hex(product)] } } }, { $unwind: '$records' }], { hint: WAREHOUSE_STORAGE_INDEX })
        .explain('queryPlanner');
      assert.ok(stagesOf(recompute).includes(`IXSCAN:${WAREHOUSE_STORAGE_INDEX}`) && !stagesOf(recompute).includes('COLLSCAN'), stagesOf(recompute).join(' > '));
    });

    it('the movements the legacy wrote for a sale or for a document are read through the two partial indexes, by the very queries of the stock repository', async () => {
      const owner = principalOf('SA', { groupId: group });
      const access = (await accessFor(owner, group))!;
      // The repository runs over a database that records what it asks the `warehouse` collection, so the plans explained below are the ones of its own queries.
      const asked: { pipelines: Document[][]; filters: Document[] } = { pipelines: [], filters: [] };
      const recording = {
        ...ctx.databases,
        group: (...args: Parameters<typeof ctx.databases.group>) => {
          const real = ctx.databases.group(...args);
          return {
            collection: (name: string) =>
              new Proxy(real.collection(name), {
                get: (target, key) => {
                  const member = Reflect.get(target, key) as unknown;
                  if (key === 'aggregate') {
                    return (pipeline: Document[], options: Document) => (asked.pipelines.push(pipeline), target.aggregate(pipeline, options));
                  }
                  if (key === 'findOne') {
                    return (filter: Document, options: Document) => (asked.filters.push(filter), target.findOne(filter, options));
                  }
                  return typeof member === 'function' ? member.bind(target) : member;
                },
              }),
          };
        },
      } as unknown as typeof ctx.databases;
      const repository = createStockRepository(recording);
      // Four movements of the legacy sale (n = 3, 103, 203, 303), none with an origin: one row for each product, storage and place.
      assert.equal((await repository.legacyState(owner, access, { saleId: legacySale })).length, 4);
      assert.equal((await repository.legacyState(owner, access, { documentId: legacyDocument })).length, 4);
      assert.equal(await repository.hasDocumentMovements(owner, access, legacyDocument), true);
      assert.equal(await repository.hasDocumentMovements(owner, access, new ObjectId()), false);
      assert.deepEqual([asked.pipelines.length, asked.filters.length], [2, 2]);
      for (const [pipeline, index] of [[asked.pipelines[0]!, 'saleId_1_partial'], [asked.pipelines[1]!, 'documentId_1_partial']] as const) {
        const explained = await movements().aggregate(pipeline, { maxTimeMS: 10_000 }).explain('executionStats');
        const stages = stagesOf(explained);
        assert.ok(stages.includes(`IXSCAN:${index}`) && !stages.includes('COLLSCAN'), `${index}: ${stages.join(' > ')}`);
        assert.deepEqual(effortOf(explained), { keys: 4, docs: 4 }, index);
      }
      for (const filter of asked.filters) {
        const explained = await movements().find(filter, { projection: { _id: 1 }, limit: 1 }).explain('executionStats');
        const stages = stagesOf(explained);
        assert.ok(stages.includes('IXSCAN:documentId_1_partial') && !stages.includes('COLLSCAN'), stages.join(' > '));
        assert.ok(effortOf(explained).keys <= 1 && effortOf(explained).docs <= 1);
      }
      // The index of the sale holds only the movements whose `saleId` is an id: none of the `null` ones the legacy writes on every other movement.
      const held = await movements().find({ saleId: { $gt: ObjectId.createFromHexString('000000000000000000000000') } }).hint('saleId_1_partial').explain('executionStats');
      assert.equal(effortOf(held).keys, await movements().countDocuments({ saleId: { $type: 'objectId' } }));
      assert.ok(effortOf(held).keys < 400 / 2);
    });

    it('the recomputation of the stock of a storage gives the same sums with the index, with the hint, and without it (the hint falls back when the index is not there)', async () => {
      const bare = new ObjectId();
      const bareDb = ctx.databases.group(bare, 'cluster0');
      const owner = principalOf('SA', { groupId: bare });
      const access = (await accessFor(owner, bare))!;
      const bareStorage = new ObjectId();
      const bareProduct = new ObjectId();
      await bareDb.collection('products').insertOne({ _id: bareProduct, quantity: { [`__${hex(place)}`]: { [`__${hex(bareStorage)}`]: { value: 99 } } } });
      await bareDb.collection('warehouse').insertMany([
        { placeId: place, storageId: bareStorage, rule: { quantity: '+' }, records: [{ product: { _id: bareProduct }, value: 3 }] },
        { placeId: hex(place), storageId: hex(bareStorage), rule: { quantity: '-' }, records: [{ product: { _id: hex(bareProduct) }, quantity: 1 }] },
      ]);
      const repository = createStockRepository(ctx.databases);
      // No index of the warehouse yet: the hint is refused by the server and the read goes on without it.
      assert.deepEqual(await repository.recomputeStorageStock(owner, access, place, bareStorage, null, 10), { last: bareProduct, count: 1, serialsDropped: 0 });
      assert.equal((await bareDb.collection('products').findOne({ _id: bareProduct }))!['quantity'][`__${hex(place)}`][`__${hex(bareStorage)}`].value, 2);
      await createWarehouseIndexes(bareDb, bare, memoryLogger().logger);
      await bareDb.collection('products').updateOne({ _id: bareProduct }, { $set: { [`quantity.__${hex(place)}.__${hex(bareStorage)}.value`]: 99 } });
      assert.deepEqual(await repository.recomputeStorageStock(owner, access, place, bareStorage, null, 10), { last: bareProduct, count: 1, serialsDropped: 0 });
      assert.equal((await bareDb.collection('products').findOne({ _id: bareProduct }))!['quantity'][`__${hex(place)}`][`__${hex(bareStorage)}`].value, 2);
      // Another failure of the aggregation is not hidden by the fallback.
      const refusing = { ...ctx.databases, group: () => ({ collection: (name: string) => (name === 'warehouse' ? { aggregate: () => ({ toArray: () => Promise.reject(Object.assign(new Error('down'), { code: 13 })) }) } : bareDb.collection(name)) }) } as unknown as typeof ctx.databases;
      await assert.rejects(createStockRepository(refusing).recomputeStorageStock(owner, access, place, bareStorage, null, 10), { code: 13 });
    });
  });
});
