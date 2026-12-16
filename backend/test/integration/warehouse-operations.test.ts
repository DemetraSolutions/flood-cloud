import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { stallIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { newKey, startWarehouseWorld, stockOf as stockDocument } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS } from '../../src/shared/http/idempotency.ts';
import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import type { StockService } from '../../src/modules/stock/stock.service.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createWarehouseIndexGuard } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { createWarehouseRepository } from '../../src/modules/warehouse/warehouse.repository.ts';
import type { WarehouseRepository } from '../../src/modules/warehouse/warehouse.repository.ts';
import { createWarehouseService } from '../../src/modules/warehouse/warehouse.service.ts';

/** The correction, the transfer and the production (step MG3) over a real MongoDB: one operation each, in one transaction, with the movements linked, and cancelled together. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const root = (index = 0) => `/groups/${hex(w.world.group(index).groupId)}/warehouse`;
const sa = () => w.world.group(0).sa;
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const conflict = (field: string, issue: string) => [409, 'CONFLICT', [{ field, issue }]] as const;
const post = (actor: ObjectId, path: string, payload: unknown, key: string | null = newKey()) => w.call(actor, 'POST', `${root()}/${path}`, payload, key === null ? {} : { 'idempotency-key': key });
const detail = (id: string, actor = sa()) => w.call(actor, 'GET', `${root()}/movements/${id}`);
const list = (query = '', actor = sa()) => w.call(actor, 'GET', `${root()}/movements${query === '' ? '' : `?${query}`}`);
const cancel = async (id: string, actor = sa(), tag?: string) => w.call(actor, 'POST', `${root()}/movements/${id}/cancellation`, undefined, { 'if-match': tag ?? (await detail(id, actor)).headers.get('etag')! });
const stored = async (id: string): Promise<Document> => (await w.db().collection('warehouse').findOne({ _id: new ObjectId(id) }))!;
const stockAt = async (productId: ObjectId, place = w.place, storage = w.cashStorage): Promise<number> => {
  const quantity = (await w.db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return (((quantity[`__${hex(place)}`] as Document | undefined)?.[`__${hex(storage)}`] as Document | undefined)?.['value'] as number | undefined) ?? 0;
};
const rounded = (value: number): number => Math.round(value * 1e6) / 1e6;
const events = (mark: number) => w.world.office.activity.entries.slice(mark);

let productA: ObjectId;
let productC: ObjectId;
let productD: ObjectId;
let productF: ObjectId;
let productF2: ObjectId;
let productM: ObjectId;
let productNoStock: ObjectId;
let productService: ObjectId;

const at = (place: ObjectId, storage: ObjectId) => ({ placeId: hex(place), storageId: hex(storage) });
const adjustment = (lines: Array<[ObjectId, number]>, extra: Document = {}): Document => ({ date: '2026-06-15T10:00:00.000Z', ...at(w.place, w.cashStorage), lines: lines.map(([productId, countedQuantity]) => ({ productId: hex(productId), countedQuantity })), ...extra });
const transfer = (lines: Array<[ObjectId, number]>, extra: Document = {}): Document => ({ date: '2026-06-15T10:00:00.000Z', from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), lines: lines.map(([productId, quantity]) => ({ productId: hex(productId), quantity })), ...extra });
const production = (productId: ObjectId, quantity: number, extra: Document = {}): Document => ({ date: '2026-06-15T10:00:00.000Z', productId: hex(productId), quantity, from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), ...extra });
/** The movements an operation answered, by type. */
const byType = (reply: Reply): Record<string, Document> => Object.fromEntries((reply.body.data.movements as Document[]).map((movement) => [movement['type'], movement]));

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  const ids = Array.from({ length: 8 }, () => new ObjectId()) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
  [productA, productC, productD, productF, productF2, productM, productNoStock, productService] = ids;
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1 };
  const costed = (price: number) => ({ lastSupplierId: null, total: { year: 2026, lastPrice: price, totalN: 1, totalCost: price, averagePrice: price, totalQuantity: 1, totalCostQt: price, weightedAveragePrice: price }, suppliers: {} });
  await w.db().collection('products').insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', quantity: stockDocument(w.place, w.cashStorage, 50), lastAveragePrice: costed(2.5) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Sigarette' }, quantity: stockDocument(w.place, w.cashStorage, 5), lastAveragePrice: costed(4) },
    { ...shared, _id: productD, code: 'D-1', name: { it: 'Dolce' }, quantity: stockDocument(w.place, w.cashStorage, 7) },
    { ...shared, _id: productF, code: 'F-1', name: { it: 'Panino finito' }, quantity: {}, bundleProducts: [{ _id: productA, quantity: 2, waste: 10 }, { _id: productC, quantity: 1, waste: 0 }], lastAveragePrice: costed(1) },
    { ...shared, _id: productF2, code: 'F-2', name: { it: 'Menu' }, quantity: {}, bundleProducts: [{ _id: productM, quantity: 3, waste: 0 }] },
    { ...shared, _id: productM, code: 'M-1', name: { it: 'Misto' }, availability: { pos: true, warehouse: false }, bundleProducts: [{ _id: productA, quantity: 1, waste: 0 }], quantity: {} },
    { ...shared, _id: productNoStock, code: 'N-1', name: { it: 'Niente' }, availability: { pos: true, warehouse: false }, quantity: {} },
    { ...shared, _id: productService, code: 'S-1', name: { it: 'Servizio' }, type: 'service', availability: { pos: true, warehouse: false }, quantity: {} },
  ]);
});

