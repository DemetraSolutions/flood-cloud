import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { addUser } from '../helpers/backoffice.ts';
import { accessFor } from '../helpers/group-access.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { stallIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { newKey, startWarehouseWorld, stockOf as stockDocument } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS } from '../../src/shared/http/idempotency.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import type { StockService } from '../../src/modules/stock/stock.service.ts';
import { createResetJob, DEFAULT_RESET_JOB_OPTIONS } from '../../src/modules/warehouse/warehouse-reset.job.ts';
import type { ResetJobOptions } from '../../src/modules/warehouse/warehouse-reset.job.ts';
import { createWarehouseResetIndexGuard } from '../../src/modules/warehouse/warehouse-reset.indexes.ts';
import { createResetRepository } from '../../src/modules/warehouse/warehouse-reset.repository.ts';
import type { ResetRepository } from '../../src/modules/warehouse/warehouse-reset.repository.ts';
import { createResetService, RESET_JOB_KIND } from '../../src/modules/warehouse/warehouse-reset.service.ts';
import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createGroupsRepository } from '../../src/shared/security/scope/groups.repository.ts';
import type { JobRef } from '../../src/shared/jobs/group-jobs.ts';

/** The reset of a storage (step MG6) over a real MongoDB: from the request to the end of the background job, and the executor taken apart (resume, two instances, a sale during the reset, a failure). */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (field: string, issue = 'incorrect') => [422, 'VALIDATION_ERROR', [{ field, issue }]] as const;
const conflict = (issue: string) => [409, 'CONFLICT', [{ field: 'storageId', issue }]] as const;

let productA: ObjectId;
let productB: ObjectId;
let productC: ObjectId;

/** A fresh administrator with the warehouse flags: the reset has a strict limit per user, so a test that asks for several uses its own. */
const newSa = async (): Promise<ObjectId> => (await addUser(ctx, w.world.office, { permissions: legacyPermissions({ status: false, modules: { warehouse: { r: true, w: true } } }) })).id;
const postReset = (actor: ObjectId, body: Document, key: string | null = newKey()) => w.call(actor, 'POST', `${root()}/storage-resets`, body, key === null ? {} : { 'idempotency-key': key });
const body = (extra: Document = {}): Document => ({ placeId: hex(w.place), storageId: hex(w.cashStorage), storageName: 'Shop', ...extra });
const adjust = (actor: ObjectId, product: ObjectId, counted: number, storage = w.cashStorage) =>
  w.call(actor, 'POST', `${root()}/adjustments`, { date: '2026-06-15T10:00:00.000Z', placeId: hex(w.place), storageId: hex(storage), lines: [{ productId: hex(product), countedQuantity: counted }] }, { 'idempotency-key': newKey() });
const leafOf = async (productId: ObjectId, storage = w.cashStorage): Promise<Document | undefined> => {
  const quantity = (await w.db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return (quantity[`__${hex(w.place)}`] as Document | undefined)?.[`__${hex(storage)}`] as Document | undefined;
};
const stockAt = async (productId: ObjectId, storage = w.cashStorage): Promise<number | undefined> => (await leafOf(productId, storage))?.['value'] as number | undefined;
const movements = (filter: Document = {}) => w.db().collection('warehouse').find(filter).toArray();
const jobs = () => w.db().collection('warehouse_storage_resets');
const events = (mark: number) => w.world.office.activity.entries.slice(mark);

/** Gives the movements of the group an id from an hour ago, in order: the reset deletes what was written before its cutoff, and a test writes everything now. */
async function age(): Promise<void> {
  const all = await movements();
  await w.db().collection('warehouse').deleteMany({});
  const base = Math.floor(Date.now() / 1000) - 3600;
  await w.db().collection('warehouse').insertMany(all.map((movement, index) => ({ ...movement, _id: ObjectId.createFromTime(base + index) })));
}

/** The executor over the real databases, with the collaborators a test replaces. */
function buildJob(overrides: { readonly stock?: (stock: StockService) => Pick<StockService, 'resetStorageStock'>; readonly sleep?: (ms: number) => Promise<void>; readonly inventoryActive?: () => Promise<boolean>; readonly options?: Partial<ResetJobOptions>; readonly owner?: string; readonly warehouseIndexes?: { ensure(): Promise<void> }; readonly repository?: (repository: ResetRepository) => ResetRepository; readonly groups?: ReturnType<typeof createGroupsRepository> } = {}) {
  const logs = memoryLogger();
  const log = memoryActivityLog();
  const stock = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, logs.logger), now: Date.now });
  const handler = createResetJob({
    repository: overrides.repository === undefined ? createResetRepository(ctx.databases) : overrides.repository(createResetRepository(ctx.databases)),
    stock: overrides.stock === undefined ? stock : overrides.stock(stock),
    groups: overrides.groups ?? createGroupsRepository(ctx.databases),
    inventoryActive: overrides.inventoryActive ?? (async () => false),
    warehouseIndexes: overrides.warehouseIndexes ?? { ensure: async () => undefined },
    activityLog: log,
    logger: logs.logger,
    options: { ...DEFAULT_RESET_JOB_OPTIONS, pauseMs: 0, ...overrides.options },
    now: Date.now,
    sleep: overrides.sleep ?? (async () => undefined),
    ...(overrides.owner === undefined ? {} : { newOwner: () => overrides.owner! }),
  });
  return { handler, logs, log, stock };
}

