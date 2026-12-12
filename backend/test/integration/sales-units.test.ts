import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { createSalesIndexes, createSalesIndexGuard, SALES_CUSTOMER_INDEX, SALES_INDEX_RETRY_MS, SALES_REPLACED_CUSTOMER_INDEX, SALES_LIST_INDEX } from '../../src/modules/sales/sales.indexes.ts';
import { salesFilter } from '../../src/modules/sales/sales.filters.ts';
import { createStatsIndexes, STATS_CUSTOMER_SALES_INDEX } from '../../src/modules/stats/stats.indexes.ts';
import { createSalesRepository } from '../../src/modules/sales/sales.repository.ts';
import { createSalesService } from '../../src/modules/sales/sales.service.ts';
import type { SalesRepository } from '../../src/modules/sales/sales.repository.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';

const hex = (id: ObjectId) => id.toHexString();
const expired = new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });
const failing = (error: unknown) => ({ collection: () => ({ createIndex: () => Promise.reject(error), indexExists: async () => false }) }) as never;

describe('the indexes of the reads of the sales (the purchases of a customer and the list)', () => {
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());

  it('is the partial index of the CRM (the same key, name and condition), not unique: the sales module no longer creates a second one on the customer', () => {
    assert.equal(SALES_CUSTOMER_INDEX, STATS_CUSTOMER_SALES_INDEX);
    assert.deepEqual([SALES_CUSTOMER_INDEX.key, SALES_CUSTOMER_INDEX.options], [{ 'customer._id': 1, date: 1 }, { name: 'customer._id_1_date_1', partialFilterExpression: { 'customer._id': { $exists: true } } }]);
    // The index of the list is the order of the list, not unique and not partial.
    assert.deepEqual([Object.entries(SALES_LIST_INDEX.key), SALES_LIST_INDEX.options], [[['date', -1], ['_id', -1]], { name: 'date_-1__id_-1' }]);
    assert.ok(Object.isFrozen(SALES_LIST_INDEX) && Object.isFrozen(SALES_LIST_INDEX.key) && Object.isFrozen(SALES_LIST_INDEX.options));
  });

  it('is created partial, is the same index the statistics create, and the index of before is dropped once it is there', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const sales = db.collection('sales');
    // A group that was read by customer before: it has the index this module used to create.
    await sales.createIndex({ 'customer._id': 1, date: -1 }, { name: 'customer._id_1_date_-1' });
    const logs = memoryLogger();
    assert.equal(await createSalesIndexes(db, group, logs.logger), true);
    assert.equal(await createStatsIndexes(db, group, logs.logger), true);
    assert.equal(await createSalesIndexes(db, group, logs.logger), true);
    assert.equal(logs.events.length, 0);
    const indexes = await sales.indexes();
    assert.deepEqual(indexes.map((index) => index.name).sort(), ['_id_', 'customer._id_1_date_1', 'date_-1__id_-1', 'placeId_1_date_1']);
    assert.deepEqual(indexes.find((index) => index.name === 'customer._id_1_date_1')!.partialFilterExpression, { 'customer._id': { $exists: true } });
    const list = indexes.find((index) => index.name === 'date_-1__id_-1')!;
    assert.deepEqual([Object.entries(list.key), list.unique, list.partialFilterExpression], [[['date', -1], ['_id', -1]], undefined, undefined]);
  });

  it('keeps the index of before while the one that replaces it is not built, and reports a drop that fails', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const sales = db.collection('sales');
    await sales.createIndex({ 'customer._id': 1, date: -1 }, { name: SALES_REPLACED_CUSTOMER_INDEX });
    const wrapped = (overrides: Record<string, unknown>): Db =>
      ({ collection: () => new Proxy(sales, { get: (target, key) => (typeof key === 'string' && key in overrides ? overrides[key] : Reflect.get(target, key, target).bind?.(target) ?? Reflect.get(target, key, target)) }) }) as unknown as Db;
    // The new index is being built: the creation answers so, nothing is listed yet and the old one stays.
    const building = memoryLogger();
    const inProgress = Object.assign(new Error('x'), { codeName: 'IndexBuildAlreadyInProgress', code: 85 });
    assert.equal(await createSalesIndexes(wrapped({ createIndex: async () => Promise.reject(inProgress) }), group, building.logger), true);
    assert.deepEqual(building.events.map((event) => event['level']), ['info', 'info']);
    assert.deepEqual((await sales.indexes()).map((index) => index.name), ['_id_', SALES_REPLACED_CUSTOMER_INDEX]);
    // The drop fails: logged without the message of the server, and the guard will try again.
    const dropLogs = memoryLogger();
    const refused = Object.assign(new Error('secret text of the server'), { name: 'MongoServerError', code: 13 });
    assert.equal(await createSalesIndexes(wrapped({ dropIndex: async () => Promise.reject(refused) }), group, dropLogs.logger), false);
    assert.deepEqual(dropLogs.events.map((event) => [event['level'], event['msg'], event['groupId'], event['index'], event['errorName'], event['errorCode']]), [['error', 'the replaced index of the sales could not be dropped', group.toHexString(), SALES_REPLACED_CUSTOMER_INDEX, 'MongoServerError', 13]]);
    assert.ok(!dropLogs.lines.join('').includes('secret text'));
    assert.equal(await createSalesIndexes(wrapped({ dropIndex: async () => Promise.reject(Object.assign(new Error('x'), { code: 'x' })) }), group, memoryLogger().logger), false);
    assert.ok((await sales.indexes()).some((index) => index.name === SALES_REPLACED_CUSTOMER_INDEX));
    // Then it goes through, and a second time there is nothing to drop.
    assert.equal(await createSalesIndexes(db, group, memoryLogger().logger), true);
    assert.equal(await createSalesIndexes(db, group, memoryLogger().logger), true);
    assert.ok(!(await sales.indexes()).some((index) => index.name === SALES_REPLACED_CUSTOMER_INDEX));
  });

  it('serves the reads by customer (the list, the summary and the search of a point of sale) although it is partial', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const sales = db.collection('sales');
    const customer = new ObjectId();
    const place = new ObjectId();
    await sales.insertMany(
      Array.from({ length: 400 }, (_, index) => ({
        date: new Date(Date.UTC(2026, 0, 1) + index * 60_000),
        placeId: place,
        receiptType: 'receipt',
        sType: false,
        ...(index % 40 === 0 ? { customer: { _id: index % 80 === 0 ? customer : customer.toHexString() } } : index % 2 === 0 ? { customer: {} } : {}),
      })),
    );
    await createSalesIndexes(db, group, memoryLogger().logger);
    const scope = principalOf('SA', { groupId: group }).scope;
    const stagesOf = (plan: Document): string[] => {
      const stages: string[] = [];
      const walk = (stage: Document | undefined): void => {
        if (stage !== undefined) {
          stages.push(typeof stage['indexName'] === 'string' ? `${String(stage['stage'])}:${stage['indexName']}` : String(stage['stage']));
          walk(stage['inputStage'] as Document | undefined);
          for (const child of (stage['inputStages'] as Document[] | undefined) ?? []) {
            walk(child);
          }
        }
      };
      walk(plan);
      return stages;
    };
    const list = await sales.find(salesFilter(scope, { contactId: customer }), { sort: { date: -1, _id: -1 }, limit: 51 }).explain('executionStats');
    assert.ok(stagesOf(list['queryPlanner'].winningPlan).includes('IXSCAN:customer._id_1_date_1'));
    assert.deepEqual([list['executionStats'].nReturned, list['executionStats'].totalDocsExamined], [10, 10]);
    const search = await sales.find({ $and: [{ placeId: { $in: [place, place.toHexString()] } }, { 'customer._id': customer }] }, { limit: 10 }).explain('executionStats');
    assert.ok(stagesOf(search['queryPlanner'].winningPlan).includes('IXSCAN:customer._id_1_date_1'));
    assert.equal(search['executionStats'].totalDocsExamined, 5);
    // The list with no customer (the very filter and sort of the repository, first page and a following one): read in the order of the index of the list, no sort in memory, and it stops at the limit.
    const cursorAt = { date: new Date(Date.UTC(2026, 0, 1) + 200 * 60_000), id: new ObjectId('ffffffffffffffffffffffff') };
    for (const [what, filter, limit] of [['first page', salesFilter(scope, {}), 51], ['next page', salesFilter(scope, {}, cursorAt), 51], ['export batch of a period', salesFilter(scope, { from: new Date(Date.UTC(2026, 0, 1, 1)), to: new Date(Date.UTC(2026, 0, 1, 5)) }), 101]] as const) {
      const page = await sales.find(filter, { sort: { date: -1, _id: -1 }, limit }).explain('executionStats');
      const stages = stagesOf(page['queryPlanner'].winningPlan);
      assert.ok(stages.includes('IXSCAN:date_-1__id_-1') && !stages.includes('SORT') && !stages.includes('COLLSCAN'), `${what}: ${stages.join(' > ')}`);
      assert.deepEqual([page['executionStats'].nReturned, page['executionStats'].totalKeysExamined <= limit + 1, page['executionStats'].totalDocsExamined <= limit + 1], [limit, true, true], what);
    }
    // Without the index the same page sorts the whole collection in memory.
    await sales.dropIndex('date_-1__id_-1');
    const before = stagesOf((await sales.find(salesFilter(scope, {}), { sort: { date: -1, _id: -1 }, limit: 51 }).explain('queryPlanner'))['queryPlanner'].winningPlan);
    assert.ok(before.includes('SORT') && before.includes('COLLSCAN'), before.join(' > '));
  });

  it('is created once per group and process, and a second creation next to it changes nothing and logs nothing', async () => {
    const logs = memoryLogger();
    const group = new ObjectId();
    const owner = principalOf('SA', { groupId: group });
    const access = (await accessFor(owner, group))!;
    let opened = 0;
    const counting = { ...ctx.databases, group: (...args: Parameters<typeof ctx.databases.group>) => ((opened += 1), ctx.databases.group(...args)) } as typeof ctx.databases;
    const guard = createSalesIndexGuard(counting, logs.logger);
    await Promise.all([guard.ensure(owner, access), guard.ensure(owner, access)]);
    await guard.ensure(owner, access);
    assert.equal(opened, 1);
    const sales = ctx.databases.group(group, 'cluster0').collection('sales');
    assert.deepEqual((await sales.indexes()).map((index) => index.name), ['_id_', 'customer._id_1_date_1', 'date_-1__id_-1']);
    // Another process (a new guard) finds it there and says nothing.
    await createSalesIndexGuard(ctx.databases, logs.logger).ensure(owner, access);
    await createSalesIndexes(ctx.databases.group(group, 'cluster0'), group, logs.logger);
    assert.equal(logs.events.length, 0);
    assert.equal((await sales.indexes()).length, 3);
    // Another group is checked on its own.
    const other = new ObjectId();
    const otherOwner = principalOf('SA', { groupId: other });
    await guard.ensure(otherOwner, (await accessFor(otherOwner, other))!);
    assert.equal(opened, 2);
  });

  it('says in the log, as information, that an index with the same keys under another name is there, and goes on', async () => {
    const group = new ObjectId();
    const sales = ctx.databases.group(group, 'cluster0').collection('sales');
    await sales.createIndex({ 'customer._id': 1, date: 1 }, { name: 'made_by_an_administrator', partialFilterExpression: { 'customer._id': { $exists: true } } });
    const logs = memoryLogger();
    await createSalesIndexes(ctx.databases.group(group, 'cluster0'), group, logs.logger);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['groupId'], event['index'], event['errorCode']]), [['info', hex(group), 'customer._id_1_date_1', 85]]);
    // The other index is created all the same.
    assert.deepEqual((await sales.indexes()).map((index) => index.name).sort(), ['_id_', 'date_-1__id_-1', 'made_by_an_administrator']);
  });

  it('tries again after at least ten minutes when the creation failed, and never when it worked or was there already', async () => {
    const group = new ObjectId();
    const owner = principalOf('SA', { groupId: group });
    const access = (await accessFor(owner, group))!;
    let attempts = 0;
    let outcome: unknown = new MongoServerError({ message: 'no', code: 13, codeName: 'Unauthorized' });
    const databases = { ...ctx.databases, group: () => ({ collection: () => ({ createIndex: () => ((attempts += 1), outcome === null ? Promise.resolve('ok') : Promise.reject(outcome)), indexExists: async () => false }) }) } as unknown as typeof ctx.databases;
    let clock = 1000;
    const logs = memoryLogger();
    const guard = createSalesIndexGuard(databases, logs.logger, () => clock);
    await Promise.all([guard.ensure(owner, access), guard.ensure(owner, access)]);
    assert.equal(attempts, 2);
    clock += SALES_INDEX_RETRY_MS - 1;
    await guard.ensure(owner, access);
    assert.equal(attempts, 2);
    clock += 1;
    await guard.ensure(owner, access);
    assert.equal(attempts, 4);
    // Still failing: waits again. Then it works, and is never tried again.
    clock += SALES_INDEX_RETRY_MS - 1;
    await guard.ensure(owner, access);
    assert.equal(attempts, 4);
    clock += 1;
    outcome = null;
    await guard.ensure(owner, access);
    assert.equal(attempts, 6);
    clock += 100 * SALES_INDEX_RETRY_MS;
    await guard.ensure(owner, access);
    assert.equal(attempts, 6);
    // Each attempt tries both indexes, whatever happens to the first.
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 4);
    // An index that is there already is not a failure to retry.
    outcome = new MongoServerError({ message: 'conflict', code: 85, codeName: 'IndexOptionsConflict' });
    const there = createSalesIndexGuard(databases, memoryLogger().logger, () => clock);
    attempts = 0;
    await there.ensure(owner, access);
    clock += 100 * SALES_INDEX_RETRY_MS;
    await there.ensure(owner, access);
    assert.equal(attempts, 2);
  });

  it('logs an error with the group and the kind of failure, never the text of the server, and never fails', async () => {
    const group = new ObjectId();
    for (const [error, level, code] of [
      [new MongoServerError({ message: 'secret detail of the server', code: 13, codeName: 'Unauthorized' }), 'error', 13],
      [new MongoServerError({ message: 'a build is running', code: 68, codeName: 'IndexBuildAlreadyInProgress' }), 'info', 68],
      [new MongoServerError({ message: 'conflict', code: 85, codeName: 'IndexOptionsConflict' }), 'info', 85],
      ['plain text', 'error', null],
      [{ codeName: 5 }, 'error', null],
    ] as const) {
      const logs = memoryLogger();
      assert.equal(await createSalesIndexes(failing(error), group, logs.logger), level === 'info');
      assert.deepEqual(logs.events.map((event) => [event['level'], event['groupId'], event['index'], event['errorCode']]), [[level, hex(group), 'customer._id_1_date_1', code], [level, hex(group), 'date_-1__id_-1', code]]);
      assert.ok(!logs.lines.join('').includes('secret detail'));
    }
  });
});