/** A service over the real databases, with the collaborators a test replaces. */
function buildService(overrides: { readonly repository?: (repository: WarehouseRepository) => WarehouseRepository; readonly repositoryOver?: (repository: WarehouseRepository) => WarehouseRepository; readonly stockOver?: (stock: StockService) => StockService } = {}) {
  const log = memoryActivityLog();
  const logs = memoryLogger();
  const stockIndexes = createStockIndexGuard(ctx.databases, logs.logger);
  const wrap = (repository: WarehouseRepository, how: ((repository: WarehouseRepository) => WarehouseRepository) | undefined) => (how === undefined ? repository : how(repository));
  const service = createWarehouseService({
    databases: ctx.databases,
    repository: wrap(createWarehouseRepository(ctx.databases), overrides.repository),
    repositoryOver: (joined) => wrap(createWarehouseRepository(joined), overrides.repositoryOver),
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
  });
  const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
  const client = { requestId: 'req-1', ip: null, userAgent: null };
  return { service, owner, access: () => accessFor(owner, w.world.group(0).groupId) as Promise<NonNullable<Awaited<ReturnType<typeof accessFor>>>>, client, log };
}

describe('the permissions of the operations', () => {
  // Each correction counts a stock that is not the one the previous one left.
  let counted = 50;
  const routes: Array<[string, () => Document]> = [
    ['adjustments', () => adjustment([[productA, (counted += 1)]])],
    ['transfers', () => transfer([[productA, 1]])],
    ['productions', () => production(productF, 1)],
  ];

  it('need warehouse:write, are closed to the anonymous, to a store key and to another group, and keep the perimeter of the caller', async () => {
    for (const [path, body] of routes) {
      assert.equal((await post(w.writer, path, body())).status, 201, path);
      assert.equal((await post(w.reader, path, body())).status, 403, path);
      assert.equal((await w.world.office.call('POST', `${root()}/${path}`, undefined, body(), { 'idempotency-key': newKey() })).status, 401, path);
      assert.equal((await w.world.as.call(w.world.office.cluster.dealerB, 'POST', `${root()}/${path}`, body(), { 'idempotency-key': newKey() })).status, 404, path);
      assert.equal((await w.call(w.world.group(1).sa, 'POST', `${root()}/${path}`, body(), { 'idempotency-key': newKey() })).status, 404, path);
      const key = await w.world.activate(w.place);
      assert.equal((await w.world.asStore(key.key, 'POST', `${root()}/${path}`, body(), { 'idempotency-key': newKey() })).status, 403, path);
      // A company administrator and a place administrator of another company see neither the point of sale nor its storage.
      for (const actor of [w.caOther, w.paOther]) {
        assert.equal((await post(actor, path, body())).status, 422, path);
      }
      for (const actor of [w.world.office.cluster.psa, w.world.office.cluster.dealerA, sa(), w.world.group(0).ca, w.world.group(0).pa]) {
        assert.equal((await post(actor, path, body())).status, 201, `${path} ${String(actor)}`);
      }
    }
    assert.deepEqual(failure(await post(w.caOther, 'adjustments', adjustment([[productA, 1]]))), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await post(w.caOther, 'transfers', transfer([[productA, 1]]))), invalid(['from.placeId', 'incorrect']));
  });

  it('are refused with 403 FEATURE_DISABLED whatever the role when the group has not the module', async () => {
    await w.ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': false } });
    for (const [path, body] of routes) {
      for (const actor of [w.world.office.cluster.psa, sa()]) {
        assert.deepEqual(failure(await post(actor, path, body())), [403, 'FEATURE_DISABLED', undefined]);
      }
    }
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
  });

  it('ask for an Idempotency-Key and answer again what the first request answered, and nothing else', async () => {
    for (const [path, body] of routes) {
      const payload = body();
      assert.deepEqual(failure(await post(sa(), path, payload, null)), [422, 'VALIDATION_ERROR', [{ field: 'Idempotency-Key', issue: 'required' }]]);
      const key = newKey();
      const first = await post(sa(), path, payload, key);
      const again = await post(sa(), path, payload, key);
      assert.deepEqual([first.status, again.status, again.body, again.headers.get('location')], [201, 201, first.body, first.headers.get('location')]);
      assert.deepEqual(failure(await post(sa(), path, { ...payload, note: 'other' }, key)), conflict('Idempotency-Key', 'reused'));
    }
    // One operation each, not two: 2 movements each (the correction of 51 and then the stock moved by the others are other movements).
    assert.equal(await w.db().collection('warehouse').distinct('origin.id').then((ids) => ids.length), 3);
  });
});

