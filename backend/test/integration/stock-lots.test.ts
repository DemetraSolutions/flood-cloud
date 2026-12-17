import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { inGroupTransaction, sessionDatabases } from '../../src/db/session-databases.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockRepository } from '../../src/modules/stock/stock.repository.ts';
import type { StockOrigin } from '../../src/modules/stock/stock.repository.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import type { StockTarget } from '../../src/modules/stock/stock.service.ts';
import type { StockLine } from '../../src/modules/stock/stock.resolve.ts';
import { StockRefusal } from '../../src/modules/stock/stock.tracking.ts';
import { WAREHOUSE_STORAGE_INDEX } from '../../src/modules/warehouse/warehouse.indexes.ts';

const RULES = {
  d1: { id: 'd1', type: 'D', quantity: '-', value: '=', cashD: true, cashL: false, name: 'Sale', default: true },
  l1: { id: 'l1', type: 'L', quantity: '+', value: '=', cashL: true, cashD: false, name: 'Return', default: true },
  m1: { id: 'm1', type: 'L', quantity: '+', value: '=', cashL: false, cashD: false, name: 'Manual load' },
  m2: { id: 'm2', type: 'D', quantity: '-', value: '=', cashL: false, cashD: false, name: 'Manual unload' },
};
/** What a reversal of a manual movement carries: the rules of the movements it undoes. */
const REVERSAL = { rule: RULES.m1, rules: { L: { ...RULES.m1 }, D: { ...RULES.m2 } }, floodCloud: { v: 1 } };
const DATE = new Date('2026-11-27T10:00:00Z');
const NOW = Date.parse('2026-11-27T12:00:00Z');

