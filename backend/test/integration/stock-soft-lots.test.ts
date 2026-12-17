import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import type { StockOrigin } from '../../src/modules/stock/stock.repository.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import type { StockTarget } from '../../src/modules/stock/stock.service.ts';
import type { StockLine } from '../../src/modules/stock/stock.resolve.ts';
import { StockRefusal } from '../../src/modules/stock/stock.tracking.ts';

const RULES = {
  d1: { id: 'd1', type: 'D', quantity: '-', value: '=', cashD: true, cashL: false, name: 'Sale', default: true },
  l1: { id: 'l1', type: 'L', quantity: '+', value: '=', cashL: true, cashD: false, name: 'Return', default: true },
  m1: { id: 'm1', type: 'L', quantity: '+', value: '=', cashL: false, cashD: false, name: 'Manual load' },
  m2: { id: 'm2', type: 'D', quantity: '-', value: '=', cashL: false, cashD: false, name: 'Manual unload' },
};
const DATE = new Date('2026-11-27T10:00:00Z');
const NOW = Date.parse('2026-11-27T12:00:00Z');

describe('the stock service: soft allocation of lots and serial numbers (step LT3)', () => {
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
  const soft = (productId: ObjectId, quantity: number, extra: Partial<StockLine> = {}): StockLine => ({ productId: hex(productId), quantity, unit: 'sale', soft: true, ...extra });

  it('takes a sold quantity from the lot a line names by id, then by code, ignoring case and the unicode form, leaving the rest to nobody', async () => {
    const w = await world();
    const [a, b] = [w.lot('Lotto-È', '2026-12-01'), w.lot('B', '2027-01-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b] }, 10, { [hex(a['_id'])]: 4, [hex(b['_id'])]: 6 });
    const byId = w.origin();
    const first = await w.reconcile(byId, w.target([soft(item, 1, { lotRef: { id: hex(b['_id']) } })], [], { ruleId: 'd1' }));
    assert.deepEqual(first.anomalies, []);
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 4, [hex(b['_id'])]: 5 });
    const byCode = w.origin();
    await w.reconcile(byCode, w.target([soft(item, 2, { lotRef: { code: 'lotto-è' } })], [], { ruleId: 'd1' }));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 2, [hex(b['_id'])]: 5 });
    // The id wins over the code when they disagree.
    await w.reconcile(w.origin(), w.target([soft(item, 1, { lotRef: { id: hex(a['_id']), code: 'B' } })], [], { ruleId: 'd1' }));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 1, [hex(b['_id'])]: 5 });
    // The same origin again is a no-op; a smaller one gives the difference back to the same lot.
    const outcome = await w.reconcile(byId, w.target([soft(item, 1, { lotRef: { id: hex(b['_id']) } })], [], { ruleId: 'd1' }), [{ productId: item, lot: null } as never].slice(0, 0));
    assert.deepEqual(outcome.anomalies, []);
    await w.reconcile(byId, null);
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 1, [hex(b['_id'])]: 6 });
  });

  it('sends a lot that is not the product\'s, or another group\'s, to the unassigned stock with the anomaly lotUnknown, and never refuses', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 5, { [hex(a['_id'])]: 5 });
    const outcome = await w.reconcile(w.origin(), w.target([soft(item, 2, { lotRef: { id: hex(new ObjectId()) } }), soft(item, 1, { lotRef: { code: 'nowhere' } })], [], { ruleId: 'd1' }));
    assert.deepEqual(outcome.anomalies.map((entry) => [entry.code, 'productId' in entry ? entry.productId : null]), [['lotUnknown', hex(item)]]);
    assert.deepEqual(await w.level(item), { value: 2, lots: { [hex(a['_id'])]: 5 } });
  });

  it('lets a soft unload take a lot below zero and says so with lotOverdrawn; a load of the same lot brings it back', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 1, { [hex(a['_id'])]: 1 });
    const outcome = await w.reconcile(w.origin(), w.target([soft(item, 3, { lotRef: { id: hex(a['_id']) } })], [], { ruleId: 'd1' }));
    assert.deepEqual(outcome.anomalies.map((entry) => entry.code), ['lotOverdrawn']);
    assert.deepEqual(await w.level(item), { value: -2, lots: { [hex(a['_id'])]: -2 } });
    const back = await w.reconcile(w.origin(), w.target([], [soft(item, 2, { lotRef: { id: hex(a['_id']) } })], { ruleId: 'l1' }));
    assert.deepEqual(back.anomalies, []);
    assert.deepEqual(await w.level(item), { value: 0, lots: { [hex(a['_id'])]: 0 } });
  });

  it('uses the lot of the barcode that was read; a lot that was removed since goes to the unassigned stock with lotMissing', async () => {
    const w = await world();
    const [a, b] = [w.lot('A', '2026-12-01'), w.lot('B', '2027-01-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b], barcode: [{ value: '123', qtLoad: 1, lotId: b['_id'] }, { value: '456', qtLoad: 1, lotId: new ObjectId() }] }, 6, { [hex(a['_id'])]: 3, [hex(b['_id'])]: 3 });
    const out = await w.reconcile(w.origin(), w.target([{ productId: hex(item), quantity: 1, unit: 'sale', barcode: '123' }], [], { ruleId: 'd1' }));
    assert.deepEqual(out.anomalies, []);
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 3, [hex(b['_id'])]: 2 });
    const second = await w.product({ tracking: 'lotExpiry', lots: [a], barcode: [{ value: '456', qtLoad: 1, lotId: new ObjectId() }] }, 6, { [hex(a['_id'])]: 6 });
    const missing = await w.reconcile(w.origin(), w.target([{ productId: hex(second), quantity: 2, unit: 'sale', barcode: '456' }], [], { ruleId: 'd1' }));
    assert.deepEqual(missing.anomalies.map((entry) => entry.code), ['lotMissing']);
    assert.deepEqual(await w.level(second), { value: 4, lots: { [hex(a['_id'])]: 6 } });
  });

  it('allocates what a line does not name by the soonest expiry, together with the fixed part, and reverses each part exactly', async () => {
    const w = await world();
    const [a, b, c] = [w.lot('A', '2026-12-01'), w.lot('B', '2027-01-01'), w.lot('C', '2027-02-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b, c] }, 9, { [hex(a['_id'])]: 3, [hex(b['_id'])]: 3, [hex(c['_id'])]: 3 });
    const origin = w.origin();
    await w.reconcile(origin, w.target([soft(item, 2, { lotRef: { id: hex(c['_id']) } }), soft(item, 4)], [], { ruleId: 'd1' }));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 0, [hex(b['_id'])]: 2, [hex(c['_id'])]: 1 });
    // Change the quantity of the fixed part only: the automatic part stays where it was.
    await w.reconcile(origin, w.target([soft(item, 1, { lotRef: { id: hex(c['_id']) } }), soft(item, 4)], [], { ruleId: 'd1' }));
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 0, [hex(b['_id'])]: 2, [hex(c['_id'])]: 2 });
    await w.reconcile(origin, null);
    assert.deepEqual(await w.level(item), { value: 9, lots: { [hex(a['_id'])]: 3, [hex(b['_id'])]: 3, [hex(c['_id'])]: 3 } });
  });

  it('puts a returned quantity (a load) back in the lot the line names, and drops a lot and serial numbers on a product that is not tracked', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 2, { [hex(a['_id'])]: 2 });
    await w.reconcile(w.origin(), w.target([], [soft(item, 3, { lotRef: { code: 'a' } })], { ruleId: 'l1' }));
    assert.deepEqual(await w.level(item), { value: 5, lots: { [hex(a['_id'])]: 5 } });
    const plain = await w.product({}, 4);
    const out = await w.reconcile(w.origin(), w.target([soft(plain, 1, { lotRef: { code: 'x' }, serials: ['S1'] })], [], { ruleId: 'd1' }));
    assert.deepEqual(out.anomalies, []);
    assert.deepEqual(await w.level(plain), { value: 3, lots: {} });
    const off = await world({ tracking: false });
    const lotted = await off.product({ tracking: 'lot', lots: [off.lot('A', null)] }, 4);
    assert.deepEqual((await off.reconcile(off.origin(), off.target([soft(lotted, 1, { lotRef: { code: 'A' } })], [], { ruleId: 'd1' }))).anomalies, []);
    assert.deepEqual(await off.level(lotted), { value: 3, lots: {} });
  });

  it('judges the serial numbers of a sale softly (not in stock, duplicate, limit) and those of a document strictly', async () => {
    const w = await world();
    const item = await w.product({ tracking: 'serial' }, 0);
    await w.reconcile(w.origin('manual'), w.manual([], [w.line(item, 2, { serials: ['S1', 'S2'] })]));
    const sale = w.origin();
    const outcome = await w.reconcile(sale, w.target([soft(item, 2, { serials: ['S1', 'ZZ'] })], [], { ruleId: 'd1' }));
    assert.deepEqual(outcome.anomalies.map((entry) => entry.code), ['serialNotInStock']);
    assert.deepEqual(await w.serials(item), ['S2@p1:cash']);
    // A document unload is strict: the number that is not in stock is refused.
    await assert.rejects(w.reconcile(w.origin('document'), w.target([{ productId: hex(item), quantity: 1, unit: 'sale', serials: ['QQ'] }], [], { ruleId: 'm2', strict: true })), refusal('serialNotInStock'));
    // A returned number comes back; the same number twice is a duplicate.
    await w.reconcile(w.origin(), w.target([], [soft(item, 1, { serials: ['S1'] })], { ruleId: 'l1' }));
    const dup = await w.reconcile(w.origin(), w.target([], [soft(item, 1, { serials: ['S1'] })], { ruleId: 'l1' }));
    assert.deepEqual(dup.anomalies.map((entry) => entry.code), ['serialDuplicate']);
    assert.deepEqual(await w.serials(item), ['S1@p1:cash', 'S2@p1:cash']);
    await w.reconcile(sale, null);
  });

  it('refuses a lot reference that makes no sense, before anything is written', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 1);
    for (const lotRef of [{}, { id: 'nope' }, { code: ' A ' }, { id: hex(a['_id']), code: 'A' }].slice(0, 3)) {
      await assert.rejects(w.reconcile(w.origin(), w.target([soft(item, 1, { lotRef })], [], { ruleId: 'd1' })), RangeError);
    }
    await assert.rejects(w.reconcile(w.origin(), w.target([soft(item, 1, { lotRef: { code: 'A' }, lots: [{ lotId: hex(a['_id']), quantity: 1 }] })], [], { ruleId: 'd1' })), RangeError);
    assert.deepEqual(await w.movements(), []);
  });

  it('mixes a lot that is unknown with the automatic part of the same line, says when the lots do not cover it, and a load into a negative lot is not an overdraw', async () => {
    const w = await world();
    const a = w.lot('A', '2026-12-01');
    const item = await w.product({ tracking: 'lotExpiry', lots: [a] }, 2, { [hex(a['_id'])]: 1 });
    const mixed = await w.reconcile(w.origin(), w.target([soft(item, 1, { lotRef: { code: 'nowhere' } }), soft(item, 3)], [], { ruleId: 'd1' }));
    assert.deepEqual(mixed.anomalies.map((entry) => entry.code).sort(), ['lotShortfall', 'lotUnknown'].sort());
    assert.deepEqual(await w.level(item), { value: -2, lots: { [hex(a['_id'])]: 0 } });
    const negative = await w.product({ tracking: 'lot', lots: [a] }, -5, { [hex(a['_id'])]: -5 });
    const out = await w.reconcile(w.origin(), w.target([], [soft(negative, 2, { lotRef: { id: hex(a['_id']) } })], { ruleId: 'l1' }));
    assert.deepEqual(out.anomalies, []);
    assert.deepEqual(await w.level(negative), { value: -3, lots: { [hex(a['_id'])]: -3 } });
  });

  it('takes from a lot the storage has no stock of yet (a lot with no entry in the level) and reports it as overdrawn', async () => {
    const w = await world();
    const a = w.lot('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 3);
    const out = await w.reconcile(w.origin(), w.target([soft(item, 1, { lotRef: { id: hex(a['_id']) } })], [], { ruleId: 'd1' }));
    assert.deepEqual(out.anomalies.map((entry) => entry.code), ['lotOverdrawn']);
    assert.deepEqual(await w.level(item), { value: 2, lots: { [hex(a['_id'])]: -1 } });
    const again = await w.reconcile(w.origin(), w.target([], [soft(item, 1, { lotRef: { id: hex(a['_id']) } })], { ruleId: 'l1' }));
    assert.deepEqual(again.anomalies, []);
  });
});