describe('a correction', () => {
  it('writes the difference against the stock it reads: a positive one in a LC movement, a negative one in a DC one, and ignores what is already as counted', async () => {
    const mark = w.world.office.activity.entries.length;
    const reply = await post(sa(), 'adjustments', adjustment([[productA, 60], [productC, 2], [productD, 7]], { note: 'Inventory' }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const { operation, movements, unchanged } = reply.body.data;
    assert.deepEqual([unchanged, movements.length, operation.kind], [false, 2, 'adjustment']);
    assert.deepEqual([await stockAt(productA), await stockAt(productC), await stockAt(productD)], [60, 2, 7]);
    const movement = byType(reply);
    assert.deepEqual(Object.keys(movement).sort(), ['DC', 'LC']);
    assert.deepEqual(movement['LC']!.lines.map((line: Document) => [line.product.id, line.quantity, line.value]), [[hex(productA), 10, 10]]);
    assert.deepEqual(movement['DC']!.lines.map((line: Document) => [line.product.id, line.quantity, line.value]), [[hex(productC), 3, -3]]);
    assert.equal(reply.headers.get('location'), `/v1${root()}/movements/${movements[0].id}`);
    // The documents are the legacy's: the rule is the one of its backoffice, the record carries the counted quantity, and the movements share one origin and one operation.
    const load = await stored(movement['LC']!.id);
    const unload = await stored(movement['DC']!.id);
    assert.deepEqual(load['rule'], { cashD: false, cashL: false, counterpart: '', default: true, id: '', name: 'Default C', priceType: '', quantity: '+', subtype: '', type: 'L', useLoadUnit: false, value: '+' });
    assert.deepEqual([unload['rule'].quantity, unload['rule'].type, unload['rule'].value, unload['rule'].name], ['-', 'D', '-', 'Default C']);
    assert.deepEqual([load['type'], unload['type'], load['note'], load['supplierId'], load['storageId'], load['placeId'], load['companyId']], ['LC', 'DC', 'Inventory', null, w.cashStorage, w.place, w.company]);
    assert.deepEqual([load['records'][0].correctionValue, unload['records'][0].correctionValue, load['records'][0].price, unload['records'][0].price], [60, 2, 2.5, 4]);
    assert.deepEqual([load['origin'].kind, load['origin'].id.equals(unload['origin'].id), [load['origin'].seq, unload['origin'].seq].sort()], ['manual', true, [0, 1]]);
    assert.deepEqual(load['floodCloud'], { v: 1, operation: { id: load['origin'].id, kind: 'adjustment' } });
    assert.deepEqual(unload['floodCloud'], load['floodCloud']);
    assert.equal(operation.id, hex(load['origin'].id));
    assert.deepEqual([unload['userId'], load['date']], [sa(), new Date('2026-06-15T10:00:00.000Z')]);
    // The detail and the list say which operation a movement is of; the detail shows the other movements of it.
    const shown = (await detail(movement['LC']!.id)).body.data;
    assert.deepEqual([shown.operation, shown.siblings.map((row: Document) => [row.id, row.type, row.lineCount])], [{ id: operation.id, kind: 'adjustment' }, [[movement['DC']!.id, 'DC', 1]]]);
    assert.deepEqual((await list('type=DC')).body.data.map((row: Document) => [row.id, row.operation]), [[movement['DC']!.id, { id: operation.id, kind: 'adjustment' }]]);
    const entry = events(mark).filter((event) => event.action === 'warehouseMovement.created');
    assert.deepEqual([entry.length, entry[0]!.metadata!['operationKind'], entry[0]!.metadata!['operationId'], entry[0]!.metadata!['movements'], entry[0]!.metadata!['lines']], [1, 'adjustment', operation.id, 2, 2]);
  });

  it('writes only a load when everything counted is above the stock, and counts a product that has no stock in the storage as zero', async () => {
    const reply = await post(sa(), 'adjustments', adjustment([[productA, 51], [productF, 4]], { ...at(w.place, w.secondStorage) }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual(Object.keys(byType(reply)), ['LC']);
    assert.deepEqual([await stockAt(productA, w.place, w.secondStorage), await stockAt(productF, w.place, w.secondStorage), await stockAt(productA)], [51, 4, 50]);
    // A count of zero takes the stock out.
    const down = await post(sa(), 'adjustments', adjustment([[productA, 0]]));
    assert.deepEqual([Object.keys(byType(down)), await stockAt(productA)], [['DC'], 0]);
  });

  it('answers 200 with no movement when nothing differs, and writes nothing', async () => {
    const reply = await post(sa(), 'adjustments', adjustment([[productA, 50], [productC, 5], [productF, 0]]));
    assert.deepEqual([reply.status, reply.body.data, reply.headers.get('location')], [200, { operation: null, movements: [], unchanged: true }, null]);
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
    // A stock that differs by less than a millionth is the same stock.
    await w.db().collection('products').updateOne({ _id: productA }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: 50.0000004 } });
    assert.equal((await post(sa(), 'adjustments', adjustment([[productA, 50]]))).status, 200);
  });

  it('refuses a stock that is not a number on the line, and writes nothing for the other lines either', async () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 'x', null]) {
      await w.db().collection('products').updateOne({ _id: productA }, { $set: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: value } });
      assert.deepEqual(failure(await post(sa(), 'adjustments', adjustment([[productC, 1], [productA, 3]]))), invalid(['lines.1.productId', 'invalidStock']), String(value));
    }
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
    assert.equal(await stockAt(productC), 5);
  });

  it('refuses what the server judges: the point of sale, the storage and the products (a service, a product not kept in stock, one that is not there or in the trash)', async () => {
    const cases: Array<[Document, ReadonlyArray<[string, string]>]> = [
      [{ placeId: hex(new ObjectId()) }, [['placeId', 'incorrect']]],
      [{ storageId: hex(w.foreignStorage) }, [['storageId', 'incorrect']]],
      [{ lines: [{ productId: hex(new ObjectId()), countedQuantity: 1 }] }, [['lines.0.productId', 'incorrect']]],
      [{ lines: [{ productId: hex(productA), countedQuantity: 1 }, { productId: hex(productService), countedQuantity: 1 }, { productId: hex(productNoStock), countedQuantity: 1 }, { productId: hex(productF2), countedQuantity: 1 }] }, [['lines.1.productId', 'notAllowed'], ['lines.2.productId', 'notAllowed']]],
    ];
    for (const [overrides, expected] of cases) {
      assert.deepEqual(failure(await post(sa(), 'adjustments', { ...adjustment([[productA, 9]]), ...overrides })), invalid(...expected), JSON.stringify(overrides));
    }
    await w.db().collection('products').updateOne({ _id: productC }, { $set: { trash: true } });
    assert.deepEqual(failure(await post(sa(), 'adjustments', adjustment([[productC, 1]]))), invalid(['lines.0.productId', 'incorrect']));
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
  });

  it('checks the body: unknown keys, a quantity below zero, a product twice, too many lines and a date out of the years', async () => {
    assert.deepEqual(failure(await post(sa(), 'adjustments', { ...adjustment([[productA, 1]]), companyId: hex(w.company) })), invalid(['companyId', 'unknown']));
    assert.deepEqual(failure(await post(sa(), 'adjustments', adjustment([[productA, -1]]))), invalid(['lines.0.countedQuantity', 'minimum']));
    assert.deepEqual(failure(await post(sa(), 'adjustments', adjustment([[productA, 1], [productA, 2]]))), invalid(['lines.1.productId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'adjustments', adjustment([[productA, 1]], { date: '1990-01-01' }))), invalid(['date', 'incorrect']));
    assert.equal((await post(sa(), 'adjustments', { ...adjustment([[productA, 1]]), lines: Array.from({ length: 501 }, () => ({ productId: hex(productA), countedQuantity: 1 })) })).status, 422);
  });

  it('is computed against the stock of the transaction: a sale at the same time makes the write conflict and the correction run again, never a wrong one', async () => {
    let reads = 0;
    const { service, owner, access, client } = buildService({
      repositoryOver: (repository) => ({
        ...repository,
        readStocks: async (...args) => {
          const read = await repository.readStocks(...args);
          reads += 1;
          if (reads === 1) {
            // A sale that is committed after the stock was read (outside the transaction of the correction).
            await w.db().collection('products').updateOne({ _id: productA }, { $inc: { [`quantity.__${hex(w.place)}.__${hex(w.cashStorage)}.value`]: -5 } });
          }
          return read;
        },
      }),
    });
    const body = { date: new Date('2026-06-15'), placeId: w.place, storageId: w.cashStorage, lines: [{ productId: productA, countedQuantity: 60 }] };
    const result = await service.adjust(owner, await access(), body, client);
    // The first attempt read 50 and meant to add 10; the sale made it conflict; the second read 45 and added 15.
    assert.equal(reads, 2);
    assert.equal(await stockAt(productA), 60);
    assert.deepEqual(result.movements.map((movement) => [movement.type, movement.lines[0]!.value]), [['LC', 15]]);
    assert.equal(await w.db().collection('warehouse').countDocuments(), 1);
  });

  it('undoes everything when the stock cannot move a product it was told to move', async () => {
    const ghost = new ObjectId();
    const { service, owner, access, client } = buildService({
      repository: (repository) => ({ ...repository, findProducts: async (...args) => [...(await repository.findProducts(...args)), { id: ghost, type: 'product', inStock: true, hasBundle: false, barcodes: [] }].filter((product) => args[2].some((id) => id.equals(product.id))) }),
    });
    const body = { date: new Date('2026-06-15'), placeId: w.place, storageId: w.cashStorage, lines: [{ productId: productA, countedQuantity: 60 }, { productId: ghost, countedQuantity: 3 }] };
    await assert.rejects(service.adjust(owner, await access(), body, client), (error: { details?: unknown[] }) => JSON.stringify(error.details) === JSON.stringify([{ field: 'lines', issue: 'incorrect' }]));
    assert.deepEqual([await stockAt(productA), await w.db().collection('warehouse').countDocuments()], [50, 0]);
  });
});

describe('a transfer', () => {
  it('unloads the storage of origin with a DT movement and loads the destination with a LT one, the same quantities, in one operation', async () => {
    const reply = await post(sa(), 'transfers', transfer([[productA, 10], [productC, 2.5]], { note: 'Refill' }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage), await stockAt(productC), await stockAt(productC, w.place, w.secondStorage)], [40, 10, 2.5, 2.5]);
    const movement = byType(reply);
    assert.deepEqual(Object.keys(movement).sort(), ['DT', 'LT']);
    assert.deepEqual([movement['DT']!.storageId, movement['LT']!.storageId, movement['DT']!.lines.map((line: Document) => line.value).sort((a: number, b: number) => a - b), movement['LT']!.lines.map((line: Document) => line.value).sort((a: number, b: number) => a - b)], [hex(w.cashStorage), hex(w.secondStorage), [-10, -2.5], [2.5, 10]]);
    const unload = await stored(movement['DT']!.id);
    const load = await stored(movement['LT']!.id);
    assert.deepEqual([unload['rule'].name, unload['rule'].type, load['rule'].type, load['rule'].quantity, unload['note'], load['note']], ['Default T', 'D', 'L', '+', 'Refill', 'Refill']);
    assert.deepEqual(load['floodCloud'], { v: 1, operation: { id: load['origin'].id, kind: 'transfer' } });
    assert.deepEqual([unload['origin'].id.equals(load['origin'].id), unload['companyId'], load['companyId']], [true, w.company, w.company]);
    assert.deepEqual((await list('type=LT')).body.data.map((row: Document) => row.id), [movement['LT']!.id]);
  });

  it('moves stock to another point of sale of the same company, and refuses another company, a point of sale outside the perimeter and the same storage', async () => {
    const reply = await post(sa(), 'transfers', transfer([[productA, 5]], { to: at(w.sisterPlace, w.sisterStorage) }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.sisterPlace, w.sisterStorage)], [45, 5]);
    const load = await stored(byType(reply)['LT']!.id);
    assert.deepEqual([load['placeId'], load['storageId'], load['companyId']], [w.sisterPlace, w.sisterStorage, w.company]);
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1]], { to: at(w.otherPlace, w.foreignStorage) }))), invalid(['to.placeId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1]], { to: { placeId: hex(w.sisterPlace), storageId: hex(w.cashStorage) } }))), invalid(['to.storageId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1]], { from: { placeId: hex(new ObjectId()), storageId: hex(w.cashStorage) } }))), invalid(['from.placeId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1]], { from: { placeId: hex(w.place), storageId: hex(w.foreignStorage) } }))), invalid(['from.storageId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1]], { to: at(w.place, w.cashStorage) }))), invalid(['to.storageId', 'incorrect']));
    // A place administrator moves only between his own points of sale.
    assert.deepEqual(failure(await post(w.world.group(0).pa, 'transfers', transfer([[productA, 1]], { to: at(w.sisterPlace, w.sisterStorage) }))), invalid(['to.placeId', 'incorrect']));
    assert.equal((await post(w.world.group(0).ca, 'transfers', transfer([[productA, 1]], { to: at(w.sisterPlace, w.sisterStorage) }))).status, 201);
  });

  it('refuses a product that is not kept in stock or is not there, and the unknown keys', async () => {
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[productA, 1], [productService, 1], [productM, 1], [productNoStock, 1]]))), invalid(['lines.1.productId', 'notAllowed'], ['lines.2.productId', 'notAllowed'], ['lines.3.productId', 'notAllowed']));
    assert.deepEqual(failure(await post(sa(), 'transfers', transfer([[new ObjectId(), 1]]))), invalid(['lines.0.productId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'transfers', { ...transfer([[productA, 1]]), lines: [{ productId: hex(productA), quantity: 0 }] })), invalid(['lines.0.quantity', 'minimum']));
    assert.deepEqual(failure(await post(sa(), 'transfers', { ...transfer([[productA, 1]]), ruleId: 'ls' })), invalid(['ruleId', 'unknown']));
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
  });

  it('undoes everything when the stock cannot move a product', async () => {
    const ghost = new ObjectId();
    const { service, owner, access, client } = buildService({
      repository: (repository) => ({ ...repository, findProducts: async (...args) => [...(await repository.findProducts(...args)), { id: ghost, type: 'product', inStock: true, hasBundle: false, barcodes: [] }].filter((product) => args[2].some((id) => id.equals(product.id))) }),
    });
    const body = { date: new Date('2026-06-15'), from: { placeId: w.place, storageId: w.cashStorage }, to: { placeId: w.place, storageId: w.secondStorage }, lines: [{ productId: productA, quantity: 4 }, { productId: ghost, quantity: 1 }] };
    await assert.rejects(service.transfer(owner, await access(), body, client), (error: { code?: string }) => error.code === 'VALIDATION_ERROR');
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage), await w.db().collection('warehouse').countDocuments()], [50, 0, 0]);
  });
});