describe('the stock service by lot and serial number on a real database', () => {
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());

  /** A group with the tracking on, its point of sale, two storages and the rules; every test has its own. */
  async function world(options: { tracking?: boolean } = {}) {
    const groupId = new ObjectId();
    const placeId = new ObjectId();
    const otherPlace = new ObjectId();
    const companyId = new ObjectId();
    const cash = new ObjectId();
    const back = new ObjectId();
    await ctx.databases.common().collection('groups').insertOne({ _id: groupId, settings: { warehouse: true, stockTracking: options.tracking ?? true }, warehouseRules: RULES });
    const db = ctx.databases.group(groupId, 'cluster0');
    await ctx.databases.common().collection('places').insertMany([
      { _id: placeId, groupId, storages: [{ id: back, name: 'Back', cash: false }, { id: cash, name: 'Shop', cash: true }] },
      { _id: otherPlace, groupId, storages: [{ id: back, name: 'Back', cash: false }, { id: cash, name: 'Shop', cash: true }] },
    ]);
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))! as GroupAccess;
    const logs = memoryLogger();
    let clock = NOW;
    const lotIds: ObjectId[] = [];
    const service = createStockService({ databases: ctx.databases, indexes: createStockIndexGuard(ctx.databases, logs.logger), now: () => clock, newLotId: () => new ObjectId() });
    const lot = (code: string, expiry: string | null, day = 1): Document => ({ _id: new ObjectId(), code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });
    const leaf = (stock: number, lots: Record<string, number> = {}): Document => ({ value: stock, min: 1, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([hexId, amount]) => [`__${hexId}`, amount])) }) });
    const product = async (fields: Document = {}, stock = 0, lots: Record<string, number> = {}): Promise<ObjectId> => {
      const _id = new ObjectId();
      await db.collection('products').insertOne({ _id, type: 'product', code: 'P', name: { it: 'Product' }, availability: { pos: true, warehouse: true }, measureLoad: 'cs', measureDownload: 'pz', measureConversionRatio: 1, bundleProducts: [], barcode: [], quantity: { [`__${placeId.toHexString()}`]: { [`__${cash.toHexString()}`]: leaf(stock, lots) } }, lastAveragePrice: { total: { weightedAveragePrice: 2.5 } }, ...fields });
      return _id;
    };
    const stored = async (productId: ObjectId): Promise<Document> => (await db.collection('products').findOne({ _id: productId }))!;
    const level = async (productId: ObjectId, storage = cash, place = placeId): Promise<{ value: number; lots: Record<string, number> }> => {
      const found = ((await stored(productId))['quantity'] as Document)[`__${place.toHexString()}`]?.[`__${storage.toHexString()}`] as Document | undefined;
      return { value: (found?.['value'] as number | undefined) ?? 0, lots: Object.fromEntries(Object.entries((found?.['lots'] as Document | undefined) ?? {}).map(([key, amount]) => [key.slice(2), amount as number])) };
    };
    const serials = async (productId: ObjectId): Promise<string[]> => (((await stored(productId))['serials'] as Document[] | undefined) ?? []).map((entry) => `${entry['number'] as string}@${(entry['placeId'] as ObjectId).equals(placeId) ? 'p1' : 'p2'}:${(entry['storageId'] as ObjectId).equals(cash) ? 'cash' : 'back'}`).sort();
    const movements = (filter: Document = {}) => db.collection('warehouse').find(filter).sort({ 'origin.seq': 1, _id: 1 }).toArray();
    const target = (unload: StockLine[], load: StockLine[] = [], extra: Partial<StockTarget> = {}): StockTarget => ({ companyId, placeId, date: DATE, unload, load, ...extra });
    const line = (productId: ObjectId, quantity: number, extra: Partial<StockLine> = {}): StockLine => ({ productId: productId.toHexString(), quantity, unit: 'load', ...extra });
    const origin = (kind: StockOrigin['kind'] = 'sale', id = new ObjectId()): StockOrigin => ({ kind, id });
    const actor = { userId: principal.userId };
    const reconcile = (from: StockOrigin, to: StockTarget | null, baseline: Parameters<typeof service.reconcileOrigin>[5] = [], reversal?: Parameters<typeof service.reconcileOrigin>[6]) => service.reconcileOrigin(principal, access, from, to, actor, baseline, reversal);
    const manual = (unload: StockLine[], load: StockLine[] = [], extra: Partial<StockTarget> = {}) => target(unload, load, { ruleId: unload.length > 0 ? 'm2' : 'm1', ...extra });
    return { groupId, placeId, otherPlace, companyId, cash, back, db, principal, access, service, product, stored, level, serials, movements, target, manual, line, origin, reconcile, lot, leaf, lotIds, tick: (ms: number) => (clock += ms) };
  }

  const hex = (id: ObjectId): string => id.toHexString();
  const refusal = (code: string) => (error: unknown) => error instanceof StockRefusal && error.code === code;

  it('moves the stock of the lots a manual load names, one record for each lot with the snapshot of the lot and the serial numbers none', async () => {
    const w = await world();
    const [a, b] = [w.lot('A', '2026-12-01'), w.lot('B', '2027-01-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b] }, 3);
    const outcome = await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 5, { lots: [{ lotId: hex(a['_id']), quantity: 2 }, { lotId: hex(b['_id']), quantity: 3 }] })]));
    assert.deepEqual(outcome, { movementIds: outcome.movementIds, anomalies: [] });
    assert.equal(outcome.movementIds.length, 1);
    assert.deepEqual(await w.level(item), { value: 8, lots: { [hex(a['_id'])]: 2, [hex(b['_id'])]: 3 } });
    const [movement] = await w.movements();
    const records = movement!['records'] as Document[];
    assert.equal(records.length, 2);
    assert.deepEqual(records.map((record) => [record['value'], record['lot'].code, record['lot'].id.equals(records[0]!['lot'].id)]), [[2, 'A', true], [3, 'B', false]]);
    assert.deepEqual(records[0]!['lot'].expiry, new Date('2026-12-01'));
    assert.equal(records[0]!['serials'], undefined);
    // Unassigned = total less the lots: the 3 that were there before.
    const unload = await w.reconcile(w.origin('manual'), w.manual([w.line(item, 4, { lots: [{ lotId: hex(a['_id']), quantity: 1 }, { lotId: '-', quantity: 3 }] })]));
    assert.equal(unload.movementIds.length, 1);
    assert.deepEqual(await w.level(item), { value: 4, lots: { [hex(a['_id'])]: 1, [hex(b['_id'])]: 3 } });
    const second = (await w.movements())[1]!['records'] as Document[];
    assert.deepEqual(second.map((record) => [record['value'], record['lot']?.code ?? null]), [[-1, 'A'], [-3, null]]);
  });

  it('refuses what a manual line names wrongly: an unknown lot, a lot with too little stock, a lot code that is taken, one past the limit, a missing expiry, a product that is not tracked', async () => {
    const w = await world();
    const a = w.lot('A', '2026-12-01');
    const item = await w.product({ tracking: 'lotExpiry', lots: [a] }, 0, { [hex(a['_id'])]: 1 });
    const plain = await w.product();
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1, { lots: [{ lotId: hex(new ObjectId()), quantity: 1 }] })])), refusal('lotUnknown'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([w.line(item, 2, { lots: [{ lotId: hex(a['_id']), quantity: 2 }] })])), refusal('lotInsufficient'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1, { newLot: { code: 'a', expiry: new Date('2027-01-01') } })])), refusal('lotCodeTaken'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1, { newLot: { code: 'N', expiry: null } })])), refusal('expiryRequired'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(plain, 1, { newLot: { code: 'N', expiry: null } })])), refusal('notTracked'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(plain, 1, { serials: ['S1'] })])), refusal('notTracked'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1, { serials: ['S1'] })])), refusal('notTracked'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, { newLot: { code: 'N1', expiry: new Date('2027-01-01') } }), w.line(item, 1, { newLot: { code: 'n1', expiry: new Date('2027-01-01') } })])), refusal('lotCodeTaken'));
    assert.deepEqual(await w.movements(), []);
    // The limit: a product that has the most lots takes no new one.
    const full = await w.product({ tracking: 'lot', lots: Array.from({ length: 100 }, (_, index) => w.lot(`L${String(index)}`, null)) });
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(full, 1, { newLot: { code: 'one more', expiry: null } })])), refusal('lotLimitReached'));
    // A group that has no tracking treats the same product as not tracked, and the numbers of the lines are refused.
    const off = await world({ tracking: false });
    const lotted = await off.product({ tracking: 'lot', lots: [w.lot('A', null)] });
    await assert.rejects(off.reconcile(off.origin('manual'), off.manual([], [off.line(lotted, 1, { newLot: { code: 'N', expiry: null } })])), refusal('notTracked'));
    const plainMove = await off.reconcile(off.origin('manual'), off.manual([], [off.line(lotted, 1)]));
    assert.equal(plainMove.movementIds.length, 1);
    assert.deepEqual(await off.level(lotted), { value: 1, lots: {} });
  });

  it('creates the lots a line names, before the stock moves, and writes the record with the new lot', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'lotExpiry', lots: [] });
    const outcome = await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 4, { newLot: { code: 'N-1', expiry: new Date('2027-05-01') } }), w.line(item, 2, { newLot: { code: 'N-2', expiry: new Date('2027-06-01') } })]));
    assert.deepEqual(outcome.anomalies, []);
    const product = await w.stored(item);
    const lots = product['lots'] as Document[];
    assert.deepEqual(lots.map((entry) => entry['code']), ['N-1', 'N-2']);
    assert.deepEqual(await w.level(item), { value: 6, lots: { [hex(lots[0]!['_id'])]: 4, [hex(lots[1]!['_id'])]: 2 } });
    assert.deepEqual(((await w.movements())[0]!['records'] as Document[]).map((record) => record['lot'].code), ['N-1', 'N-2']);
  });

  it('allocates an unload by soonest expiry first (FEFO), oldest entry first without expiry dates (FIFO), and the rest to the unassigned part, which may go negative', async () => {
    const w = await world();
    const [late, soon, none] = [w.lot('late', '2027-01-01', 1), w.lot('soon', '2026-12-01', 5), w.lot('none', null, 2)];
    const fefo = await w.product({ tracking: 'lotExpiry', lots: [late, soon, none] }, 9, { [hex(late['_id'])]: 3, [hex(soon['_id'])]: 2, [hex(none['_id'])]: 3 });
    const outcome = await w.reconcile(w.origin(), w.target([w.line(fefo, 6)]));
    assert.deepEqual(outcome.anomalies, []);
    assert.deepEqual(await w.level(fefo), { value: 3, lots: { [hex(late['_id'])]: 0, [hex(soon['_id'])]: 0, [hex(none['_id'])]: 2 } });
    assert.deepEqual(((await w.movements())[0]!['records'] as Document[]).map((record) => [record['lot'].code, record['value']]), [['soon', -2], ['late', -3], ['none', -1]]);
    const [old, recent] = [w.lot('old', null, 1), w.lot('recent', null, 9)];
    const fifo = await w.product({ tracking: 'lot', lots: [recent, old] }, 5, { [hex(old['_id'])]: 2, [hex(recent['_id'])]: 3 });
    await w.reconcile(w.origin(), w.target([w.line(fifo, 4)]));
    assert.deepEqual(await w.level(fifo), { value: 1, lots: { [hex(old['_id'])]: 0, [hex(recent['_id'])]: 1 } });
    // Not covered by the lots: the unassigned part takes it, and may go negative (an anomaly says so).
    const short = await w.product({ tracking: 'lot', lots: [old] }, 2, { [hex(old['_id'])]: 2 });
    const uncovered = await w.reconcile(w.origin(), w.target([w.line(short, 5)]));
    assert.deepEqual(uncovered.anomalies, [{ code: 'lotShortfall', productId: hex(short) }]);
    assert.deepEqual(await w.level(short), { value: -3, lots: { [hex(old['_id'])]: 0 } });
    // The unassigned stock covers an unload before it goes negative.
    const loose = await w.product({ tracking: 'lot', lots: [old] }, 6, { [hex(old['_id'])]: 2 });
    const covered = await w.reconcile(w.origin(), w.target([w.line(loose, 5)]));
    assert.deepEqual(covered.anomalies, []);
    assert.deepEqual(await w.level(loose), { value: 1, lots: { [hex(old['_id'])]: 0 } });
  });

  it('keeps an automatic allocation sticky across repeated reconciliations, and gives back to the lots the origin took, the latest first', async () => {
    const w = await world();
    const [a, b, c] = [w.lot('A', '2026-12-01'), w.lot('B', '2027-01-01'), w.lot('C', '2026-06-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b] }, 10, { [hex(a['_id'])]: 3, [hex(b['_id'])]: 5 });
    const from = w.origin();
    await w.reconcile(from, w.target([w.line(item, 2)]));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 1, [hex(b['_id'])]: 5 });
    // A lot with an earlier expiry arrives meanwhile: what the origin took stays where it is, only the new difference is placed by the order.
    await w.db.collection('products').updateOne({ _id: item }, { $push: { lots: c }, $inc: { [`quantity.__${w.placeId.toHexString()}.__${w.cash.toHexString()}.value`]: 4 }, $set: { [`quantity.__${w.placeId.toHexString()}.__${w.cash.toHexString()}.lots.__${hex(c['_id'])}`]: 4 } } as Document);
    const again = await w.reconcile(from, w.target([w.line(item, 2)]));
    assert.deepEqual(again, { movementIds: [], anomalies: [] });
    await w.reconcile(from, w.target([w.line(item, 4)]));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 1, [hex(b['_id'])]: 5, [hex(c['_id'])]: 2 });
    // Back down: the latest allocation (lot C) is given back first.
    await w.reconcile(from, w.target([w.line(item, 1)]));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 2, [hex(b['_id'])]: 5, [hex(c['_id'])]: 4 });
    // The origin that is removed gives everything back, lot by lot.
    await w.reconcile(from, null);
    assert.deepEqual(await w.level(item), { value: 14, lots: { [hex(a['_id'])]: 3, [hex(b['_id'])]: 5, [hex(c['_id'])]: 4 } });
  });

  it('puts a load without a lot in the unassigned part with an anomaly, and gives back first what the origin owed to lots and to the unassigned part', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 4, { [hex(a['_id'])]: 4 });
    const loaded = await w.reconcile(w.origin(), w.target([], [w.line(item, 3)]));
    assert.deepEqual(loaded.anomalies, [{ code: 'lotNotSpecified', productId: hex(item) }]);
    assert.deepEqual(await w.level(item), { value: 7, lots: { [hex(a['_id'])]: 4 } });
    const from = w.origin();
    await w.reconcile(from, w.target([w.line(item, 6)]));
    assert.deepEqual(await w.level(item), { value: 1, lots: { [hex(a['_id'])]: 0 } });
    // Less to unload: the 4 taken from the lot are given back, then the 2 that were owed by the unassigned part.
    const back = await w.reconcile(from, w.target([w.line(item, 1)]));
    assert.deepEqual(back.anomalies, []);
    assert.deepEqual(await w.level(item), { value: 6, lots: { [hex(a['_id'])]: 4 } });
    const none = await w.reconcile(from, w.target([]));
    assert.deepEqual(none.anomalies, []);
    assert.deepEqual(await w.level(item), { value: 7, lots: { [hex(a['_id'])]: 4 } });
  });

  it('moves a transfer lot by lot (the load mirrors the unload, with the numbers) and reverses every part exactly', async () => {
    const w = await world();
    const [a, b] = [w.lot('A', '2026-12-01'), w.lot('B', '2027-01-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b] }, 6, { [hex(a['_id'])]: 2, [hex(b['_id'])]: 4 });
    const from = w.origin('manual');
    const transfer = w.target([w.line(item, 5)], [w.line(item, 5)], { mirrorLots: true, loadTo: { placeId: w.otherPlace, storageId: w.back }, types: { L: 'LT', D: 'DT' } });
    const outcome = await w.reconcile(from, transfer);
    assert.deepEqual(outcome.anomalies, []);
    assert.equal(outcome.movementIds.length, 2);
    assert.deepEqual(await w.level(item), { value: 1, lots: { [hex(a['_id'])]: 0, [hex(b['_id'])]: 1 } });
    assert.deepEqual(await w.level(item, w.back, w.otherPlace), { value: 5, lots: { [hex(a['_id'])]: 2, [hex(b['_id'])]: 3 } });
    const reversal = await w.reconcile(from, null, [], { ...REVERSAL, types: { L: 'LT', D: 'DT' } });
    assert.deepEqual(reversal.anomalies, []);
    assert.deepEqual(await w.level(item), { value: 6, lots: { [hex(a['_id'])]: 2, [hex(b['_id'])]: 4 } });
    assert.deepEqual(await w.level(item, w.back, w.otherPlace), { value: 0, lots: { [hex(a['_id'])]: 0, [hex(b['_id'])]: 0 } });
    // A transfer that names the lots.
    const named = await w.reconcile(w.origin('manual'), w.target([w.line(item, 3, { lots: [{ lotId: hex(b['_id']), quantity: 3 }] })], [w.line(item, 3)], { mirrorLots: true, loadTo: { placeId: w.otherPlace, storageId: w.back } }));
    assert.deepEqual(named.anomalies, []);
    assert.deepEqual((await w.level(item, w.back, w.otherPlace)).lots[hex(b['_id'])], 3);
  });

  it('counts a serial product by its numbers: a load adds them, an unload takes them out, and a transfer changes their storage', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'serial' });
    const from = w.origin('manual');
    const load = await w.reconcile(from, w.manual([], [w.line(item, 3, { serials: ['S1', 'S2', 'S3'] })]));
    assert.deepEqual(load.anomalies, []);
    assert.deepEqual(await w.serials(item), ['S1@p1:cash', 'S2@p1:cash', 'S3@p1:cash']);
    assert.deepEqual(await w.level(item), { value: 3, lots: {} });
    const [movement] = await w.movements();
    assert.deepEqual((movement!['records'] as Document[]).map((record) => [record['value'], record['serials']]), [[3, ['S1', 'S2', 'S3']]]);
    await w.reconcile(w.origin('manual'), w.manual([w.line(item, 1, { serials: ['S2'] })]));
    assert.deepEqual(await w.serials(item), ['S1@p1:cash', 'S3@p1:cash']);
    const move = w.origin('manual');
    await w.reconcile(move, w.target([w.line(item, 1, { serials: ['S1'] })], [w.line(item, 1)], { mirrorLots: true, loadTo: { placeId: w.otherPlace, storageId: w.back } }));
    assert.deepEqual(await w.serials(item), ['S1@p2:back', 'S3@p1:cash']);
    const undo = await w.reconcile(move, null, [], REVERSAL);
    assert.deepEqual(undo.anomalies, []);
    assert.deepEqual(await w.serials(item), ['S1@p1:cash', 'S3@p1:cash']);
    // Reversing the load takes its numbers away.
    const gone = await w.reconcile(from, null, [], REVERSAL);
    assert.equal(gone.movementIds.length, 1);
    assert.deepEqual(await w.serials(item), ['S3@p1:cash'].filter(() => false));
  });

  it('reconciles the numbers of an origin again: the difference only, the ones that left are taken out', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'serial' });
    const origin = w.origin('document');
    await w.reconcile(origin, w.target([], [w.line(item, 2, { serials: ['S1', 'S2'] })]));
    assert.deepEqual(await w.serials(item), ['S1@p1:cash', 'S2@p1:cash']);
    const again = await w.reconcile(origin, w.target([], [w.line(item, 1, { serials: ['S1'] })]));
    assert.deepEqual(again.anomalies, []);
    assert.deepEqual(await w.serials(item), ['S1@p1:cash']);
  });

  it('refuses the numbers of a manual line that cannot be: a number already in stock, one that is not, the wrong count, too many', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'serial', serials: [{ number: 'S1', placeId: w.placeId, storageId: w.cash, insertDate: DATE }] }, 1);
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1, { serials: ['S1'] })])), refusal('serialInStock'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([w.line(item, 1, { serials: ['S9'] })])), refusal('serialNotInStock'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([w.line(item, 1, { serials: ['S1'] })], [], { })).then(() => w.reconcile(w.origin('manual'), w.manual([w.line(item, 1, { serials: ['S1'] })]))), refusal('serialNotInStock'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, { serials: ['S5'] })])), refusal('serialQuantity'));
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 1.5, { serials: ['S5', 'S6'] })])), refusal('serialQuantity'));
    const crowded = await w.product({ tracking: 'serial', serials: Array.from({ length: 300 }, (_, index) => ({ number: `N${String(index)}`, placeId: w.placeId, storageId: w.cash, insertDate: DATE })) }, 300);
    await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(crowded, 1, { serials: ['more'] })])), refusal('serialLimitReached'));
  });

  it('reports instead of refusing what a sale or a document does with numbers, and moves the totals only', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'serial', serials: [{ number: 'S1', placeId: w.placeId, storageId: w.cash, insertDate: DATE }] }, 2);
    const without = await w.reconcile(w.origin(), w.target([w.line(item, 1)]));
    assert.deepEqual(without.anomalies, [{ code: 'serialsNotSpecified', productId: hex(item) }]);
    assert.deepEqual(await w.level(item), { value: 1, lots: {} });
    assert.deepEqual(await w.serials(item), ['S1@p1:cash']);
    const duplicate = await w.reconcile(w.origin('document'), w.target([], [w.line(item, 1, { serials: ['S1'] })]));
    assert.deepEqual(duplicate.anomalies, [{ code: 'serialDuplicate', productId: hex(item) }]);
    const missing = await w.reconcile(w.origin('document'), w.target([w.line(item, 1, { serials: ['S7'] })]));
    assert.deepEqual(missing.anomalies, [{ code: 'serialNotInStock', productId: hex(item) }]);
    const crowded = await w.product({ tracking: 'serial', serials: Array.from({ length: 300 }, (_, index) => ({ number: `N${String(index)}`, placeId: w.placeId, storageId: w.cash, insertDate: DATE })) }, 300);
    const over = await w.reconcile(w.origin('document'), w.target([], [w.line(crowded, 1, { serials: ['more'] })]));
    assert.deepEqual(over.anomalies, [{ code: 'serialLimitReached', productId: hex(crowded) }]);
    assert.equal((await w.serials(crowded)).length, 300);
  });

  it('sends the part of a lot that was deleted meanwhile to the unassigned part, with an anomaly, when the origin is reversed', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 5, { [hex(a['_id'])]: 5 });
    const from = w.origin();
    await w.reconcile(from, w.target([w.line(item, 3)]));
    await w.db.collection('products').updateOne({ _id: item }, { $set: { lots: [] } });
    const undo = await w.reconcile(from, null);
    assert.deepEqual(undo.anomalies, [{ code: 'lotMissing', productId: hex(item) }]);
    assert.deepEqual(await w.level(item), { value: 5, lots: { [hex(a['_id'])]: 2 } });
  });

  it('does not allocate one lot twice when two unloads run at the same time', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 4, { [hex(a['_id'])]: 4 });
    const outcomes = await Promise.all([w.reconcile(w.origin(), w.target([w.line(item, 3)])), w.reconcile(w.origin(), w.target([w.line(item, 3)]))]);
    assert.equal(outcomes.flatMap((outcome) => outcome.anomalies).length, 1);
    assert.deepEqual(await w.level(item), { value: -2, lots: { [hex(a['_id'])]: 0 } });
  });

  it('fails with a plain error, without a retry, when a lot it moves is not there, a serial number is already there or a lot cannot be created', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 4, { [hex(a['_id'])]: 4 });
    const repository = createStockRepository(ctx.databases);
    await w.db.collection('products').updateOne({ _id: item }, { $set: { lots: [] } });
    // The read and the write of a reconciliation share one snapshot: a mismatch is an inconsistent state, a plain error (500), never a transient one that would be repeated.
    const transient = (error: unknown): boolean => error instanceof Error && !(error instanceof MongoServerError) && /changed under the allocation/.test(error.message);
    await assert.rejects(repository.addToStock(w.principal, w.access, [{ productId: item, placeId: w.placeId, storageId: w.cash, delta: -1, lotId: a['_id'] as ObjectId }]), transient);
    // A product that is not there is reported, whatever the lots of the others.
    const missing = await repository.addToStock(w.principal, w.access, [{ productId: new ObjectId(), placeId: w.placeId, storageId: w.cash, delta: 1 }]);
    assert.equal(missing.size, 1);
    const serial = await w.product({ tracking: 'serial', serials: [{ number: 'S1', placeId: w.placeId, storageId: w.cash, insertDate: DATE }] }, 1);
    await assert.rejects(repository.writeSerials(w.principal, w.access, [{ productId: serial, placeId: w.placeId, storageId: w.back, remove: [], add: ['S1'] }], new Date(NOW)), transient);
    await assert.rejects(repository.createLots(w.principal, w.access, [{ productId: item, lot: { _id: new ObjectId(), code: 'X', expiry: null, supplierId: null, insertDate: new Date(NOW), updateDate: new Date(NOW) } }, { productId: item, lot: { _id: new ObjectId(), code: 'X', expiry: null, supplierId: null, insertDate: new Date(NOW), updateDate: new Date(NOW) } }], new Date(NOW)), transient);
    await repository.createLots(w.principal, w.access, [], new Date(NOW));
    await repository.writeSerials(w.principal, w.access, [], new Date(NOW));
    await inGroupTransaction(w.principal, w.access, ctx.databases, async (session) => {
      assert.equal((await createStockRepository(sessionDatabases(ctx.databases, session, w.access.groupId)).readTracked(w.principal, w.access, [item], [{ placeId: w.placeId, storageId: w.cash }])).size, 1);
    });
  });

  it('reads the stock by lot of a storage for the correction of a count', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 5, { [hex(a['_id'])]: 2 });
    const views = await w.service.trackedStocks(w.principal, w.access, [item, new ObjectId()], { placeId: w.placeId, storageId: w.cash });
    assert.equal(views.size, 1);
    const view = views.get(hex(item))!;
    assert.deepEqual([view.tracking, view.levels.get(`${hex(w.placeId)}|${hex(w.cash)}`)!.value, [...view.levels.get(`${hex(w.placeId)}|${hex(w.cash)}`)!.lots]], ['lot', 5, [[hex(a['_id']), 2]]]);
  });

  it('refuses a line whose lots or numbers cannot be, before reading anything', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'lot' });
    const bad: Partial<StockLine>[] = [
      { lots: [{ lotId: hex(new ObjectId()), quantity: 1 }] },
      { lots: [{ lotId: 'zz', quantity: 2 }] },
      { lots: [{ lotId: '-', quantity: 0 }, { lotId: '-', quantity: 2 }] },
      { lots: [{ lotId: '-', quantity: 2 }], newLot: { code: 'N', expiry: null } },
      { serials: [] },
      { serials: ['S1', 'S1'] },
      { serials: [' S1'] },
      { serials: Array.from({ length: 301 }, (_, index) => `S${String(index)}`) },
    ];
    for (const extra of bad) {
      await assert.rejects(w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, extra)])), RangeError, JSON.stringify(extra).slice(0, 60));
    }
  });

  it('puts what the lots of a line do not cover in the unassigned part, and merges the parts that fall there', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] });
    await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, { lots: [{ lotId: hex(a['_id']), quantity: 2 }] }), w.line(item, 3)]));
    assert.deepEqual(await w.level(item), { value: 5, lots: { [hex(a['_id'])]: 2 } });
    // A part for a lot that is gone and the unassigned part of the same origin are one record.
    const from = w.origin();
    const short = await w.product({ tracking: 'lot', lots: [a] }, 2, { [hex(a['_id'])]: 2 });
    await w.reconcile(from, w.target([w.line(short, 5)]));
    await w.db.collection('products').updateOne({ _id: short }, { $set: { lots: [] } });
    const undo = await w.reconcile(from, null);
    assert.deepEqual(undo.anomalies, [{ code: 'lotMissing', productId: hex(short) }]);
    assert.deepEqual(await w.level(short), { value: 2, lots: { [hex(a['_id'])]: 0 } });
    assert.equal(((await w.movements({ 'origin.id': from.id }))[1]!['records'] as Document[]).length, 1);
  });

  it('takes back what an origin loaded into lots when it comes to want less loaded', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] });
    const from = w.origin('manual');
    await w.reconcile(from, w.manual([], [w.line(item, 4, { lots: [{ lotId: hex(a['_id']), quantity: 3 }, { lotId: '-', quantity: 1 }] })]));
    const less = await w.reconcile(from, w.manual([], [w.line(item, 1)]));
    assert.deepEqual(less.anomalies, []);
    assert.deepEqual(await w.level(item), { value: 1, lots: { [hex(a['_id'])]: 0 } });
  });

  it('leaves the totals of a product the lookup of the tracking does not find, and lets the others go on', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'lot', lots: [] });
    const serial = await w.product({ tracking: 'serial' }, 1, {});
    const blind = createStockService({
      databases: ctx.databases,
      indexes: createStockIndexGuard(ctx.databases, memoryLogger().logger),
      now: () => NOW,
      repositoryOver: (databases) => {
        const real = createStockRepository(databases);
        return { ...real, readTracked: () => Promise.resolve(new Map()) };
      },
    });
    const from = w.origin();
    const outcome = await blind.reconcileOrigin(w.principal, w.access, from, w.target([w.line(item, 2)]), { userId: w.principal.userId });
    assert.equal(outcome.movementIds.length, 1);
    assert.equal((await w.level(item)).value, -2);
    await w.service.reconcileOrigin(w.principal, w.access, w.origin('manual'), w.manual([], [w.line(serial, 1, { serials: ['S1'] })]), { userId: w.principal.userId });
    const reversal = w.origin('manual');
    await w.service.reconcileOrigin(w.principal, w.access, reversal, w.manual([], [w.line(serial, 1, { serials: ['S2'] })]), { userId: w.principal.userId });
    const none = await blind.reconcileOrigin(w.principal, w.access, reversal, null, { userId: w.principal.userId }, [], REVERSAL);
    assert.equal(none.movementIds.length, 1);
    assert.equal((await w.level(serial)).value, 2);
  });

  it('writes no lot and no serial number for a movement that is not written because its type has no rule', async () => {
    const w = await world();
    await ctx.databases.common().collection('groups').updateOne({ _id: w.groupId }, { $set: { 'warehouseRules.m1.quantity': '-' } });
    const item = await w.product({ tracking: 'lot', lots: [] });
    const serial = await w.product({ tracking: 'serial' });
    const outcome = await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, { newLot: { code: 'N', expiry: null } }), w.line(serial, 1, { serials: ['S1'] })]));
    assert.deepEqual(outcome.movementIds, []);
    assert.deepEqual(outcome.anomalies, [{ code: 'ruleMissing', type: 'L' }]);
    assert.deepEqual([(await w.stored(item))['lots'], await w.serials(serial), (await w.level(item)).value], [[], [], 0]);
  });

  it('puts the serial numbers back with the date of the movement that loaded them, never past the limit, and drops the stock of a lot that is not in the master data into the unassigned part', async () => {
    const w = await world();
    const serial = await w.product({ tracking: 'serial' });
    const crowded = await w.product({ tracking: 'serial', serials: Array.from({ length: 300 }, (_, index) => ({ number: `N${String(index)}`, placeId: w.otherPlace, storageId: w.cash, insertDate: DATE })) }, 0);
    await w.reconcile(w.origin('manual'), w.manual([], [w.line(serial, 1, { serials: ['S1'] })]));
    await w.db.collection('products').updateOne({ _id: crowded }, { $set: { [`quantity.__${hex(w.placeId)}.__${hex(w.cash)}.value`]: 0 } });
    await w.db.collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', placeId: w.placeId, storageId: w.cash, date: new Date('2026-05-05T00:00:00Z'), records: [{ product: { _id: crowded }, value: 1, serials: ['Z1'] }, { product: { _id: crowded }, value: 'junk', serials: 'text' }] });
    await w.db.collection('warehouse').createIndex({ placeId: 1, storageId: 1, date: -1, _id: -1 }, { name: WAREHOUSE_STORAGE_INDEX });
    await w.db.collection('products').updateOne({ _id: serial }, { $set: { serials: [] } });
    await inGroupTransaction(w.principal, w.access, ctx.databases, (session) => createStockRepository(sessionDatabases(ctx.databases, session, w.groupId), { now: () => NOW }).recomputeStorageStock(w.principal, w.access, w.placeId, w.cash, null, 100));
    const back = ((await w.stored(serial))['serials'] as Document[])[0]!;
    assert.deepEqual([back['number'], (back['insertDate'] as Date).toISOString()], ['S1', DATE.toISOString()]);
    assert.equal(((await w.stored(crowded))['serials'] as Document[]).length, 300);
    // The numbers that did not fit are counted, never dropped without a trace.
    const again = await inGroupTransaction(w.principal, w.access, ctx.databases, (session) => createStockRepository(sessionDatabases(ctx.databases, session, w.groupId), { now: () => NOW }).recomputeStorageStock(w.principal, w.access, w.placeId, w.cash, null, 100));
    assert.equal(again.serialsDropped, 1);
    // A movement with no date gives the serial number the date of the clock of the reset.
    const dateless = await w.product({ tracking: 'serial' });
    await w.db.collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', placeId: w.placeId, storageId: w.cash, records: [{ product: { _id: dateless }, value: 1, serials: ['D1'] }] });
    await inGroupTransaction(w.principal, w.access, ctx.databases, (session) => createStockRepository(sessionDatabases(ctx.databases, session, w.groupId), { now: () => NOW }).recomputeStorageStock(w.principal, w.access, w.placeId, w.cash, null, 100));
    assert.equal((((await w.stored(dateless))['serials'] as Document[])[0]!['insertDate'] as Date).getTime(), NOW);
  });

  it('recomputes the stock of a storage from its movements, the lots and the serial numbers with it', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] });
    const serial = await w.product({ tracking: 'serial' });
    const untouched = await w.product({}, 4);
    await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 3, { lots: [{ lotId: hex(a['_id']), quantity: 3 }] })]));
    await w.reconcile(w.origin('manual'), w.manual([], [w.line(serial, 2, { serials: ['S1', 'S2'] })]));
    // The movements of the storage are read through its index, which the group has when it uses the warehouse.
    await w.db.collection('warehouse').createIndex({ placeId: 1, storageId: 1, date: -1, _id: -1 }, { name: WAREHOUSE_STORAGE_INDEX });
    const leaf = `quantity.__${hex(w.placeId)}.__${hex(w.cash)}`;
    const ghost = hex(new ObjectId());
    await w.db.collection('products').updateOne({ _id: item }, { $set: { [`${leaf}.value`]: 77, [`${leaf}.lots.__${hex(a['_id'])}`]: 55, [`${leaf}.lots.__${ghost}`]: 5 } });
    await w.db.collection('products').updateOne({ _id: item }, { $push: { lots: { $each: ['junk', { _id: 'not an id' }] } } } as Document);
    await w.db.collection('products').updateOne({ _id: serial }, { $push: { serials: { $each: [{ number: 'X', placeId: w.placeId, storageId: w.cash, insertDate: DATE }, { number: 'S2', placeId: w.otherPlace, storageId: w.back, insertDate: DATE }] } } } as Document);
    const done = await inGroupTransaction(w.principal, w.access, ctx.databases, (session) => createStockRepository(sessionDatabases(ctx.databases, session, w.groupId)).recomputeStorageStock(w.principal, w.access, w.placeId, w.cash, null, 100));
    assert.equal(done.count, 3);
    assert.deepEqual(await w.level(item), { value: 3, lots: { [hex(a['_id'])]: 3 } });
    assert.deepEqual(await w.level(serial), { value: 2, lots: {} });
    assert.deepEqual(await w.serials(serial), ['S1@p1:cash', 'S2@p2:back']);
    assert.equal((await w.level(untouched)).value, 0);
  });

  it('refuses a reset of a storage whose movements have more lots than it reads, instead of cutting them', async () => {
    const w = await world();
    const crowded = await w.product({ tracking: 'lot', lots: [] });
    await w.db.collection('warehouse').createIndex({ placeId: 1, storageId: 1, date: -1, _id: -1 }, { name: WAREHOUSE_STORAGE_INDEX });
    await w.db.collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', placeId: w.placeId, storageId: w.cash, records: Array.from({ length: 501 }, () => ({ product: { _id: crowded }, value: 1, lot: { id: new ObjectId(), code: 'x', expiry: null } })) });
    await assert.rejects(inGroupTransaction(w.principal, w.access, ctx.databases, (session) => createStockRepository(sessionDatabases(ctx.databases, session, w.groupId)).recomputeStorageStock(w.principal, w.access, w.placeId, w.cash, null, 1)), /more lots than the reset/);
  });

  it('does nothing when it is given no stock to add', async () => {
    const w = await world();
    assert.equal((await createStockRepository(ctx.databases).addToStock(w.principal, w.access, [])).size, 0);
  });
});
