import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import type { Databases } from '../../src/db/databases.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { createGroupIndexGuard } from '../../src/shared/security/scope/group-index-guard.ts';
import { PRODUCT_SEARCH_INDEXES, createProductSearchIndexGuard, createProductSearchIndexes, withGlobalSearchIndexes, withProductSearchIndexes, withScanSearchIndexes } from '../../src/modules/products/products.search-indexes.ts';

/** The plain search indexes of the products of every group (step LT6) with a database that answers as it is told to. */
const groupId = new ObjectId();
const dbThat = (create: (specs: unknown[]) => Promise<unknown>, indexes: () => Promise<unknown[]> = async () => []): Db => ({ collection: (name: string) => (name === 'products' ? { createIndexes: create, indexes } : assert.fail(name)) }) as unknown as Db;
const conflict = (codeName: string) => Object.assign(new Error('secret'), { codeName, name: 'MongoServerError', code: 85 });

describe('the search indexes of the products', () => {
  it('are plain, with the keys and the names the legacy creates: neither partial nor unique', () => {
    assert.deepEqual(PRODUCT_SEARCH_INDEXES.map((index) => [index.name, index.key]), [['barcode.value_1', { 'barcode.value': 1 }], ['code_1', { code: 1 }]]);
  });

  it('are created in one call without options, and a build in progress is checked again later (false, information)', async () => {
    const logs = memoryLogger();
    let received: unknown[] = [];
    assert.equal(await createProductSearchIndexes(dbThat(async (specs) => void (received = specs)), groupId, logs.logger), true);
    assert.deepEqual(received, [{ key: { 'barcode.value': 1 }, name: 'barcode.value_1' }, { key: { code: 1 }, name: 'code_1' }]);
    assert.equal(await createProductSearchIndexes(dbThat(() => Promise.reject(conflict('IndexBuildAlreadyInProgress'))), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => event['level']), ['info']);
  });

  it('create them one by one after a conflict: the same key under another name is information, one that cannot be there is a warning and makes the answer false', async () => {
    for (const codeName of ['IndexOptionsConflict', 'IndexKeySpecsConflict']) {
      const logs = memoryLogger();
      const calls: string[][] = [];
      const stored = [{ key: { 'barcode.value': 1 }, name: 'made_by_an_administrator' }, { key: { code: 1 }, name: 'unique_code', unique: true }, { key: { other: 1 }, name: 'other' }];
      const db = dbThat(async (specs) => {
        calls.push((specs as Array<{ name: string }>).map((spec) => spec.name));
        throw conflict(codeName);
      }, async () => stored);
      assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), false, codeName);
      assert.deepEqual(calls, [['barcode.value_1', 'code_1'], ['barcode.value_1'], ['code_1']]);
      assert.deepEqual(logs.events.map((event) => [event['level'], event['index'] ?? null]), [['info', 'barcode.value_1'], ['warn', 'code_1']]);
      assert.ok(!logs.lines.some((line) => line.includes('secret')));
    }
    // A partial index of the same key is not a plain one either.
    const logs = memoryLogger();
    const partial = [{ key: { code: 1 }, name: 'partial_code', partialFilterExpression: { code: { $exists: true } } }];
    assert.equal(await createProductSearchIndexes(dbThat(() => Promise.reject(conflict('IndexOptionsConflict')), async () => partial), groupId, logs.logger), false);
  });

  it('say false when one by one one is being built or fails otherwise', async () => {
    const logs = memoryLogger();
    const outcomes = (codes: Array<string | null>): Db => {
      let call = 0;
      return dbThat(async () => {
        const code = call === 0 ? 'IndexKeySpecsConflict' : codes[call - 1];
        call += 1;
        if (code !== null) {
          throw conflict(code as string);
        }
        return [];
      });
    };
    assert.equal(await createProductSearchIndexes(outcomes([null, 'IndexBuildAlreadyInProgress']), groupId, logs.logger), false);
    assert.equal(await createProductSearchIndexes(outcomes([null, 'Other']), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['index'] ?? null]), [['info', 'code_1'], ['error', 'code_1']]);
  });

  it('say false, with an error in the log, when the indexes cannot be read after a conflict', async () => {
    const logs = memoryLogger();
    const db = dbThat(() => Promise.reject(conflict('IndexOptionsConflict')), () => Promise.reject(Object.assign(new Error('secret'), { name: 'MongoNetworkError' })));
    assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => event['level']), ['error', 'error']);
    assert.ok(!logs.lines.some((line) => line.includes('secret')));
  });

  it('report a failure without the message of the driver, and answer false', async () => {
    const logs = memoryLogger();
    assert.equal(await createProductSearchIndexes(dbThat(() => Promise.reject(Object.assign(new Error('secret'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createProductSearchIndexes(dbThat(() => Promise.reject(Object.assign(new Error('secret'), { codeName: 'Other' }))), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['errorCode'], event['groupId']]), [['error', 13, groupId.toHexString()], ['error', null, groupId.toHexString()]]);
    assert.ok(!logs.lines.some((line) => line.includes('secret')));
  });

  it('are ensured once per group by the guard, and tried again after ten minutes when they failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let created = 0;
    let fail = true;
    let clock = 0;
    const databases = {
      group: () =>
        dbThat(async () => {
          created += 1;
          if (fail) {
            throw new Error('x');
          }
        }),
    } as unknown as Databases;
    const guard = createProductSearchIndexGuard(databases, memoryLogger().logger, () => clock);
    await guard.ensure(principal, access);
    await guard.ensure(principal, access);
    assert.equal(created, 1);
    fail = false;
    clock = 10 * 60 * 1000 + 1;
    await guard.ensure(principal, access);
    await guard.ensure(principal, access);
    assert.equal(created, 2);
  });
});

describe('the guard of the indexes of a group', () => {
  it('logs a creation that rejects (the name only, never the message) and tries again after ten minutes, with or without a logger', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    const databases = { group: () => ({}) } as unknown as Databases;
    for (const withLogger of [true, false]) {
      const logs = memoryLogger();
      let calls = 0;
      let clock = 0;
      const guard = createGroupIndexGuard(databases, async () => { calls += 1; throw Object.assign(new Error('secret'), { name: 'MongoNetworkError' }); }, 10 * 60 * 1000, () => clock, withLogger ? logs.logger : undefined);
      await guard.ensure(principal, access);
      await guard.ensure(principal, access);
      assert.equal(calls, 1);
      clock = 10 * 60 * 1000 + 1;
      await guard.ensure(principal, access);
      assert.equal(calls, 2);
      assert.deepEqual(logs.events.map((event) => [event['level'], event['errorName']]), withLogger ? [['error', 'MongoNetworkError'], ['error', 'MongoNetworkError']] : []);
      assert.ok(!logs.lines.some((line) => line.includes('secret')));
    }
  });
});