describe('a production', () => {
  const costOf = async (id: ObjectId) => (await w.db().collection('products').findOne({ _id: id }))!['lastAveragePrice'];

  it('loads the finished product and unloads its components with the quantity of the bill and the waste, priced at the cost of the components, and leaves the costs alone', async () => {
    const costsBefore = await Promise.all([productA, productC, productF].map(costOf));
    const reply = await post(sa(), 'productions', production(productF, 3, { note: 'Batch 1' }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    // 3 x 2 x 1.1 = 6.6 of A, 3 x 1 of C; 3 of the finished product in the other storage.
    assert.deepEqual([rounded(await stockAt(productA)), await stockAt(productC), await stockAt(productF, w.place, w.secondStorage), await stockAt(productF)], [43.4, 2, 3, 0]);
    const movement = byType(reply);
    assert.deepEqual(Object.keys(movement).sort(), ['DP', 'LP']);
    assert.deepEqual(movement['DP']!.lines.map((line: Document) => [line.product.id, line.quantity, line.value]).sort(), [[hex(productA), 6.6, -6.6], [hex(productC), 3, -3]].sort());
    // One unit costs 2 x 1.1 x 2.5 + 1 x 4 = 9.5.
    const finished = (await stored(movement['LP']!.id))['records'][0];
    assert.deepEqual([finished.product._id, finished.quantity, finished.value, finished.price, finished.discountedPrice, finished.tax, finished.barcode], [productF, 3, 3, 9.5, 9.5, 0, null]);
    const unload = await stored(movement['DP']!.id);
    assert.deepEqual([unload['rule'].name, unload['type'], unload['storageId'], (await stored(movement['LP']!.id))['storageId'], unload['note']], ['Default P', 'DP', w.cashStorage, w.secondStorage, 'Batch 1']);
    assert.deepEqual(unload['floodCloud'], { v: 1, operation: { id: unload['origin'].id, kind: 'production' } });
    assert.deepEqual(await Promise.all([productA, productC, productF].map(costOf)), costsBefore);
    assert.deepEqual((await detail(movement['DP']!.id)).body.data.siblings.map((row: Document) => row.type), ['LP']);
  });

  it('expands a bill that has a product not kept in stock in it, moves between two points of sale and prices a component with no cost at zero', async () => {
    const reply = await post(sa(), 'productions', production(productF2, 2, { to: at(w.sisterPlace, w.sisterStorage) }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    // 2 menus of 3 mixed products of 1 of A each: 6 of A, at 2.5 each, 7.5 a menu.
    assert.deepEqual([await stockAt(productA), await stockAt(productF2, w.sisterPlace, w.sisterStorage)], [44, 2]);
    assert.equal((await stored(byType(reply)['LP']!.id))['records'][0].price, 7.5);
    await w.db().collection('products').updateOne({ _id: productF }, { $set: { bundleProducts: [{ _id: productD, quantity: 1, waste: 0 }] } });
    const free = await post(sa(), 'productions', production(productF, 1));
    assert.equal((await stored(byType(free)['LP']!.id))['records'][0].price, 0);
    assert.equal(await stockAt(productD), 6);
  });

  it('takes the components and the finished product from the same storage, and refuses what is not a product made of components', async () => {
    assert.equal((await post(sa(), 'productions', production(productF, 1, { to: at(w.place, w.cashStorage) }))).status, 201);
    assert.deepEqual([rounded(await stockAt(productA)), await stockAt(productF)], [47.8, 1]);
    for (const [productId, issue] of [[productA, 'notAllowed'], [productNoStock, 'notAllowed'], [productService, 'notAllowed'], [productM, 'notAllowed'], [new ObjectId(), 'incorrect']] as const) {
      assert.deepEqual(failure(await post(sa(), 'productions', production(productId, 1))), invalid(['productId', issue]), String(productId));
    }
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 1, { to: at(w.otherPlace, w.foreignStorage) }))), invalid(['to.placeId', 'incorrect']));
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 0))), invalid(['quantity', 'minimum']));
  });

  it('refuses a bill that cannot be read whole: a component that is gone, a bill that contains itself, a bill of services only and one that is too large', async () => {
    await w.db().collection('products').deleteOne({ _id: productA });
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 1))), invalid(['productId', 'incorrect']));
    await w.db().collection('products').updateOne({ _id: productF }, { $set: { bundleProducts: [{ _id: productF, quantity: 1, waste: 0 }] } });
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 1))), invalid(['productId', 'incorrect']));
    await w.db().collection('products').updateOne({ _id: productF }, { $set: { bundleProducts: [{ _id: productService, quantity: 1, waste: 0 }] } });
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 1))), invalid(['productId', 'notAllowed']));
    await w.db().collection('products').updateOne({ _id: productF }, { $set: { bundleProducts: Array.from({ length: 2001 }, () => ({ _id: new ObjectId(), quantity: 1, waste: 0 })) } });
    assert.deepEqual(failure(await post(sa(), 'productions', production(productF, 1))), invalid(['productId', 'incorrect']));
    assert.equal(await w.db().collection('warehouse').countDocuments(), 0);
  });

  it('undoes everything when the stock cannot move the finished product', async () => {
    const { service, owner, access, client } = buildService({
      stockOver: (stock) => ({ ...stock, reconcileOrigin: async (...args) => ({ ...(await stock.reconcileOrigin(...args)), anomalies: [{ code: 'productMissing' as const, productId: hex(productF) }] }) }),
    });
    const body = { date: new Date('2026-06-15'), productId: productF, quantity: 1, from: { placeId: w.place, storageId: w.cashStorage }, to: { placeId: w.place, storageId: w.secondStorage } };
    await assert.rejects(service.produce(owner, await access(), body, client), (error: { code?: string }) => error.code === 'VALIDATION_ERROR');
    assert.deepEqual([await stockAt(productA), await stockAt(productF, w.place, w.secondStorage), await w.db().collection('warehouse').countDocuments()], [50, 0, 0]);
  });
});

