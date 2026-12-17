import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db, Document, Filter } from 'mongodb';
import { COLLECTIONS } from '../../src/db/collections.ts';
import { indexedText } from '../../src/db/indexed-text.ts';
import { ensureIndexes } from '../../src/db/indexes.ts';
import { createDealersRepository } from '../../src/modules/dealers/dealers.repository.ts';
import { createDocumentsIndexes, createIdempotencyIndex, createPassiveIndexes } from '../../src/modules/documents/documents.indexes.ts';
import { createPassiveRepository } from '../../src/modules/documents/documents.passive.repository.ts';
import { createOAuthGrantsRepository } from '../../src/modules/mcp-oauth/oauth-grants.repository.ts';
import { createPosRecordIndexes } from '../../src/modules/pos-records/pos-records.indexes.ts';
import { POS_RECORD_KINDS, POS_RECORD_SPECS } from '../../src/modules/pos-records/pos-records.kinds.ts';
import { createSalesKeyIndexGuard } from '../../src/modules/sales/sales.key-index.ts';
import { createSalesWriteRepository } from '../../src/modules/sales/sales.write.repository.ts';
import { createIntegrationOrdersIndexes } from '../../src/modules/store-integration-orders/store-integration-orders.indexes.ts';
import { createStoreIntegrationOrdersRepository } from '../../src/modules/store-integration-orders/store-integration-orders.repository.ts';
import { createStorePosRecordsRepository } from '../../src/modules/store-pos-records/store-pos-records.repository.ts';
import { createTableStatesIndexes } from '../../src/modules/store-table-states/store-table-states.indexes.ts';
import { createStoreTableStatesRepository } from '../../src/modules/store-table-states/store-table-states.repository.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The lookups by a text with a partial index read only what they look for: the repositories run for real, and the profiler of the server says how many documents each operation examined. */
const MANY = 300;
const groupId = new ObjectId();
const placeId = new ObjectId();
const caller = principalOf('SA', { groupId });
const key = (index: number | string): string => `${placeId.toHexString()}|K-${String(index)}`;
const { logger } = memoryLogger();
let ctx: TestDatabases;
let access: GroupAccess;
let db: Db;

const many = (build: (index: number) => Document): Document[] => Array.from({ length: MANY }, (_, index) => build(index));

/** Runs the work with the profiler on and returns the most documents one operation on the collection examined. */
async function examined(target: Db, collection: string, work: () => Promise<unknown>): Promise<number> {
  await target.command({ profile: 0 });
  await target.collection('system.profile').drop();
  await target.command({ profile: 2 });
  try {
    await work();
  } finally {
    await target.command({ profile: 0 });
  }
  const operations = await target.collection('system.profile').find({ ns: `${target.databaseName}.${collection}`, docsExamined: { $exists: true } }).toArray();
  assert.ok(operations.length > 0, `the profiler saw no operation on ${collection}`);
  return Math.max(...operations.map((operation) => operation['docsExamined'] as number));
}

before(async () => {
  ctx = await openTestDatabases();
  access = (await accessFor(caller, groupId))!;
  db = ctx.databases.group(groupId, 'cluster0');
  await ensureIndexes(ctx.databases, COLLECTIONS);
});
after(async () => ctx.cleanup());

describe('the condition on a text with a partial index', () => {
  it('finds what the equality finds, through the index, and an upsert writes the text', async () => {
    const collection = db.collection('rooms');
    await collection.createIndex({ name: 1 }, { name: 'probe', partialFilterExpression: { name: { $type: 'string' } } });
    await collection.insertMany(many((index) => ({ name: `n-${String(index)}` })));
    const docs = async (filter: Filter<Document>) => ((await collection.find(filter).explain('executionStats')) as Document)['executionStats'].totalDocsExamined;
    assert.deepEqual([await docs({ name: 'n-7' }), await docs({ name: indexedText('n-7') })], [MANY, 1]);
    await collection.updateOne({ name: indexedText('new') }, { $set: { a: 1 } }, { upsert: true });
    const { _id, ...made } = (await collection.findOne({ name: 'new' }))!;
    assert.deepEqual([_id instanceof ObjectId, made], [true, { name: 'new', a: 1 }]);
    await collection.drop();
  });
});