describe('the decorators that start the guard', () => {
  const principal = principalOf('SA', { groupId });
  const setup = async () => {
    const access = (await accessFor(principal, groupId))!;
    const started: string[] = [];
    const guard = { ensure: async () => void started.push('ensure') };
    return { access, started, guard };
  };

  it('start it, without waiting, for the list with a search text, the creation and the modification of a product, and leave the other operations alone', async () => {
    const { access, started, guard } = await setup();
    const calls: string[] = [];
    const service = {
      list: async (_p: unknown, _a: unknown, query: { q?: string }) => void calls.push(`list:${String(query.q)}`),
      create: async () => void calls.push('create'),
      update: async () => void calls.push('update'),
      get: async () => void calls.push('get'),
    };
    const wrapped = withProductSearchIndexes(service as never, guard) as unknown as Record<string, (...args: unknown[]) => Promise<void>>;
    await wrapped['list']!(principal, access, {});
    assert.deepEqual(started, []);
    await wrapped['list']!(principal, access, { q: 'beer' });
    await wrapped['create']!(principal, access, {}, {});
    await wrapped['update']!(principal, access, new ObjectId(), 'v', {}, {});
    await wrapped['get']!();
    assert.deepEqual(started, ['ensure', 'ensure', 'ensure']);
    assert.deepEqual(calls, ['list:undefined', 'list:beer', 'create', 'update', 'get']);
  });

  it('start it before every scan and every global search of the products', async () => {
    const { access, started, guard } = await setup();
    const seen: unknown[][] = [];
    const scan = withScanSearchIndexes({ findByBarcodes: async (...args: unknown[]) => (seen.push(args), []) } as never, guard);
    await scan.findByBarcodes(principal, access, ['1'], null);
    const search = withGlobalSearchIndexes({ search: async (...args: unknown[]) => (seen.push(args), { exact: [], names: [] }) } as never, guard);
    await search.search(principal, access, 'text', 'it', ['products']);
    assert.deepEqual(started, ['ensure', 'ensure']);
    assert.deepEqual(seen.map((args) => args.slice(2)), [[['1'], null], ['text', 'it', ['products']]]);
  });
});