describe('the cancellation of an operation', () => {
  it('cancels the whole operation once in a bulk cancellation: its second movement is already cancelled by the first', async () => {
    const reply = await post(sa(), 'transfers', transfer([[productA, 10]]));
    const movement = byType(reply);
    const answer = await w.call(sa(), 'POST', `${root()}/movements/cancellation`, { ids: [movement['LT']!.id, movement['DT']!.id] });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body.data.results, [
      { id: movement['LT']!.id, outcome: 'canceled' },
      { id: movement['DT']!.id, outcome: 'skipped', issue: 'alreadyCanceled' },
    ]);
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage)], [50, 0]);
  });

  it('cancels all the movements of a transfer from any one of them, each reversed with its own rule inverted, and links every pair', async () => {
    const reply = await post(sa(), 'transfers', transfer([[productA, 10]]));
    const movement = byType(reply);
    const operation = reply.body.data.operation.id as string;
    const mark = w.world.office.activity.entries.length;
    const answer = await cancel(movement['LT']!.id);
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage)], [50, 0]);
    const original = { DT: await stored(movement['DT']!.id), LT: await stored(movement['LT']!.id) };
    const reversalOfLoad = await stored(original.LT['floodCloud'].canceled.reversalId.toHexString());
    const reversalOfUnload = await stored(original.DT['floodCloud'].canceled.reversalId.toHexString());
    // The load is undone by an unload and the other way round, in the type of the operation, never with the rules of the cash desks.
    assert.deepEqual([reversalOfLoad['type'], reversalOfLoad['rule'].type, reversalOfLoad['rule'].quantity, reversalOfLoad['rule'].name, reversalOfLoad['storageId']], ['DT', 'D', '-', 'Default T', w.secondStorage]);
    assert.deepEqual([reversalOfUnload['type'], reversalOfUnload['rule'].type, reversalOfUnload['rule'].quantity, reversalOfUnload['storageId']], ['LT', 'L', '+', w.cashStorage]);
    assert.deepEqual([reversalOfLoad['floodCloud'].cancels, reversalOfUnload['floodCloud'].cancels], [original.LT['_id'], original.DT['_id']]);
    assert.deepEqual(reversalOfLoad['floodCloud'].operation, { id: original.LT['origin'].id, kind: 'transfer' });
    assert.deepEqual([original.DT['floodCloud'].canceled.userId, original.LT['floodCloud'].canceled.userId, original.DT['floodCloud'].canceled.at.getTime() === original.LT['floodCloud'].canceled.at.getTime()], [sa(), sa(), true]);
    assert.deepEqual([reversalOfLoad['origin'].seq, reversalOfUnload['origin'].seq].sort(), [2, 3]);
    // The answer is the movement that was asked for, and the location its reversal; the others are its siblings.
    assert.equal(answer.headers.get('location'), `/v1${root()}/movements/${hex(reversalOfLoad['_id'])}`);
    assert.deepEqual([answer.body.data.id, answer.body.data.canceled, answer.body.data.cancellation.reversalId, answer.body.data.operation.id], [movement['LT']!.id, true, hex(reversalOfLoad['_id']), operation]);
    assert.deepEqual(answer.body.data.siblings.map((row: Document) => [row.id, row.canceled, row.reversalOf]).sort(), [[movement['DT']!.id, true, null], [hex(reversalOfLoad['_id']), false, movement['LT']!.id], [hex(reversalOfUnload['_id']), false, movement['DT']!.id]].sort());
    assert.equal(answer.headers.get('etag'), (await detail(movement['LT']!.id)).headers.get('etag'));
    const entry = events(mark).filter((event) => event.action === 'warehouseMovement.canceled');
    assert.deepEqual([entry.length, entry[0]!.metadata!['operationKind'], entry[0]!.metadata!['operationId'], entry[0]!.metadata!['movements'], entry[0]!.metadata!['reversalId']], [1, 'transfer', operation, 2, hex(reversalOfLoad['_id'])]);
    // Once, whichever movement is asked for; and the reversals are not movements to cancel again.
    assert.deepEqual(failure(await cancel(movement['DT']!.id)), conflict('canceled', 'already'));
    assert.deepEqual(failure(await cancel(hex(reversalOfLoad['_id']))), conflict('reversal', 'impossible'));
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage), await w.db().collection('warehouse').countDocuments()], [50, 0, 4]);
  });

  it('cancels a correction and a production the same way, whatever the movement it is asked for', async () => {
    const corrected = await post(sa(), 'adjustments', adjustment([[productA, 60], [productC, 2]]));
    const reversal = await cancel(byType(corrected)['DC']!.id);
    assert.equal(reversal.status, 201, JSON.stringify(reversal.body));
    assert.deepEqual([await stockAt(productA), await stockAt(productC)], [50, 5]);
    const types = (await w.db().collection('warehouse').find({ 'floodCloud.cancels': { $exists: true } }).toArray()).map((movement) => [movement['type'], movement['rule'].type]).sort();
    assert.deepEqual(types, [['DC', 'D'], ['LC', 'L']]);
    const made = await post(sa(), 'productions', production(productF, 3));
    assert.equal((await cancel(byType(made)['LP']!.id)).status, 201);
    assert.deepEqual([rounded(await stockAt(productA)), await stockAt(productC), await stockAt(productF, w.place, w.secondStorage)], [50, 5, 0]);
    const produced = await w.db().collection('warehouse').find({ 'floodCloud.operation.kind': 'production' }).toArray();
    assert.deepEqual(produced.map((movement) => [movement['type'], movement['floodCloud'].canceled !== undefined, movement['floodCloud'].cancels !== undefined]).sort(), [['DP', false, true], ['DP', true, false], ['LP', false, true], ['LP', true, false]].sort());
  });

  it('is refused whole when a product is gone, when a sibling was already cancelled or when the caller does not see all of it, and leaves everything as it was', async () => {
    const made = await post(sa(), 'productions', production(productF, 1));
    const ids = Object.values(byType(made)).map((movement) => movement['id'] as string);
    await w.db().collection('products').deleteOne({ _id: productC });
    assert.deepEqual(failure(await cancel(ids[0]!)), conflict('reversal', 'impossible'));
    assert.deepEqual(await w.db().collection('warehouse').find({ 'floodCloud.canceled': { $exists: true } }).toArray(), []);
    assert.equal(await w.db().collection('warehouse').countDocuments(), 2);

    const moved = await post(sa(), 'transfers', transfer([[productA, 3]], { to: at(w.sisterPlace, w.sisterStorage) }));
    const [unload, load] = [byType(moved)['DT']!.id as string, byType(moved)['LT']!.id as string];
    // A place administrator sees the unload (his point of sale) and not the load (another one): he cannot cancel half of it, and sees only half of it.
    const pa = w.world.group(0).pa;
    assert.equal((await detail(load, pa)).status, 404);
    assert.deepEqual((await detail(unload, pa)).body.data.siblings, []);
    assert.equal((await cancel(unload, pa, (await detail(unload, pa)).headers.get('etag')!)).status, 404);
    assert.equal(rounded(await stockAt(productA)), 44.8);
    // A sibling cancelled already (by hand in the database) makes it a cancellation that is done.
    await w.db().collection('warehouse').updateOne({ _id: new ObjectId(load) }, { $set: { 'floodCloud.canceled': { at: new Date(), userId: sa(), reversalId: null } } });
    assert.deepEqual(failure(await cancel(unload)), conflict('canceled', 'already'));
    assert.equal(rounded(await stockAt(productA)), 44.8);
  });

  it('lets only one of two cancellations at the same time write the reversals', async () => {
    const made = await post(sa(), 'transfers', transfer([[productA, 10]]));
    const [unload, load] = [byType(made)['DT']!.id as string, byType(made)['LT']!.id as string];
    const tags = [(await detail(unload)).headers.get('etag')!, (await detail(load)).headers.get('etag')!];
    const replies = await Promise.all([cancel(unload, sa(), tags[0]), cancel(load, sa(), tags[1]), cancel(unload, w.world.group(0).ca, tags[0])]);
    assert.equal(replies.filter((reply) => reply.status === 201).length, 1);
    assert.ok(replies.filter((reply) => reply.status !== 201).every((reply) => [409, 412].includes(reply.status)), JSON.stringify(replies.map((reply) => reply.status)));
    assert.deepEqual([await stockAt(productA), await stockAt(productA, w.place, w.secondStorage), await w.db().collection('warehouse').countDocuments()], [50, 0, 4]);
  });

  it('treats an operation whose damaged marks cannot be read as a plain movement: the link is by the movement asked for, and the activity says what it can', async () => {
    const made = await post(sa(), 'adjustments', adjustment([[productA, 55]]));
    const id = byType(made)['LC']!.id as string;
    await w.db().collection('warehouse').updateOne({ _id: new ObjectId(id) }, { $set: { 'floodCloud.operation.id': 'zz' } });
    const mark = w.world.office.activity.entries.length;
    const answer = await cancel(id);
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.deepEqual([answer.body.data.operation, await stockAt(productA)], [{ id: null, kind: 'adjustment' }, 50]);
    const reversal = await stored(answer.headers.get('location')!.split('/').at(-1)!);
    assert.deepEqual(reversal['floodCloud'], { v: 1, cancels: new ObjectId(id) });
    assert.deepEqual([events(mark)[0]!.metadata!['operationId'], events(mark)[0]!.metadata!['operationKind']], ['', 'adjustment']);
    const second = await post(sa(), 'adjustments', adjustment([[productA, 56]]));
    const other = byType(second)['LC']!.id as string;
    await w.db().collection('warehouse').updateOne({ _id: new ObjectId(other) }, { $set: { 'floodCloud.operation.kind': 'weird' } });
    assert.equal((await cancel(other)).status, 201);
    assert.deepEqual([(await detail(other)).body.data.operation.kind, await stockAt(productA)], ['weird', 50]);
    assert.equal(events(mark).at(-1)!.metadata!['operationKind'], 'weird');
    // An operation that lost its kind: the movement is cancelled alone, and the activity has the id of the operation and no kind.
    const third = await post(sa(), 'adjustments', adjustment([[productA, 57]]));
    const kindless = byType(third)['LC']!.id as string;
    const operationId = third.body.data.operation.id as string;
    await w.db().collection('warehouse').updateOne({ _id: new ObjectId(kindless) }, { $unset: { 'floodCloud.operation.kind': '' } });
    assert.equal((await cancel(kindless)).status, 201);
    assert.deepEqual([(await detail(kindless)).body.data.operation, await stockAt(productA)], [{ id: operationId, kind: null }, 50]);
    assert.deepEqual([events(mark).at(-1)!.metadata!['operationKind'], events(mark).at(-1)!.metadata!['operationId']], ['', operationId]);
  });

  it('keeps cancelling a movement of no operation as before, and its siblings are none', async () => {
    const plain = await w.call(sa(), 'POST', `${root()}/movements`, { type: 'L', date: '2026-06-15T10:00:00.000Z', ...at(w.place, w.cashStorage), ruleId: 'l2', lines: [{ productId: hex(productA), quantity: 2 }] }, { 'idempotency-key': newKey() });
    const shown = await detail(plain.body.data.id);
    assert.deepEqual([shown.body.data.operation, shown.body.data.siblings], [null, []]);
    const answer = await cancel(plain.body.data.id);
    assert.deepEqual([answer.status, answer.body.data.siblings, answer.body.data.operation], [201, [], null]);
    assert.equal(await stockAt(productA), 50);
  });
});