describe('the lookups by key of the group database', () => {
  it('finds a sale by its key, and by the key or the timestampId', async () => {
    assert.equal(await createSalesKeyIndexGuard(ctx.databases, logger).ensure(caller, access), true);
    await db.collection('sales').insertMany(many((index) => ({ placeId, timestampId: `K-${String(index)}`, floodCloud: { key: key(index) } })));
    const repository = createSalesWriteRepository(ctx.databases);
    assert.equal(await examined(db, 'sales', async () => assert.equal((await repository.findByKey(caller, access, placeId, 'K-7'))?.['timestampId'], 'K-7')), 1);
    // The one document is examined once per branch of the `$or` at most.
    const either = { $or: [{ 'floodCloud.key': indexedText(key(7)) }, { timestampId: 'K-7', placeId: { $in: [placeId, placeId.toHexString()] } }] };
    assert.ok((await examined(db, 'sales', async () => assert.equal((await db.collection('sales').find(either).toArray()).length, 1))) <= 2);
  });

  it('reads, replaces, creates and deletes the state of a table', async () => {
    assert.equal(await createTableStatesIndexes(db, groupId, logger), true);
    await db.collection('rooms').insertMany(many((index) => ({ placeId, table: { originalTable: { id: `K-${String(index)}` } }, floodCloud: { key: key(index), savedAt: index } })));
    const repository = createStoreTableStatesRepository(ctx.databases);
    assert.equal(await examined(db, 'rooms', async () => assert.equal(await repository.findSavedAt(caller, access, placeId, key(7)), 7)), 1);
    const document = (id: string) => ({ placeId, table: { originalTable: { id } }, floodCloud: { key: key(id.slice(2)), savedAt: 999 } });
    assert.equal(await examined(db, 'rooms', () => repository.replace(caller, access, placeId, key(7), document('K-7'))), 1);
    assert.equal(await examined(db, 'rooms', () => repository.replace(caller, access, placeId, key('new'), document('K-new'))), 0);
    const { _id, ...made } = (await db.collection('rooms').findOne({ 'floodCloud.key': key('new') }))!;
    assert.deepEqual([_id instanceof ObjectId, made], [true, { ...document('K-new'), floodCloud: { ...document('K-new').floodCloud, rev: 1 } }]);
    assert.ok((await examined(db, 'rooms', async () => assert.equal(await repository.remove(caller, access, placeId, 'K-8'), 1))) <= 2);
    assert.equal(await db.collection('rooms').countDocuments({}), MANY);
  });

  it('finds a closure, a shift and a work shift', async () => {
    assert.equal(await createPosRecordIndexes(db, groupId, logger), true);
    const repository = createStorePosRecordsRepository(ctx.databases);
    for (const kind of POS_RECORD_KINDS) {
      const { collection } = POS_RECORD_SPECS[kind];
      await db.collection(collection).insertMany(many((index) => ({ placeId, floodCloud: { key: key(index) } })));
      assert.equal(await examined(db, collection, async () => assert.notEqual(await repository.findByKey(caller, access, kind, key(7), { _id: 1 }), null)), 1, kind);
    }
  });

  it('reads, replaces, creates and deletes an order of the integrations', async () => {
    assert.equal(await createIntegrationOrdersIndexes(db, groupId, logger), true);
    await db.collection('integration_orders').insertMany(many((index) => ({ placeId, floodCloud: { key: key(index), storeOrderId: `K-${String(index)}` } })));
    const repository = createStoreIntegrationOrdersRepository(ctx.databases);
    const write = (id: string) => repository.write(caller, access, placeId, id, { set: { received: true }, unset: [] }, new Date());
    assert.equal(await examined(db, 'integration_orders', async () => assert.notEqual(await repository.findOne(caller, access, placeId, 'K-7'), null)), 1);
    assert.equal(await examined(db, 'integration_orders', async () => assert.equal((await write('K-7'))!.created, false)), 1);
    assert.equal(await examined(db, 'integration_orders', async () => assert.equal((await write('K-new'))!.created, true)), 0);
    assert.equal((await db.collection('integration_orders').findOne({ 'floodCloud.storeOrderId': 'K-new' }))!['floodCloud'].key, key('new'));
    assert.equal(await examined(db, 'integration_orders', () => repository.receipt(caller, access, placeId, 'K-9', undefined, undefined, new Date())), 1);
    assert.equal(await examined(db, 'integration_orders', () => repository.remove(caller, access, placeId, 'K-8')), 1);
    assert.equal(await db.collection('integration_orders').countDocuments({}), MANY);
  });

  it('finds a passive invoice by its key and a credit note by its idempotency id', async () => {
    assert.deepEqual([await createDocumentsIndexes(db, groupId, logger), await createIdempotencyIndex(db, groupId, logger), await createPassiveIndexes(db, groupId, logger)], [true, true, true]);
    await db.collection('documents').insertMany(many((index) => (index % 2 === 0 ? { type: 'passive-invoice', floodCloud: { passive: { key: key(index) } } } : { type: 'credit-note', floodCloud: { idempotencyId: key(index) } })));
    const repository = createPassiveRepository(ctx.databases);
    assert.equal(await examined(db, 'documents', async () => assert.notEqual(await repository.findDuplicate(caller, access, key(8)), null)), 1);
    const note = { $and: [{}, { type: 'credit-note', 'floodCloud.idempotencyId': indexedText(key(9)) }] };
    assert.equal(await examined(db, 'documents', async () => assert.notEqual(await db.collection('documents').findOne(note), null)), 1);
  });
});

describe('the lookups by text of the common database', () => {
  it('finds a grant by its access token and by its refresh token, current or rotated', async () => {
    const common = ctx.databases.common();
    await common.collection('mcpOAuthGrants').insertMany(many((index) => ({ codeHash: `c-${String(index)}`, accessHash: `a-${String(index)}`, refreshHash: `r-${String(index)}`, previousRefreshHashes: [`p-${String(index)}`], userId: new ObjectId(), slot: 0 })));
    const repository = createOAuthGrantsRepository(ctx.databases);
    assert.equal(await examined(common, 'mcpOAuthGrants', async () => assert.notEqual(await repository.findByAccessHash('a-7'), null)), 1);
    assert.equal(await examined(common, 'mcpOAuthGrants', async () => assert.equal((await repository.findByRefreshHash('r-7'))?.kind, 'current')), 1);
    assert.equal(await examined(common, 'mcpOAuthGrants', async () => assert.equal((await repository.findByRefreshHash('p-7'))?.kind, 'rotated')), 1);
    assert.equal(await repository.findByAccessHash('missing'), null);
  });

  it('finds a dealer by its VAT number', async () => {
    const common = ctx.databases.common();
    await common.collection('dealers').insertMany(many((index) => ({ vatNumber: `IT${String(index)}` })));
    const repository = createDealersRepository(ctx.databases);
    assert.equal(await examined(common, 'dealers', async () => assert.equal(await repository.isVatTaken('IT7'), true)), 1);
    assert.equal(await repository.isVatTaken('none'), false);
  });
});