const owner = () => principalOf('SA', { groupId: w.world.group(0).groupId });
const access = () => accessFor(owner(), w.world.group(0).groupId) as Promise<NonNullable<Awaited<ReturnType<typeof accessFor>>>>;
const refOf = (jobId: ObjectId, groupId = w.world.group(0).groupId): JobRef => ({ kind: RESET_JOB_KIND, groupId, jobId });
const running = { stopped: () => false };

/** A queued job written straight into the database (no executor looks at it until a test runs one). */
async function queue(extra: Partial<{ storageId: ObjectId; requestedBy: ObjectId }> = {}): Promise<ObjectId> {
  const id = new ObjectId();
  const resets = createResetRepository(ctx.databases);
  assert.equal(await resets.insert(owner(), await access(), { _id: id, placeId: w.place, storageId: extra.storageId ?? w.cashStorage, companyId: w.company, storageName: 'Shop', requestedBy: extra.requestedBy ?? owner().userId, requestedByRole: 'SA', createdAt: new Date() }), true);
  return id;
}

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  [productA, productB, productC] = [new ObjectId(), new ObjectId(), new ObjectId()];
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await Promise.all([jobs().deleteMany({}), w.db().collection('warehouse_inventories').deleteMany({}), w.world.office.jobs.idle()]);
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
  const costed = { lastSupplierId: null, total: { year: 2026, lastPrice: 2.5, totalN: 1, totalCost: 2.5, averagePrice: 2.5, totalQuantity: 1, totalCostQt: 2.5, weightedAveragePrice: 2.5 }, suppliers: { [hex(w.supplier)]: { price: 2.5 } } };
  const leaf = (value: number, extra: Document = {}): Document => ({ [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value, min: 3, max: 90, location: 'A1', ...extra }, [`__${hex(w.secondStorage)}`]: { value: 9, min: 1 } } });
  await w.db().collection('products').insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', quantity: leaf(50), lastAveragePrice: costed },
    { ...shared, _id: productB, code: 'B-1', name: { it: 'Sigarette' }, quantity: leaf(5) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Senza scorta' }, quantity: stockDocument(w.place, w.secondStorage, 4) },
  ]);
});

describe('the reset of a storage, from the request to the end of the job', () => {
  it('deletes the movements of the storage before the cutoff in blocks, sets the stock to the sum of the ones that remain, and leaves everything else as it was', async () => {
    const sa = await newSa();
    const mark = w.world.office.activity.entries.length;
    // Movements of the storage (a correction up and one down), one of another storage, one of the legacy with the id of the storage as text and a stored value that is not a number.
    assert.equal((await adjust(sa, productA, 80)).status, 201);
    assert.equal((await adjust(sa, productA, 70)).status, 201);
    assert.equal((await adjust(sa, productB, 9)).status, 201);
    assert.equal((await adjust(sa, productA, 11, w.secondStorage)).status, 201);
    await w.db().collection('warehouse').insertOne({ _id: new ObjectId(), type: 'D', storageId: hex(w.cashStorage), placeId: w.place, rule: { quantity: '-' }, records: [{ product: { _id: hex(productB) }, quantity: 2 }] });
    await age();
    // A movement written after the cutoff stays and counts: a sale of three of productB.
    const stock = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, memoryLogger().logger), now: Date.now });
    await stock.reconcileOrigin(owner(), await access(), { kind: 'sale', id: new ObjectId() }, { companyId: w.company, placeId: w.place, date: new Date(), unload: [{ productId: hex(productB), quantity: 3, unit: 'load' }], load: [] }, { userId: null });
    const before = (await movements()).length;
    const kept = (await movements({ storageId: w.secondStorage })).length;
    assert.equal(before, 6);

    const reply = await postReset(sa, body());
    assert.equal(reply.status, 202);
    assert.equal(reply.headers.get('location'), `/v1${root()}/storage-resets/${reply.body.data.id}`);
    assert.deepEqual([reply.body.data.state, reply.body.data.phase, reply.body.data.storageName], ['queued', 'queued', 'Shop']);
    await w.world.office.jobs.idle();

    const done = await w.call(sa, 'GET', `${root()}/storage-resets/${reply.body.data.id}`);
    assert.equal(done.status, 200);
    assert.deepEqual([done.body.data.state, done.body.data.phase, done.body.data.error], ['completed', 'done', null]);
    assert.deepEqual(done.body.data.progress, { movementsDeleted: 4, movementsTotal: 4, productsProcessed: 2, productsTotal: 2, serialsDropped: 0 });
    assert.ok(done.body.data.startedAt !== null && done.body.data.finishedAt !== null && done.body.data.cutoff !== null);
    // The movements of the storage before the cutoff are gone (also the one with the id as text); the other storage and the sale stay.
    const left = await movements();
    assert.equal(left.length, 2);
    assert.equal((await movements({ storageId: w.secondStorage })).length, kept);
    // The stock is the sum of the movements that remain; the thresholds and the position stay; the other storage is not touched.
    assert.equal(await stockAt(productA), 0);
    assert.equal(await stockAt(productB), -3);
    assert.deepEqual(await leafOf(productB), { value: -3, min: 3, max: 90, location: 'A1' });
    assert.equal(await stockAt(productA, w.secondStorage), 11);
    assert.equal(await stockAt(productC), undefined);
    assert.equal(await stockAt(productC, w.secondStorage), 4);
    // The costs and the suppliers of the products are never touched.
    const costs = (await w.db().collection('products').findOne({ _id: productA }))!['lastAveragePrice'] as Document;
    assert.equal(costs['total'].weightedAveragePrice, 2.5);
    assert.deepEqual(Object.keys(costs['suppliers']), [hex(w.supplier)]);
    // The alert events: the start and the end, with ids and counts only.
    const log = events(mark).filter((entry) => entry.action.startsWith('warehouse.storageReset'));
    assert.deepEqual(log.map((entry) => [entry.action, entry.outcome]), [['warehouse.storageResetStarted', 'success'], ['warehouse.storageResetFinished', 'success']]);
    assert.deepEqual(log[1]!.metadata, { placeId: hex(w.place), storageId: hex(w.cashStorage), outcome: 'completed', movements: 4, products: 2, errorCode: null });
    assert.deepEqual(log[0]!.metadata, { placeId: hex(w.place), storageId: hex(w.cashStorage) });
    // The storage is free again, and the date of the last reset is known.
    assert.equal((await jobs().findOne({ _id: new ObjectId(reply.body.data.id as string) }))!['active'], undefined);
    const service = createResetService({ repository: createResetRepository(ctx.databases), directory: createGroupDirectoryRepository(ctx.databases), source: createDocumentsSourceRepository(ctx.databases), indexes: createWarehouseResetIndexGuard(ctx.databases, memoryLogger().logger), warehouseIndexes: { ensure: async () => undefined }, inventoryActive: async () => false, jobs: { add: async () => undefined, remove: async () => undefined, kick: () => undefined }, activityLog: memoryActivityLog(), now: Date.now });
    assert.deepEqual(await service.lastResetOf(owner(), await access(), { placeId: w.place, storageId: w.cashStorage }), new Date(done.body.data.finishedAt as string));
    assert.equal(await service.lastResetOf(owner(), await access(), { placeId: w.place, storageId: w.secondStorage }), null);
  });

  it('lists the jobs newest first with a cursor, filters them by state, place and storage, and shows one to who may read the warehouse', async () => {
    const [first, second] = [await queue(), await queue({ storageId: w.secondStorage })];
    await jobs().updateOne({ _id: first }, { $set: { state: 'completed', phase: 'done' }, $unset: { active: '' } });
    const all = await w.call(w.reader, 'GET', `${root()}/storage-resets?limit=1`);
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.data.map((item: Document) => item.id), [hex(second)]);
    const next = await w.call(w.reader, 'GET', `${root()}/storage-resets?limit=1&cursor=${all.body.page.next}`);
    assert.deepEqual(next.body.data.map((item: Document) => item.id), [hex(first)]);
    assert.equal(next.body.page.next, null);
    const query = (text: string) => w.call(w.reader, 'GET', `${root()}/storage-resets?${text}`).then((reply) => reply.body.data.map((item: Document) => item.id));
    assert.deepEqual(await query('state=completed'), [hex(first)]);
    assert.deepEqual(await query(`placeId=${hex(w.place)}&storageId=${hex(w.secondStorage)}`), [hex(second)]);
    assert.equal((await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(second)}`)).status, 200);
    assert.deepEqual(failure(await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(new ObjectId())}`)).slice(0, 2), [404, 'NOT_FOUND']);
    assert.deepEqual(failure(await w.call(w.reader, 'GET', `${root()}/storage-resets?cursor=%25%25`)).slice(0, 2), [422, 'VALIDATION_ERROR']);
  });
});