describe('the reads of an operation', () => {
  it('read a movement that lacks its marks as one with nothing in it, and the service refuses a reversal it cannot pair', async () => {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const origin = new ObjectId();
    await w.db().collection('warehouse').insertMany([
      { _id: new ObjectId(), origin: { kind: 'manual', id: origin, seq: 0 }, companyId: w.company, placeId: 'x', storageId: 'y', supplierId: 'z', type: 7, rule: 'r', floodCloud: 'bad', records: 'bad' },
      { _id: new ObjectId(), origin: { kind: 'manual', id: origin, seq: 1 }, companyId: w.company, records: ['x', { product: 'x' }, { product: { _id: 5 } }, { product: { _id: 'zz' } }, { product: { _id: 'a'.repeat(24) } }] },
    ]);
    const found = await createWarehouseRepository(ctx.databases).findOperation(owner, access, origin, null);
    assert.deepEqual(found.map((movement) => [movement.type, movement.rule, movement.placeId, movement.storageId, movement.supplierId, movement.reversal, movement.canceled, movement.productIds]), [[null, null, null, null, null, false, false, []], [null, null, null, null, null, false, false, ['a'.repeat(24)]]]);
    // The service pairs the reversals with the movements read again: with none to read, the cancellation is refused whole.
    const made = await post(sa(), 'transfers', transfer([[productA, 2]]));
    let calls = 0;
    const { service, access: serviceAccess, owner: caller, client } = buildService({
      repositoryOver: (repository) => ({ ...repository, findOperation: async (...args) => { calls += 1; return calls === 3 ? [] : repository.findOperation(...args); } }),
    });
    const tag = (await detail(byType(made)['LT']!.id)).headers.get('etag')!.replace(/^W\/"|"$/g, '');
    await assert.rejects(service.cancel(caller, await serviceAccess(), new ObjectId(byType(made)['LT']!.id), tag, client), (error: { code?: string }) => error.code === 'CONFLICT');
    assert.equal(await stockAt(productA), 48);
  });

  it('read the stock of a product whose quantity is damaged at any depth as zero, and a load whose records name no product writes no supplier', async () => {
    const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
    const access = (await accessFor(owner, w.world.group(0).groupId))!;
    const [odd, oddPlace, oddStorage] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const shape = { type: 'product', categories: [], bundleProducts: [], barcode: [], availability: { pos: true, warehouse: true } };
    await w.db().collection('products').insertMany([
      { ...shape, _id: odd, quantity: 'bad' },
      { ...shape, _id: oddPlace, quantity: { [`__${hex(w.place)}`]: 'bad' } },
      { ...shape, _id: oddStorage, quantity: { [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: 'bad' } } },
    ]);
    const stocks = await createWarehouseRepository(ctx.databases).readStocks(owner, access, [odd, oddPlace, oddStorage], w.place, w.cashStorage);
    assert.deepEqual([...stocks.values()], [0, 0, 0]);
    const { service, owner: caller, access: serviceAccess, client } = buildService({
      repositoryOver: (repository) => ({ ...repository, findOne: async (...args) => ({ ...(await repository.findOne(...args))!, records: [{ product: {} }] }) }),
    });
    const before = JSON.stringify((await w.db().collection('products').findOne({ _id: productA }))!['suppliers']);
    await service.create(caller, await serviceAccess(), { type: 'L', date: new Date('2026-06-15'), placeId: w.place, storageId: w.cashStorage, ruleId: 'ls', supplierId: w.supplier, lines: [{ productId: productA, quantity: 1 }] }, client);
    assert.equal(JSON.stringify((await w.db().collection('products').findOne({ _id: productA }))!['suppliers']), before);
  });
});