describe('the service of the sales over a repository that does not answer in time', () => {
  const groupId = new ObjectId();
  const principal = principalOf('SA', { groupId });
  let access: GroupAccess;
  const indexes = { ensure: () => new Promise<void>(() => undefined) };
  const users = { findById: async () => null };
  const unreadable = (error: unknown): SalesRepository => ({ find: () => Promise.reject(error), aggregate: () => Promise.reject(error), totals: () => Promise.reject(error), findOne: () => Promise.reject(error), findInvoice: () => Promise.reject(error), operators: () => Promise.reject(error), exportBatch: () => Promise.reject(error), count: () => Promise.reject(error), names: () => Promise.reject(error) });
  before(async () => {
    access = (await accessFor(principal, groupId))!;
  });

  it('does not wait for the index, and shows the names of the products in the first language when the user is gone', async () => {
    const sale: Document = { _id: new ObjectId(), date: new Date('2026-05-01T00:00:00Z'), products: [{ name: { fr: 'Pizza', it: 'Pizza it' }, qt: 1, price: { taxed: 3 } }] };
    const service = createSalesService({ repository: { find: async () => [sale], aggregate: async () => [sale], totals: async () => ({ count: 0, gross: 0, refunded: 0 }), findOne: async () => sale, findInvoice: async () => null, operators: async () => new Map(), exportBatch: async () => [], count: async () => 0, names: async () => ({ companies: new Map(), places: new Map(), categories: new Map() }) }, users, indexes });
    const contactId = new ObjectId();
    const page = await service.list(principal, access, { contactId });
    assert.equal(page.items.length, 1);
    assert.deepEqual(await service.summary(principal, access, { contactId }), { total: 0, count: 0, average: 0, refunded: 0 });
    assert.equal((await service.get(principal, access, sale['_id'] as ObjectId, 'exclude')).products[0]!.name, 'Pizza');
  });

  it('asks for the indexes at every list, summary and export, with or without a customer, and not for the detail of a sale', async () => {
    const sale: Document = { _id: new ObjectId(), date: new Date('2026-05-01T00:00:00Z'), products: [] };
    const asked: unknown[][] = [];
    const counting = { ensure: (...args: unknown[]) => (asked.push(args), new Promise<void>(() => undefined)) };
    const service = createSalesService({ repository: { find: async () => [sale], aggregate: async () => [sale], totals: async () => ({ count: 0, gross: 0, refunded: 0 }), findOne: async () => sale, findInvoice: async () => null, operators: async () => new Map(), exportBatch: async () => [], count: async () => 0, names: async () => ({ companies: new Map(), places: new Map(), categories: new Map() }) }, users, indexes: counting });
    await service.get(principal, access, sale['_id'] as ObjectId, 'exclude');
    assert.equal(asked.length, 0);
    await service.list(principal, access, {});
    await service.summary(principal, access, {});
    await service.export(principal, access, {} as never);
    await service.list(principal, access, { contactId: new ObjectId() });
    assert.equal(asked.length, 4);
    assert.ok(asked.every(([who, where]) => who === principal && where === access));
  });

  it('turns a read that exceeds its time limit into 503, never into an empty answer', async () => {
    const service = createSalesService({ repository: unreadable(expired), users, indexes });
    const contactId = new ObjectId();
    for (const read of [() => service.list(principal, access, { contactId }), () => service.summary(principal, access, { contactId }), () => service.get(principal, access, new ObjectId(), 'exclude')]) {
      await assert.rejects(read(), (error: unknown) => error === expired);
    }
    // The real repository maps the limit to the error of the API.
    const real = createSalesRepository({ ...ctxless(expired) } as never);
    await assert.rejects(real.find(principal, access, {}, 1), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    await assert.rejects(real.totals(principal, access, {}), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    await assert.rejects(real.findOne(principal, access, {}), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    await assert.rejects(real.findInvoice(principal, access, {}), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    await assert.rejects(real.operators(access, [new ObjectId()]), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    assert.deepEqual([...(await real.operators(access, []))], []);
  });
});

/** A `Databases` whose every read fails with the given error, as a read that exceeds its limit does. */
function ctxless(error: unknown) {
  const reads = {
    find: () => ({ toArray: () => Promise.reject(error) }),
    aggregate: () => ({ toArray: () => Promise.reject(error) }),
    findOne: () => Promise.reject(error),
  };
  const db = { collection: () => reads };
  return { group: () => db, common: () => db };
}
