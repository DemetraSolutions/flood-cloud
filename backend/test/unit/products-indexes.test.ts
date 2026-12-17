import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import type { Databases } from '../../src/db/databases.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { PRODUCT_TRACKING_INDEXES, createProductTrackingIndexGuard, createProductTrackingIndexes } from '../../src/modules/products/products.indexes.ts';
import { createStockTrackingGuard } from '../../src/modules/groups/groups.stock-tracking.ts';

/** The indexes of the tracked products (step LT4) with a database that answers as it is told to. */
const groupId = new ObjectId();
const dbThat = (create: (specs: unknown[]) => Promise<unknown>): Db => ({ collection: (name: string) => (name === 'products' ? { createIndexes: create } : assert.fail(name)) }) as unknown as Db;

describe('the indexes of the tracked products', () => {
  it('are non-unique and partial, one on the expiry of the lots, one on the serial numbers and one on the tracking', () => {
    assert.deepEqual(PRODUCT_TRACKING_INDEXES.map((index) => index.name), ['lots.expiry_1_partial', 'serials.number_1_partial', 'tracking_1__id_1_partial']);
    assert.ok(PRODUCT_TRACKING_INDEXES.every((index) => Object.keys(index.partial).length === 1));
  });

  it('are created in one call, and a build in progress is not a failure', async () => {
    const logs = memoryLogger();
    let received: unknown[] = [];
    assert.equal(await createProductTrackingIndexes(dbThat(async (specs) => void (received = specs)), groupId, logs.logger), true);
    assert.deepEqual((received as Array<{ name: string; partialFilterExpression: unknown }>).map((spec) => spec.name), PRODUCT_TRACKING_INDEXES.map((index) => index.name));
    assert.equal(await createProductTrackingIndexes(dbThat(() => Promise.reject(Object.assign(new Error('x'), { codeName: 'IndexBuildAlreadyInProgress' }))), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => event['level']), ['info']);
  });

  it('create them one by one after a conflict: one under another name is information, one that cannot be there is a warning and makes the answer false', async () => {
    for (const codeName of ['IndexOptionsConflict', 'IndexKeySpecsConflict']) {
      const logs = memoryLogger();
      const [first, second, third] = PRODUCT_TRACKING_INDEXES;
      const calls: string[][] = [];
      const stored = [{ key: first!.key, partialFilterExpression: first!.partial, name: 'made_by_an_administrator' }, { key: { other: 1 }, name: 'other' }];
      const db = {
        collection: () => ({
          indexes: async () => stored,
          createIndexes: async (specs: Array<{ name: string }>) => {
            calls.push(specs.map((spec) => spec.name));
            const name = specs[0]!.name;
            if (specs.length > 1 || name === first!.name || name === second!.name) {
              throw Object.assign(new Error('secret'), { codeName, name: 'MongoServerError', code: 85 });
            }
            if (name === third!.name) {
              return [];
            }
            return assert.fail(name);
          },
        }),
      } as unknown as Db;
      assert.equal(await createProductTrackingIndexes(db, groupId, logs.logger), false, codeName);
      assert.deepEqual(calls, [PRODUCT_TRACKING_INDEXES.map((index) => index.name), [first!.name], [second!.name], [third!.name]]);
      assert.deepEqual(logs.events.map((event) => [event['level'], event['index'] ?? null]), [['info', first!.name], ['warn', second!.name]]);
      assert.ok(!logs.lines.some((line) => line.includes('secret')));
    }
  });

  it('create them one by one and say true when all are there or under another name; false while one is being built and after any other failure of one', async () => {
    const logs = memoryLogger();
    const names = PRODUCT_TRACKING_INDEXES.map((index) => index.name);
    const outcomes = (codes: Array<string | null>): Db => {
      let call = 0;
      return {
        collection: () => ({
          indexes: async () => [],
          createIndexes: async () => {
            const code = call === 0 ? 'IndexKeySpecsConflict' : codes[call - 1];
            call += 1;
            if (code !== null) {
              throw Object.assign(new Error('secret'), { codeName: code });
            }
            return [];
          },
        }),
      } as unknown as Db;
    };
    assert.equal(await createProductTrackingIndexes(outcomes([null, 'IndexBuildAlreadyInProgress', null]), groupId, logs.logger), false);
    assert.equal(await createProductTrackingIndexes(outcomes([null, 'Other', null]), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['index'] ?? null]), [['info', names[1]], ['error', names[1]]]);
  });

  it('say false, with an error in the log, when the indexes cannot be read after a conflict', async () => {
    const logs = memoryLogger();
    const db = { collection: () => ({ indexes: () => Promise.reject(Object.assign(new Error('secret'), { name: 'MongoNetworkError' })), createIndexes: () => Promise.reject(Object.assign(new Error('secret'), { codeName: 'IndexOptionsConflict' })) }) } as unknown as Db;
    assert.equal(await createProductTrackingIndexes(db, groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => event['level']), ['error', 'error', 'error']);
    assert.ok(!logs.lines.some((line) => line.includes('secret')));
  });

  it('report a failure without the message of the driver, and answer false', async () => {
    const logs = memoryLogger();
    assert.equal(await createProductTrackingIndexes(dbThat(() => Promise.reject(Object.assign(new Error('secret'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createProductTrackingIndexes(dbThat(() => Promise.reject(Object.assign(new Error('secret'), { codeName: 'Other' }))), groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['errorCode'], event['groupId']]), [['error', 13, groupId.toHexString()], ['error', null, groupId.toHexString()]]);
    assert.ok(!logs.lines.some((line) => line.includes('secret')));
  });

  it('are ensured once per group by the guard, and started by the activation of the stock tracking without waiting', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let created = 0;
    const databases = { group: () => dbThat(async () => void (created += 1)) } as unknown as Databases;
    const guard = createProductTrackingIndexGuard(databases, memoryLogger().logger);
    await guard.ensure(principal, access);
    await guard.ensure(principal, access);
    assert.equal(created, 1);
    const started: string[] = [];
    const stockTracking = createStockTrackingGuard({ databases, storeKeys: { summariesOfPlaces: () => Promise.resolve([]) }, products: { hasTracked: () => Promise.resolve(false) }, indexes: { ensure: async () => void started.push('ensure') } });
    assert.equal(stockTracking.ensureIndexes(principal, access), undefined);
    assert.deepEqual(started, ['ensure']);
  });
});