describe('the pinned keys of the writes that move stock', () => {
  const movement = (): Document => ({ type: 'L', date: '2026-06-15T10:00:00.000Z', ...at(w.place, w.cashStorage), ruleId: 'l2', lines: [{ productId: hex(productA), quantity: 3 }] });
  const cases: Array<[string, () => Document, number]> = [
    ['movements', movement, 53],
    ['adjustments', () => adjustment([[productA, 60]]), 60],
    ['transfers', () => transfer([[productA, 4]]), 46],
    ['productions', () => production(productF, 1), 47.8],
  ];

  for (const [path, payload, expected] of cases) {
    it(`never writes the ${path} again when a key that did not finish is repeated after five minutes, and still replays a finished one`, async () => {
      const key = newKey();
      const first = await post(sa(), path, payload(), key);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      assert.equal(rounded(await stockAt(productA)), expected);
      const written = await w.db().collection('warehouse').countDocuments();
      // A finished key replays the same answer and writes nothing.
      const replay = await post(sa(), path, payload(), key);
      assert.deepEqual([replay.status, replay.body], [201, first.body]);
      assert.equal(await w.db().collection('warehouse').countDocuments(), written);
      // The answer was lost: the record is in progress. Past the five minutes of an ordinary key the write must still not run again.
      assert.equal(await stallIdempotencyRecord(w.ctx.databases, key), true, 'the key is pinned');
      w.world.office.clock.advance(IDEMPOTENCY_IN_PROGRESS_MS + 1000);
      assert.deepEqual(failure(await post(sa(), path, payload(), key)), conflict('Idempotency-Key', 'pending'));
      w.world.office.clock.advance(-(IDEMPOTENCY_IN_PROGRESS_MS + 1000)); // The sessions of the test must not expire.
      assert.equal(await w.db().collection('warehouse').countDocuments(), written, 'no second movement');
      assert.equal(rounded(await stockAt(productA)), expected, 'the stock moved once');
    });
  }
});