describe('the name of who asked for a reset', () => {
  it('is the name of a user of the group, in the list and in the detail, and null for anyone else: a user of another group, the platform administrator, a dealer, a user who is gone or has no name', async () => {
    const [member, foreign, platform, dealer, nameless, gone] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    await ctx.databases.common().collection('users').insertMany([
      { _id: member, userName: 'member.sa', groupId: w.world.group(0).groupId, name: ' Anna ', surname: 'Verdi', role: 'SA' },
      { _id: foreign, userName: 'foreign.sa', groupId: w.world.group(1).groupId, name: 'Other', surname: 'Group', role: 'SA' },
      { _id: platform, userName: 'platform.psa', name: 'Platform', surname: 'Admin', role: 'PSA' },
      { _id: dealer, userName: 'dealer.d', groupId: null, name: 'Dealer', surname: 'Person', role: 'D' },
      { _id: nameless, userName: 'nameless.sa', groupId: w.world.group(0).groupId, role: 'SA' },
    ]);
    const queued = new Map<string, ObjectId>();
    for (const [label, user] of [['member', member], ['foreign', foreign], ['platform', platform], ['dealer', dealer], ['nameless', nameless], ['gone', gone]] as const) {
      queued.set(label, await queue({ requestedBy: user, storageId: new ObjectId() }));
    }
    const listed = await w.call(w.reader, 'GET', `${root()}/storage-resets?limit=100`);
    assert.equal(listed.status, 200);
    const byId = new Map<string, Document>(listed.body.data.map((item: Document) => [item.id as string, item]));
    const expected = { member: 'Anna Verdi', foreign: null, platform: null, dealer: null, nameless: null, gone: null } as const;
    const users = { member, foreign, platform, dealer, nameless, gone };
    for (const [label, id] of queued) {
      const item = byId.get(hex(id))!;
      assert.deepEqual([item.requestedBy, item.requestedByName], [hex(users[label as keyof typeof users]), expected[label as keyof typeof expected]], label);
      const detail = await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(id)}`);
      assert.deepEqual([detail.body.data.requestedBy, detail.body.data.requestedByName], [hex(users[label as keyof typeof users]), expected[label as keyof typeof expected]], label);
      assert.ok(!JSON.stringify(detail.body).includes('userName'));
    }
    // The platform administrator who reads the group names the people of that group, and still no one outside it.
    const asPlatform = await w.call(w.world.office.cluster.psa, 'GET', `${root()}/storage-resets/${hex(queued.get('member')!)}`);
    assert.equal(asPlatform.body.data.requestedByName, 'Anna Verdi');
    assert.equal((await w.call(w.world.office.cluster.psa, 'GET', `${root()}/storage-resets/${hex(queued.get('platform')!)}`)).body.data.requestedByName, null);
  });

  it('is shown for a reset the user just asked for', async () => {
    const sa = await newSa();
    const reply = await postReset(sa, body());
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.equal(reply.body.data.requestedBy, hex(sa));
    await ctx.databases.common().collection('users').updateOne({ _id: sa }, { $set: { name: 'Sara', surname: 'Bianchi' } });
    assert.equal((await w.call(sa, 'GET', `${root()}/storage-resets/${reply.body.data.id}`)).body.data.requestedByName, 'Sara Bianchi');
    await w.world.office.jobs.idle();
  });
});

describe('the request', () => {
  it('asks for the name of the storage as the database has it, for a place and a storage of the group and nothing else', async () => {
    const asked = async (extra: Document, key: string | null = newKey()) => postReset(await newSa(), body(extra), key);
    assert.deepEqual(failure(await asked({ storageName: 'shop' })), invalid('storageName'));
    assert.deepEqual(failure(await asked({ storageId: hex(new ObjectId()) })), invalid('storageId'));
    assert.deepEqual(failure(await asked({ storageId: hex(w.sisterStorage) })), invalid('storageId'));
    assert.deepEqual(failure(await asked({ placeId: hex(new ObjectId()) })), invalid('placeId'));
    assert.equal((await asked({ extra: 1 })).status, 422);
    assert.equal((await postReset(await newSa(), { placeId: hex(w.place) })).status, 422);
    assert.deepEqual(failure(await asked({}, null)), invalid('Idempotency-Key', 'required'));
    assert.equal(await jobs().countDocuments({}), 0);
  });

  it('answers the same to the same Idempotency-Key and refuses a second reset while one is queued or running, and one while an inventory is open', async () => {
    const sa = await newSa();
    const key = newKey();
    const first = await postReset(sa, body(), key);
    assert.equal(first.status, 202);
    const replay = await postReset(sa, body(), key);
    assert.deepEqual([replay.status, replay.body.data.id], [202, first.body.data.id]);
    await w.world.office.jobs.idle();
    // An active job (queued, no executor takes it because the pointer is not there) refuses the next one.
    await queue();
    assert.deepEqual(failure(await postReset(sa, body())), conflict('resetInProgress'));
    await jobs().deleteMany({});
    await w.db().collection('warehouse_inventories').insertOne({ _id: new ObjectId(), placeId: w.place, storageId: w.cashStorage, active: true, state: 'open' });
    assert.deepEqual(failure(await postReset(sa, body())), conflict('inventoryOpen'));
    await w.db().collection('warehouse_inventories').deleteMany({});
  });

  it('is for the super administrator, the dealer and the platform alone: never a company or place administrator, a user without the flag, an anonymous caller, a store key or another group', async () => {
    assert.equal((await postReset(w.world.group(0).sa, body())).status, 202);
    await w.world.office.jobs.idle();
    await jobs().deleteMany({});
    // The reader has no flag of writing; the writer is a super administrator with it, so he may.
    for (const actor of [w.caOther, w.paOther, w.reader]) {
      assert.equal((await postReset(actor, body())).status, 403, hex(actor));
    }
    assert.equal((await w.world.office.call('POST', `${root()}/storage-resets`, undefined, body(), { 'idempotency-key': newKey() })).status, 401);
    const key = await w.world.activate(w.place);
    assert.equal((await w.world.asStore(key.key, 'POST', `${root()}/storage-resets`, body(), { 'idempotency-key': newKey() })).status, 403);
    assert.equal((await w.call(w.world.group(1).sa, 'POST', `${root()}/storage-resets`, body(), { 'idempotency-key': newKey() })).status, 404);
    assert.equal(await jobs().countDocuments({}), 0);
    // The reads need the flag of reading, and the module must be on.
    assert.equal((await w.call(w.writer, 'GET', `${root()}/storage-resets`)).status, 403);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': false } });
    assert.equal((await postReset(await newSa(), body())).status, 403);
    assert.equal((await w.call(w.reader, 'GET', `${root()}/storage-resets`)).status, 403);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': true } });
  });

  it('is limited for each user', async () => {
    const sa = await newSa();
    for (let index = 0; index < 5; index += 1) {
      assert.equal((await postReset(sa, body({ storageName: 'wrong' }))).status, 422);
    }
    const limited = await postReset(sa, body());
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after') !== null);
  });

  it('refuses the manual writes of the storage while a reset is queued or running, and never a sale or a document', async () => {
    const sa = await newSa();
    await queue();
    assert.deepEqual(failure(await adjust(sa, productA, 5)), conflict('resetInProgress'));
    assert.deepEqual(failure(await w.call(sa, 'POST', `${root()}/transfers`, { date: '2026-06-15T10:00:00.000Z', from: { placeId: hex(w.place), storageId: hex(w.cashStorage) }, to: { placeId: hex(w.place), storageId: hex(w.secondStorage) }, lines: [{ productId: hex(productA), quantity: 1 }] }, { 'idempotency-key': newKey() })), conflict('resetInProgress'));
    // Another storage is not affected.
    assert.equal((await adjust(sa, productA, 5, w.secondStorage)).status, 201);
    // A sale and a document are never refused.
    const stock = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, memoryLogger().logger), now: Date.now });
    for (const kind of ['sale', 'document'] as const) {
      const outcome = await stock.reconcileOrigin(owner(), await access(), { kind, id: new ObjectId() }, { companyId: w.company, placeId: w.place, date: new Date(), unload: [{ productId: hex(productA), quantity: 1, unit: 'load' }], load: [] }, { userId: null });
      assert.equal(outcome.movementIds.length, 1, kind);
    }
  });
});

describe('the executor', () => {
  it('stops at the end of a block when the process stops, gives the lease back and resumes from where it was', async () => {
    const sa = await newSa();
    for (const [product, counted] of [[productA, 80], [productB, 9]] as const) {
      assert.equal((await adjust(sa, product, counted)).status, 201);
    }
    await age();
    const id = await queue();
    const { handler } = buildJob({ options: { batchSize: 1, stockBatchSize: 1 } });
    // Stopped after the first block of movements.
    let blocks = 0;
    const first = await handler(refOf(id), { stopped: () => (blocks += 1) > 0 });
    assert.equal(first, 'later');
    let saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['phase'], saved['movementsDeleted'], saved['lease']], ['running', 'movements', 1, null]);
    assert.equal((await movements()).length, 1);
    // Resumed: the cutoff and the total are the ones of the first run, and it ends.
    const cutoff = saved['cutoff'] as Date;
    assert.equal(await handler(refOf(id), running), 'finished');
    saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['phase'], saved['movementsDeleted'], saved['productsProcessed'], saved['movementsTotal']], ['completed', 'done', 2, 2, 2]);
    assert.deepEqual(saved['cutoff'], cutoff);
    assert.equal((await movements()).length, 0);
    assert.equal(await stockAt(productA), 0);
    // A finished job is not run again, whoever has the pointer.
    assert.equal(await handler(refOf(id), running), 'finished');
  });

  it('waits for the indexes of the warehouse before its first block, renewing its lease while it waits, and gives up quietly if the lease is lost meanwhile', async () => {
    const id = await queue();
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => (release = resolve));
    let renewals = 0;
    const waiting = buildJob({
      options: { leaseMs: 30 },
      warehouseIndexes: { ensure: () => pending },
      repository: (repository) => ({ ...repository, renew: (...args: Parameters<ResetRepository['renew']>) => ((renewals += 1), repository.renew(...args)) }),
    });
    const done = waiting.handler(refOf(id), running);
    // Waits for the renewals themselves and not for a fixed time: on a busy machine two leases may take longer than any fixed pause.
    for (let tries = 0; tries < 500 && renewals < 2; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(renewals >= 2, `renewed ${String(renewals)} times`);
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'queued');
    release();
    assert.equal(await done, 'finished');
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'completed');
    const other = await queue();
    const lost = buildJob({ warehouseIndexes: { ensure: async () => undefined }, repository: (repository) => ({ ...repository, renew: async () => false }) });
    assert.equal(await lost.handler(refOf(other), running), 'later');
    assert.equal((await jobs().findOne({ _id: other }))!['state'], 'queued');
  });

  it('resumes the stock phase from its cursor, after the stop of a block of products', async () => {
    const id = await queue();
    const { handler } = buildJob({ options: { batchSize: 1, stockBatchSize: 1 } });
    // The first call stops after the first block of products (there is nothing to delete).
    let calls = 0;
    assert.equal(await handler(refOf(id), { stopped: () => (calls += 1) > 0 }), 'later');
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['phase'], saved['productsProcessed'], saved['stockCursor'] !== null], ['stock', 1, true]);
    assert.equal(await handler(refOf(id), running), 'finished');
    assert.equal((await jobs().findOne({ _id: id }))!['productsProcessed'], 2);
  });

  it('is taken over when the lease of the instance that died is over, and never run by two instances at once', async () => {
    const id = await queue();
    const gone = new Date(Date.now() - 1000);
    await jobs().updateOne({ _id: id }, { $set: { lease: { owner: 'dead', until: new Date(Date.now() + 60_000) } } });
    // The lease of a live instance is respected.
    assert.equal(await buildJob({ owner: 'other' }).handler(refOf(id), running), 'busy');
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'queued');
    // Once it has passed, another instance takes the job over.
    await jobs().updateOne({ _id: id }, { $set: { 'lease.until': gone } });
    assert.equal(await buildJob({ owner: 'other' }).handler(refOf(id), running), 'finished');
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'completed');
    // Two instances started together: one does the work and the other waits.
    const second = await queue();
    const results = await Promise.all([buildJob({ owner: 'one' }).handler(refOf(second), running), buildJob({ owner: 'two' }).handler(refOf(second), running)]);
    assert.deepEqual([...results].sort(), ['busy', 'finished']);
    const done = (await jobs().findOne({ _id: second }))!;
    assert.deepEqual([done['state'], done['productsProcessed']], ['completed', 2]);
  });

  it('stops without writing when it loses its lease in the middle of a block', async () => {
    const sa = await newSa();
    assert.equal((await adjust(sa, productA, 80)).status, 201);
    await age();
    const id = await queue();
    const { handler, logs } = buildJob({
      sleep: async () => {
        await jobs().updateOne({ _id: id }, { $set: { 'lease.owner': 'someone-else' } });
      },
    });
    assert.equal(await handler(refOf(id), running), 'later');
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'running');
    assert.deepEqual(logs.events.filter((event) => event['level'] === 'error'), []);
  });

  it('keeps what a sale writes during the reset: it is after the cutoff, so the stock counts it', async () => {
    const sa = await newSa();
    assert.equal((await adjust(sa, productA, 80)).status, 201);
    await age();
    const id = await queue();
    const stock = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, memoryLogger().logger), now: Date.now });
    let sold = false;
    const { handler } = buildJob({
      options: { batchSize: 1, stockBatchSize: 1 },
      sleep: async () => {
        if (!sold) {
          sold = true;
          // The sale of two of the product, in the middle of the reset.
          await stock.reconcileOrigin(owner(), await access(), { kind: 'sale', id: new ObjectId() }, { companyId: w.company, placeId: w.place, date: new Date(), unload: [{ productId: hex(productA), quantity: 2, unit: 'load' }], load: [] }, { userId: null });
        }
      },
    });
    assert.equal(await handler(refOf(id), running), 'finished');
    assert.equal(sold, true);
    assert.equal(await stockAt(productA), -2);
    assert.equal((await movements()).length, 1);
  });

  it('stops without writing when it loses its lease before saving a block or before the end', async () => {
    const steal = (id: ObjectId) => jobs().updateOne({ _id: id }, { $set: { 'lease.owner': 'someone-else' } });
    const first = await queue();
    // Lost at the start: nothing is saved.
    assert.equal(await buildJob({ inventoryActive: async () => (await steal(first), false) }).handler(refOf(first), running), 'later');
    assert.equal((await jobs().findOne({ _id: first }))!['state'], 'queued');
    // Lost after the last block, before the end: the job stays where it was, for the one that holds the lease.
    const second = await queue({ storageId: w.secondStorage });
    const { handler } = buildJob({
      stock: () => ({
        resetStorageStock: async () => {
          await steal(second);
          return { last: null, count: 0, serialsDropped: 0 };
        },
      }),
    });
    assert.equal(await handler(refOf(second), running), 'later');
    assert.equal((await jobs().findOne({ _id: second }))!['state'], 'running');
  });

  it('counts the serial numbers a block could not put back in the job, and warns with ids and the count only', async () => {
    const id = await queue();
    const { handler, logs } = buildJob({ stock: () => ({ resetStorageStock: async () => ({ last: new ObjectId(), count: 1, serialsDropped: 3 }) }) });
    assert.equal(await handler(refOf(id), running), 'finished');
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['serialsDropped']], ['completed', 3]);
    const warned = logs.events.filter((event) => event['level'] === 'warn');
    assert.equal(warned.length, 1);
    assert.equal(warned[0]!['serialsDropped'], 3);
    assert.equal(JSON.stringify(warned[0]).includes('error'), false);
    assert.equal((await w.call(w.world.group(0).sa, 'GET', `${root()}/storage-resets/${id.toHexString()}`)).body.data.progress.serialsDropped, 3);
  });

  it('fails with a generic code, logs the cause, frees the storage and records the end when a block fails', async () => {
    const mark = w.world.office.activity.entries.length;
    const id = await queue();
    const { handler, logs, log } = buildJob({
      stock: () => ({
        resetStorageStock: async () => {
          throw new Error('secret detail of the database');
        },
      }),
    });
    assert.equal(await handler(refOf(id), running), 'finished');
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['error'], saved['active']], ['failed', { code: 'internal' }, undefined]);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
    assert.deepEqual(log.entries.map((entry) => [entry.action, entry.outcome, (entry.metadata as Document)['errorCode']]), [['warehouse.storageResetFinished', 'failure', 'internal']]);
    assert.ok(!JSON.stringify(await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(id)}`).then((reply) => reply.body)).includes('secret'));
    assert.equal(events(mark).length, 0);
    // The storage is free: a new reset is accepted.
    assert.equal((await postReset(await newSa(), body())).status, 202);
    await w.world.office.jobs.idle();
  });

  it('tries a block of the stock again after a failure, and goes on when it works', async () => {
    const id = await queue();
    let attempts = 0;
    const { handler, logs } = buildJob({
      options: { maxAttempts: 3 },
      stock: (stock) => ({
        resetStorageStock: async (...args) => {
          attempts += 1;
          if (attempts < 3) {
            throw new Error('write conflict');
          }
          return stock.resetStorageStock(...args);
        },
      }),
    });
    assert.equal(await handler(refOf(id), running), 'finished');
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['phase'], saved['error'], saved['productsProcessed']], ['completed', 'done', null, 2]);
    assert.equal(logs.events.filter((event) => event['level'] === 'warn').length, 2);
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 0);
  });

  it('gives up after the attempts it is allowed, ends failed in the phase where it stopped, and a new reset of the storage completes the stock', async () => {
    await adjust(await newSa(), productA, 80);
    await age();
    const id = await queue();
    let attempts = 0;
    const { handler } = buildJob({
      options: { maxAttempts: 2 },
      stock: () => ({
        resetStorageStock: async () => {
          attempts += 1;
          throw new Error('down');
        },
      }),
    });
    assert.equal(await handler(refOf(id), running), 'finished');
    assert.equal(attempts, 2);
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['phase'], saved['error'], saved['active']], ['failed', 'stock', { code: 'internal' }, undefined]);
    const read = await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(id)}`);
    assert.deepEqual([read.body.data.state, read.body.data.phase, read.body.data.error], ['failed', 'stock', { code: 'internal' }]);
    // The movements were deleted and the stock was not recomputed: it still says what it said.
    assert.equal(await stockAt(productA), 80);
    // A new reset starts from the beginning: nothing is left to delete, and the stock is set to the sum of the movements that remain.
    const again = await postReset(await newSa(), body());
    assert.equal(again.status, 202);
    await w.world.office.jobs.idle();
    assert.equal(await stockAt(productA), 0);
    assert.equal((await jobs().findOne({ _id: new ObjectId(again.body.data.id as string) }))!['state'], 'completed');
  });

  it('stops without failing when the process stops between two attempts of a block', async () => {
    const id = await queue();
    const { handler } = buildJob({
      options: { maxAttempts: 3 },
      stock: () => ({
        resetStorageStock: async () => {
          throw new Error('down');
        },
      }),
    });
    let checks = 0;
    assert.equal(await handler(refOf(id), { stopped: () => (checks += 1) > 0 }), 'later');
    const saved = (await jobs().findOne({ _id: id }))!;
    assert.deepEqual([saved['state'], saved['phase'], saved['lease']], ['running', 'stock', null]);
    await jobs().deleteMany({});
  });

  describe('reads the group again before every block', () => {
    const groups = () => ctx.databases.common().collection('groups');
    const places = () => ctx.databases.common().collection('places');
    const flip = async (change: () => Promise<unknown>): Promise<(ms: number) => Promise<void>> => {
      let done = false;
      return async () => {
        if (!done) {
          done = true;
          await change();
        }
      };
    };

    it('ends failed with featureDisabled or placeGone, deleting nothing, when the module is off or the storage is gone before the first deletion', async () => {
      const sa = await newSa();
      await adjust(sa, productA, 80);
      await adjust(sa, productB, 9);
      await age();
      const groupId = w.world.group(0).groupId;
      const first = await queue();
      await groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': false } });
      const off = buildJob({ options: { batchSize: 1, stockBatchSize: 1 } });
      assert.equal(await off.handler(refOf(first), running), 'finished');
      await groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': true } });
      const stopped = (await jobs().findOne({ _id: first }))!;
      assert.deepEqual([stopped['state'], stopped['error'], stopped['active']], ['failed', { code: 'featureDisabled' }, undefined]);
      assert.equal((await movements()).length, 2, 'nothing was deleted');
      assert.equal((await w.call(w.reader, 'GET', `${root()}/storage-resets/${hex(first)}`)).body.data.error.code, 'featureDisabled');

      const second = await queue();
      const original = (await places().findOne({ _id: w.place }))!['storages'];
      await places().updateOne({ _id: w.place }, { $set: { storages: [] } });
      const gone = buildJob({ options: { batchSize: 1, stockBatchSize: 1 } });
      assert.equal(await gone.handler(refOf(second), running), 'finished');
      await places().updateOne({ _id: w.place }, { $set: { storages: original } });
      const missing = (await jobs().findOne({ _id: second }))!;
      assert.deepEqual([missing['state'], missing['error'], missing['active']], ['failed', { code: 'placeGone' }, undefined]);
      assert.equal((await movements()).length, 2, 'nothing was deleted');
      assert.deepEqual([off, gone].map(({ log }) => (log.entries[0]!.metadata as Document)['errorCode']), ['featureDisabled', 'placeGone']);
    });

    it('goes on to the end, with the stock recomputed, when the module is switched off after the first block of movements', async () => {
      const sa = await newSa();
      await adjust(sa, productA, 80);
      await adjust(sa, productA, 70);
      await adjust(sa, productB, 9);
      await age();
      const groupId = w.world.group(0).groupId;
      const id = await queue();
      const off = buildJob({ options: { batchSize: 1, stockBatchSize: 1 }, sleep: await flip(() => groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': false } })) });
      assert.equal(await off.handler(refOf(id), running), 'finished');
      await groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': true } });
      const done = (await jobs().findOne({ _id: id }))!;
      assert.deepEqual([done['state'], done['phase'], done['error'], done['active']], ['completed', 'done', null, undefined]);
      assert.equal((await movements()).length, 0);
      assert.deepEqual([await stockAt(productA), await stockAt(productB)], [0, 0]);
      assert.equal((off.log.entries[0]!.metadata as Document)['outcome'], 'completed');
    });

    it('goes on to the end when the storage is gone after the first block of movements or between two blocks of the stock, zeroing the leaves of the pair', async () => {
      const sa = await newSa();
      await adjust(sa, productA, 80);
      await adjust(sa, productA, 70);
      await adjust(sa, productB, 9);
      await age();
      const original = (await places().findOne({ _id: w.place }))!['storages'];
      const first = await queue();
      const midMovements = buildJob({ options: { batchSize: 1, stockBatchSize: 1 }, sleep: await flip(() => places().updateOne({ _id: w.place }, { $set: { storages: [] } })) });
      assert.equal(await midMovements.handler(refOf(first), running), 'finished');
      await places().updateOne({ _id: w.place }, { $set: { storages: original } });
      assert.deepEqual([(await jobs().findOne({ _id: first }))!['state'], (await movements()).length, await stockAt(productA), await stockAt(productB)], ['completed', 0, 0, 0]);

      // Between two blocks of the stock: the movements are gone already, the stock is rewritten in blocks of one.
      await w.db().collection('products').updateMany({ _id: { $in: [productA, productB] } }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: 7 } });
      const second = await queue();
      const midStock = buildJob({ options: { batchSize: 1, stockBatchSize: 1 }, sleep: await flip(() => places().updateOne({ _id: w.place }, { $set: { storages: [] } })) });
      assert.equal(await midStock.handler(refOf(second), running), 'finished');
      await places().updateOne({ _id: w.place }, { $set: { storages: original } });
      const saved = (await jobs().findOne({ _id: second }))!;
      assert.deepEqual([saved['state'], saved['phase'], await stockAt(productA), await stockAt(productB)], ['completed', 'done', 0, 0]);
    });

    it('waits, giving the lease back, when the group is suspended between two blocks of the stock, and finishes when it is back', async () => {
      const groupId = w.world.group(0).groupId;
      const id = await queue();
      const { handler } = buildJob({ options: { batchSize: 1, stockBatchSize: 1 }, sleep: await flip(() => groups().updateOne({ _id: groupId }, { $set: { status: false } })) });
      assert.equal(await handler(refOf(id), running), 'later');
      await groups().updateOne({ _id: groupId }, { $set: { status: true } });
      const waiting = (await jobs().findOne({ _id: id }))!;
      assert.deepEqual([waiting['state'], waiting['phase'], waiting['lease']], ['running', 'stock', null]);
      assert.equal(await buildJob().handler(refOf(id), running), 'finished');
      assert.equal((await jobs().findOne({ _id: id }))!['state'], 'completed');
    });

    it('checks before the first block too, and waits, giving the lease back, when the group is suspended in the middle', async () => {
      const groupId = w.world.group(0).groupId;
      await groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': false } });
      const first = await queue();
      assert.equal(await buildJob().handler(refOf(first), running), 'finished');
      assert.equal((await jobs().findOne({ _id: first }))!['error'].code, 'featureDisabled');
      await groups().updateOne({ _id: groupId }, { $set: { 'settings.warehouse': true } });

      await adjust(await newSa(), productA, 80);
      await age();
      const second = await queue();
      const { handler } = buildJob({ options: { batchSize: 1, stockBatchSize: 1 }, sleep: await flip(() => groups().updateOne({ _id: groupId }, { $set: { status: false } })) });
      assert.equal(await handler(refOf(second), running), 'later');
      await groups().updateOne({ _id: groupId }, { $set: { status: true } });
      const waiting = (await jobs().findOne({ _id: second }))!;
      assert.deepEqual([waiting['state'], waiting['lease']], ['running', null]);
      // It resumes when the group is back, and completes.
      assert.equal(await buildJob().handler(refOf(second), running), 'finished');
      assert.equal((await jobs().findOne({ _id: second }))!['state'], 'completed');
    });
  });

  it('fails when an inventory was opened on the storage before it began, and goes on when the end cannot be recorded', async () => {
    const id = await queue();
    const { handler } = buildJob({ inventoryActive: async () => true });
    assert.equal(await handler(refOf(id), running), 'finished');
    assert.deepEqual([(await jobs().findOne({ _id: id }))!['state'], (await jobs().findOne({ _id: id }))!['error']], ['failed', { code: 'inventoryOpen' }]);
    const second = await queue();
    const logs = memoryLogger();
    const stock = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, logs.logger), now: Date.now });
    const handlerWithBrokenLog = createResetJob({ repository: createResetRepository(ctx.databases), stock, groups: createGroupsRepository(ctx.databases), inventoryActive: async () => false, warehouseIndexes: { ensure: async () => undefined }, activityLog: { ...memoryActivityLog(), record: async () => Promise.reject(new Error('log down')) }, logger: logs.logger, options: { ...DEFAULT_RESET_JOB_OPTIONS, pauseMs: 0 }, now: Date.now, sleep: async () => undefined });
    assert.equal(await handlerWithBrokenLog(refOf(second), running), 'finished');
    assert.equal((await jobs().findOne({ _id: second }))!['state'], 'completed');
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
  });

  it('waits for a group that is suspended, ends for a group that is gone and for a job that is not there', async () => {
    const id = await queue();
    const common = ctx.databases.common().collection('groups');
    const groupId = w.world.group(0).groupId;
    const { handler } = buildJob();
    await common.updateOne({ _id: groupId }, { $set: { status: false } });
    const suspended = await handler(refOf(id), running);
    await common.updateOne({ _id: groupId }, { $set: { status: true } });
    assert.equal(suspended, 'later');
    assert.equal((await jobs().findOne({ _id: id }))!['state'], 'queued');
    assert.equal(await handler(refOf(id, new ObjectId()), running), 'finished');
    assert.equal(await handler(refOf(new ObjectId()), running), 'finished');
  });
});

describe('the pinned key of the reset', () => {
  it('never asks for the reset again when a key that did not finish is repeated after five minutes, and still replays a finished one', async () => {
    const sa = await newSa();
    const key = newKey();
    const first = await postReset(sa, body(), key);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    await w.world.office.jobs.idle();
    const asked = await jobs().countDocuments();
    const replay = await postReset(sa, body(), key);
    assert.deepEqual([replay.status, replay.body], [202, first.body]);
    assert.equal(await jobs().countDocuments(), asked);
    assert.equal(await stallIdempotencyRecord(ctx.databases, key), true, 'the key is pinned');
    w.world.office.clock.advance(IDEMPOTENCY_IN_PROGRESS_MS + 1000);
    assert.deepEqual(failure(await postReset(sa, body(), key)), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'pending' }]]);
    w.world.office.clock.advance(-(IDEMPOTENCY_IN_PROGRESS_MS + 1000)); // The sessions of the test must not expire.
    assert.equal(await jobs().countDocuments(), asked, 'no second job');
  });
});
