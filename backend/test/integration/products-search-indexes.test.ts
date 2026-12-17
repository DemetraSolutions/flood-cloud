import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Collection, Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { withScope } from '../../src/shared/security/scope/scope-filters.ts';
import { categoriesVisibleTo } from '../../src/modules/product-categories/categories.availability.ts';
import { PRODUCT_SEARCH_INDEXES, createProductSearchIndexes } from '../../src/modules/products/products.search-indexes.ts';
import type { StoreCaller } from '../../src/modules/product-catalog/caller.ts';

/** The plain indexes on `code` and `barcode.value` of every group (step LT6), over a real MongoDB: created like the legacy's, used by the lookups that exist for them, and a conflicting one is reported and never silent. */
let ctx: TestDatabases;
let db: Db;
let products: Collection<Document>;
const groupId = new ObjectId();
const placeId = new ObjectId();
const lotId = new ObjectId();
const store: StoreCaller = { kind: 'store', keyId: new ObjectId(), scope: { kind: 'store', groupId, companyId: new ObjectId(), placeId }, operator: null };

const plan = async (filter: Document): Promise<string> => JSON.stringify(((await products.find(filter).explain('queryPlanner')) as Document)['queryPlanner']['winningPlan']);
const assertIndexed = async (what: string, filter: Document, names: string[]): Promise<void> => {
  const text = await plan(filter);
  assert.ok(!text.includes('COLLSCAN'), `${what}: ${text}`);
  for (const name of names) {
    assert.ok(text.includes(`"indexName":"${name}"`), `${what}: ${text}`);
  }
};

before(async () => {
  ctx = await openTestDatabases();
  db = ctx.databases.group(groupId, 'cluster0');
  products = db.collection('products');
});
after(async () => ctx.cleanup());
beforeEach(async () => {
  await products.drop().catch(() => undefined);
  // Enough products that scanning them all is never the cheapest plan.
  await products.insertMany(Array.from({ length: 300 }, (_, n) => ({ code: `C-${String(n)}`, name: { it: `P${String(n)}` }, barcode: [{ value: `B-${String(n)}`, qtLoad: 1, qtSale: 1 }, ...(n === 7 ? [{ value: 'LT-7', qtLoad: 1, qtSale: 1, lotId }] : [])] })));
});

describe('the search indexes of the products over MongoDB', () => {
  it('are created plain, once and again, and the lookups that exist for them read the index and never the whole collection', async () => {
    const logs = memoryLogger();
    assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), true);
    assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), true);
    const stored = (await products.indexes()).filter((index) => index.name !== '_id_');
    assert.deepEqual(stored.map((index) => [index.name, index.key, index.unique, index.partialFilterExpression]), PRODUCT_SEARCH_INDEXES.map((index) => [index.name, index.key, undefined, undefined]));
    assert.deepEqual(logs.events, []);
    // The scan of a code of the store: the barcode, the trash and the perimeter of the key.
    await assertIndexed('scan', withScope(categoriesVisibleTo(store), { trash: { $ne: true }, 'barcode.value': { $in: ['B-5', '09501101530003'] } }), ['barcode.value_1']);
    // The check that a plain barcode is not the one of a lot.
    await assertIndexed('lot barcode', { trash: { $ne: true }, barcode: { $elemMatch: { value: { $in: ['B-5'] }, lotId: { $exists: true } } } }, ['barcode.value_1']);
    // The check that a code or a barcode is not used by another product.
    await assertIndexed('duplicates', { _id: { $ne: new ObjectId() }, trash: { $ne: true }, $or: [{ code: 'C-5' }, { 'barcode.value': { $in: ['B-5'] } }] }, ['barcode.value_1', 'code_1']);
    await assertIndexed('duplicate barcode', { _id: { $ne: new ObjectId() }, trash: { $ne: true }, $or: [{ 'barcode.value': { $in: ['B-5'] } }] }, ['barcode.value_1']);
    // The exact branch of the global search and of the list with a search text.
    await assertIndexed('search', { $and: [{ trash: { $ne: true } }, { $or: [{ type: 'product' }, { type: { $exists: false } }] }], $or: [{ code: 'C-5' }, { 'barcode.value': 'C-5' }] }, ['barcode.value_1', 'code_1']);
  });

  it('are created over indexes the legacy built (with `background: true`) without a conflict, a warning or a second copy', async () => {
    await products.createIndex({ 'barcode.value': 1 }, { name: 'barcode.value_1', background: true });
    await products.createIndex({ code: 1 }, { name: 'code_1', background: true });
    const logs = memoryLogger();
    assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), true);
    assert.deepEqual(logs.events, []);
    assert.deepEqual((await products.indexes()).map((index) => index.name).sort(), ['_id_', 'barcode.value_1', 'code_1']);
  });

  it('accept the same keys under another name as information, and report one that cannot be there (a unique code) with a warning, never silently', async () => {
    await products.createIndex({ code: 1 }, { name: 'code_1', unique: true });
    await products.createIndex({ 'barcode.value': 1 }, { name: 'by_barcode' });
    const logs = memoryLogger();
    assert.equal(await createProductSearchIndexes(db, groupId, logs.logger), false);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['index']]), [['info', 'barcode.value_1'], ['warn', 'code_1']]);
    assert.ok(!logs.lines.some((line) => line.includes('already exists with different options')));
  });
});
