import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { stockLinesOf } from '../../src/modules/warehouse/warehouse.lines.ts';
import { movementDetail } from '../../src/modules/warehouse/warehouse.mapper.ts';
import { adjustmentBody, manualMovementBody, productionBody, serialNumber, transferBody } from '../../src/modules/warehouse/warehouse.schemas.ts';
import { refusalError, refusing, trackedProblems } from '../../src/modules/warehouse/warehouse.tracking.ts';
import { placesOf, serialViews, stockByLot } from '../../src/modules/product-lots/product-lots.stock.ts';
import { resolveStockLines } from '../../src/modules/stock/stock.resolve.ts';
import type { StockProduct } from '../../src/modules/stock/stock.resolve.ts';
import { LOT_LEAF_PATH, MAX_AUTOMATIC_LOTS, UNASSIGNED, StockRefusal, allocateAutomatic, consumptionOrder, lotLeafPath, lotLeavesOf, normalizeSerial, serialsOf } from '../../src/modules/stock/stock.tracking.ts';
import type { LotState } from '../../src/modules/stock/stock.tracking.ts';
import { netSerials, trackedProductOf } from '../../src/modules/stock/stock.repository.ts';
import type { StoredLot } from '../../src/modules/products/products.tracking.ts';

/** The pure parts of the tracking of lots and serial numbers (D-42, step LT2). */
const lotAt = (code: string, expiry: string | null, insert: string | null): StoredLot => ({ id: new ObjectId(), code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: insert === null ? null : new Date(insert), updateDate: null });
const hex = (id: ObjectId): string => id.toHexString();
const oid = hex(new ObjectId());

describe('the serial numbers', () => {
  it('are read tolerantly from the stored list', () => {
    const place = new ObjectId();
    const storage = new ObjectId();
    const date = new Date();
    assert.deepEqual(serialsOf([{ number: 'S1', placeId: place, storageId: storage, insertDate: date }, { number: 'S2', placeId: place, storageId: storage }, { number: 3, placeId: place, storageId: storage }, 'junk', { number: 'S4', placeId: 'x', storageId: storage }]), [
      { number: 'S1', placeId: place, storageId: storage, insertDate: date },
      { number: 'S2', placeId: place, storageId: storage, insertDate: null },
    ]);
    assert.deepEqual(serialsOf(undefined), []);
  });

  it('are normalized: Unicode form C, trimmed, 1 to 64 characters, no control or invisible character, case kept', () => {
    assert.equal(normalizeSerial('  é-1 '), 'é-1');
    assert.equal(normalizeSerial('abc'), 'abc');
    assert.equal(normalizeSerial('ABC'), 'ABC');
    assert.equal(normalizeSerial('   '), null);
    assert.equal(normalizeSerial('a'.repeat(65)), null);
    assert.equal(normalizeSerial('a'.repeat(64)), 'a'.repeat(64));
    assert.equal(normalizeSerial('a\u0000b'), null);
    assert.equal(normalizeSerial('a​b'), null);
  });

  it('refuse with a code and the product', () => {
    const refusal = new StockRefusal('lotUnknown', oid);
    assert.deepEqual([refusal.code, refusal.productId, refusal.name, refusal.message], ['lotUnknown', oid, 'StockRefusal', 'The stock refused a tracked product: lotUnknown']);
  });
});

describe('the order the lots are consumed in', () => {
  it('is by expiry then entry then id for the products with expiry dates, and by entry then id without', () => {
    const [a, b, c, d] = [lotAt('a', '2027-01-01', '2026-01-02'), lotAt('b', '2026-06-01', '2026-01-09'), lotAt('c', null, '2026-01-01'), lotAt('d', '2026-06-01', '2026-01-03')];
    assert.deepEqual(consumptionOrder([a, b, c, d], 'lotExpiry').map((lot) => lot.code), ['d', 'b', 'a', 'c']);
    assert.deepEqual(consumptionOrder([a, b, c, d], 'lot').map((lot) => lot.code), ['c', 'a', 'd', 'b']);
    const [x, y] = [lotAt('x', null, null), lotAt('y', null, null)];
    const first = [x, y].sort((l, r) => (hex(l.id) < hex(r.id) ? -1 : 1));
    assert.deepEqual(consumptionOrder([y, x], 'lot').map((lot) => lot.code), first.map((lot) => lot.code));
    assert.deepEqual(consumptionOrder([first[1]!, first[0]!], 'lotExpiry').map((lot) => lot.code), first.map((lot) => lot.code));
  });
});

describe('the automatic allocation', () => {
  const [a, b] = [lotAt('a', '2026-06-01', '2026-01-01'), lotAt('b', '2026-07-01', '2026-01-02')];
  const [ha, hb] = [hex(a.id), hex(b.id)];
  const level = (value: number, lots: Record<string, number>) => ({ value, lots: new Map(Object.entries(lots)) });
  const state = (value: number, order = 1): LotState => ({ value, order });
  const run = (wanted: number, current: Record<string, LotState>, lots = level(10, { [ha]: 4, [hb]: 4 })) => allocateAutomatic({ tracking: 'lotExpiry', wanted, current: new Map(Object.entries(current)), lots: [a, b], level: lots });

  it('takes an unload by the order, the rest from the unassigned stock, and reports a shortfall only when that stock is not enough', () => {
    assert.deepEqual([...run(-6, {}).desired], [[ha, -4], [hb, -2]]);
    const loose = run(-9, {});
    assert.deepEqual([...loose.desired], [[ha, -4], [hb, -4], [UNASSIGNED, -1]]);
    assert.deepEqual([...loose.anomalies], []);
    const short = run(-11, {});
    assert.deepEqual([...short.anomalies], ['lotShortfall']);
    assert.deepEqual([...short.desired], [[ha, -4], [hb, -4], [UNASSIGNED, -3]]);
    // A lot the storage holds nothing of is skipped, whether or not the origin holds some of it.
    assert.deepEqual([...run(-3, {}, level(4, { [hb]: 4 })).desired], [[hb, -3]]);
    assert.deepEqual([...run(-3, { [ha]: state(-1) }, level(4, { [hb]: 4 })).desired], [[ha, -1], [hb, -2]]);
    // A lot with no stock is skipped.
    assert.deepEqual([...run(-1, {}, level(4, { [ha]: 0, [hb]: 4 })).desired], [[hb, -1]]);
  });

  it('keeps what the origin holds, takes back what it loaded before taking from the lots, and gives back what it took, the latest first', () => {
    assert.deepEqual([...run(-3, { [ha]: state(-2) }).desired], [[ha, -3]]);
    assert.deepEqual([...run(-3, { [ha]: state(-2) }, level(10, { [ha]: 2, [hb]: 4 })).desired], [[ha, -3]]);
    // More to take than the lot the origin already took from has left: the next lot.
    assert.deepEqual([...run(-6, { [ha]: state(-2) }, level(10, { [ha]: 2, [hb]: 4 })).desired], [[ha, -4], [hb, -2]]);
    // Own loads are taken back first, the loaded lots latest first, then the unassigned part.
    assert.deepEqual([...run(1, { [ha]: state(2, 1), [hb]: state(2, 2), [UNASSIGNED]: state(2, 3) }).desired], [[ha, 0], [hb, 0], [UNASSIGNED, 1]]);
    assert.deepEqual([...run(5, { [ha]: state(2, 1), [UNASSIGNED]: state(2, 3) }).desired], [[ha, 2], [UNASSIGNED, 3]]);
    // Giving back: the latest allocation first, then the unassigned part, the rest is a load with no lot.
    const back = run(0, { [ha]: state(-1, 1), [hb]: state(-2, 2), [UNASSIGNED]: state(-1, 3) });
    assert.deepEqual([...back.desired], [[ha, 0], [hb, 0], [UNASSIGNED, 0]]);
    const none = run(0, {});
    assert.deepEqual([...none.desired], []);
    const load = run(3, { [ha]: state(-1) });
    assert.deepEqual([...load.desired], [[ha, 0], [UNASSIGNED, 3]]);
    assert.deepEqual([...load.anomalies], ['lotNotSpecified']);
  });
});

describe('the lines the stock resolves for tracked products', () => {
  const kept: StockProduct = { _id: new ObjectId(), type: 'product', availability: { pos: true, warehouse: true }, measureConversionRatio: 2, bundleProducts: [], barcode: [], code: 'K', name: 'K', measureLoad: 'cs', weightedAveragePrice: null, tracking: 'lot' };
  const id = hex(kept._id);

  it('keeps the lots, the lot a line creates and the serial numbers of a line, converted like the quantity', () => {
    const resolved = resolveStockLines(
      [
        { productId: id, quantity: 4, unit: 'load', lots: [{ lotId: oid, quantity: 3 }, { lotId: UNASSIGNED, quantity: 1 }] },
        { productId: id, quantity: 2, unit: 'load', newLot: { code: 'N', expiry: null }, serials: ['S1', 'S2'] },
        { productId: id, quantity: 1, unit: 'load', serials: ['S3'] },
      ],
      'load',
      new Map([[id, kept]]),
    );
    assert.deepEqual(resolved.allocations.get(id), {
      lots: [
        { lotId: oid, quantity: 3 },
        { lotId: UNASSIGNED, quantity: 1 },
        { lotId: null, newLot: { code: 'N', expiry: null }, quantity: 2 },
      ],
      serials: ['S1', 'S2', 'S3'],
    });
    const sold = resolveStockLines([{ productId: id, quantity: 4, unit: 'sale', lots: [{ lotId: oid, quantity: 4 }] }], 'unload', new Map([[id, kept]]));
    assert.deepEqual(sold.allocations.get(id), { lots: [{ lotId: oid, quantity: 2 }] });
    assert.deepEqual(resolveStockLines([{ productId: id, quantity: 4, unit: 'load' }], 'load', new Map([[id, kept]])).allocations.size, 0);
  });
});

describe('the stock by lot of a product', () => {
  const [p1, p2, s1, s2, l1, l2] = Array.from({ length: 6 }, () => hex(new ObjectId())) as [string, string, string, string, string, string];
  it('is read from the stored quantity, in the points of sale that are allowed, without the zeros and the junk', () => {
    const quantity = {
      [`__${p1}`]: { [`__${s1}`]: { value: 10, lots: { [`__${l1}`]: 4, [`__${l2}`]: 0, junk: 3, [`__${hex(new ObjectId())}`]: 'x' } }, [`__${s2}`]: { value: 0.1 + 0.2, lots: { [`__${l1}`]: 0.3 } }, notStorage: { value: 1 }, [`__${hex(new ObjectId())}`]: 7 },
      [`__${p2}`]: { [`__${s1}`]: { value: 5, lots: { [`__${l1}`]: 5 } } },
      junk: { [`__${s1}`]: { value: 1 } },
      [`__${hex(new ObjectId())}`]: 'text',
    };
    const all = stockByLot(quantity, new Set([p1, p2]));
    assert.deepEqual(all.lots.get(l1), [{ placeId: p1, storageId: s1, quantity: 4 }, { placeId: p1, storageId: s2, quantity: 0.3 }, { placeId: p2, storageId: s1, quantity: 5 }]);
    assert.equal(all.lots.has(l2), false);
    assert.deepEqual(all.unassigned, [{ placeId: p1, storageId: s1, quantity: 6 }]);
    assert.deepEqual([...stockByLot(quantity, new Set([p2])).lots.keys()], [l1]);
    assert.deepEqual(stockByLot('x', new Set([p1])), { lots: new Map(), unassigned: [] });
    assert.deepEqual(stockByLot({ [`__${p1}`]: { [`__${s1}`]: { value: 'x' } } }, new Set([p1])).unassigned, []);
    assert.deepEqual(stockByLot({ [`__${p1}`]: { [`__${s1}`]: { value: 2, lots: 'x' } } }, new Set([p1])).unassigned, [{ placeId: p1, storageId: s1, quantity: 2 }]);
  });

  it('lists the serial numbers by number in the allowed points of sale, and names the points of sale to ask for', () => {
    const [x, y] = [new ObjectId(), new ObjectId()];
    const date = new Date('2026-01-01T00:00:00Z');
    const serials = [
      { number: 'b', placeId: x, storageId: y, insertDate: date },
      { number: 'a', placeId: x, storageId: y, insertDate: null },
      { number: 'c', placeId: y, storageId: y, insertDate: date },
      { number: 'A', placeId: x, storageId: y, insertDate: date },
    ];
    assert.deepEqual(serialViews(serials, new Set([hex(x)])).map((view) => [view.number, view.since]), [['A', date.toISOString()], ['a', null], ['b', date.toISOString()]]);
    assert.deepEqual(placesOf({ [`__${hex(x)}`]: {}, junk: 1 }, serials).map(hex).sort(), [hex(x), hex(y)].sort());
    assert.deepEqual(placesOf(null, []), []);
  });
});

describe('the checks of the lots and serial numbers of the lines', () => {
  const [lot, serial, plain, bundle] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
  const products = new Map([
    [hex(lot), { id: lot, inStock: true, tracking: 'lot' as const }],
    [hex(serial), { id: serial, inStock: true, tracking: 'serial' as const }],
    [hex(plain), { id: plain, inStock: true }],
    [hex(bundle), { id: bundle, inStock: false, tracking: 'lot' as const }],
  ]);
  const check = (line: Partial<Parameters<typeof trackedProblems>[0][number]> & { productId: ObjectId }, enabled = true) => trackedProblems([{ prefix: 'lines.0.', side: 'load', quantity: 1, ...line }], products, enabled).map((problem) => `${problem.field}:${problem.issue}`);

  it('ask a load of a lot product for a lot, and a serial product for its numbers', () => {
    assert.deepEqual(check({ productId: lot }), ['lines.0.lots:lotRequired']);
    assert.deepEqual(check({ productId: lot, side: 'unload' }), []);
    assert.deepEqual(check({ productId: lot, lots: [1] }), []);
    assert.deepEqual(check({ productId: lot, newLot: {} }), []);
    assert.deepEqual(check({ productId: lot, serials: ['S'] }), ['lines.0.serials:notTracked']);
    assert.deepEqual(check({ productId: serial }), ['lines.0.serials:serialsRequired']);
    assert.deepEqual(check({ productId: serial, serials: ['S'] }), []);
    assert.deepEqual(check({ productId: serial, serials: ['S', 'T'] }), ['lines.0.serials:serialQuantity']);
    assert.deepEqual(check({ productId: serial, quantity: 1.5, serials: ['S'] }), ['lines.0.serials:serialQuantity']);
    assert.deepEqual(check({ productId: serial, serials: ['S'], lots: [1] }), ['lines.0.lots:notTracked']);
    assert.deepEqual(check({ productId: serial, serials: ['S'], newLot: {} }), ['lines.0.newLot:notTracked']);
  });

  it('refuse any of them for a product that is not tracked, not kept in stock, or in a group without the feature, and ignore a product that is not known', () => {
    assert.deepEqual(check({ productId: plain }), []);
    assert.deepEqual(check({ productId: plain, serials: ['S'] }), ['lines.0.serials:notTracked']);
    assert.deepEqual(check({ productId: plain, lots: [1] }), ['lines.0.lots:notTracked']);
    assert.deepEqual(check({ productId: plain, newLot: {} }), ['lines.0.newLot:notTracked']);
    assert.deepEqual(check({ productId: bundle, lots: [1] }), ['lines.0.lots:notTracked']);
    assert.deepEqual(check({ productId: lot, lots: [1] }, false), ['lines.0.lots:notTracked']);
    assert.deepEqual(check({ productId: lot }, false), []);
    assert.deepEqual(check({ productId: new ObjectId(), lots: [1] }), []);
  });

  it('turn the refusals of the stock into the errors of the answer, by the field of the line', async () => {
    const prefixOf = (productId: string): string => (productId === oid ? 'lines.2.' : '');
    const conflicts: Array<[ConstructorParameters<typeof StockRefusal>[0], string]> = [['lotInsufficient', 'lots'], ['lotCodeTaken', 'newLot'], ['serialInStock', 'serials'], ['serialNotInStock', 'serials']];
    for (const [code, field] of conflicts) {
      const error = refusalError(new StockRefusal(code, oid), prefixOf);
      assert.deepEqual([error.code, error.details], ['CONFLICT', [{ field: `lines.2.${field}`, issue: code }]]);
    }
    const invalid: Array<[ConstructorParameters<typeof StockRefusal>[0], string]> = [['notTracked', 'lots'], ['lotUnknown', 'lots'], ['lotLimitReached', 'newLot'], ['expiryRequired', 'newLot'], ['serialQuantity', 'serials'], ['serialLimitReached', 'serials']];
    for (const [code, field] of invalid) {
      const error = refusalError(new StockRefusal(code, hex(new ObjectId())), prefixOf);
      assert.deepEqual([error.code, error.details], ['VALIDATION_ERROR', [{ field, issue: code }]]);
    }
    await assert.rejects(refusing(() => Promise.reject(new StockRefusal('lotUnknown', oid)), prefixOf), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
    await assert.rejects(refusing(() => Promise.reject(new TypeError('x')), prefixOf), TypeError);
    assert.equal(await refusing(() => Promise.resolve(3), prefixOf), 3);
  });
});

describe('the bodies of the warehouse with lots and serial numbers', () => {
  const id = hex(new ObjectId());
  const lotId = hex(new ObjectId());
  const details = (schema: Parameters<typeof validate>[0], value: unknown): Array<[string, string]> => {
    try {
      validate(schema, value, '(body)');
    } catch (error) {
      return (error as AppError).details!.map((detail) => [detail.field, detail.issue]);
    }
    return [];
  };
  const movement = (line: Document) => ({ type: 'L', date: '2026-06-15T10:00:00.000Z', placeId: id, storageId: id, ruleId: 'l', lines: [{ productId: id, quantity: 2, ...line }] });
  const transfer = (line: Document) => ({ date: '2026-06-15T10:00:00.000Z', from: { placeId: id, storageId: id }, to: { placeId: id, storageId: hex(new ObjectId()) }, lines: [{ productId: id, quantity: 2, ...line }] });
  const adjustment = (line: Document) => ({ date: '2026-06-15T10:00:00.000Z', placeId: id, storageId: id, lines: [{ productId: id, ...line }] });
  const production = (extra: Document) => ({ date: '2026-06-15T10:00:00.000Z', productId: id, quantity: 2, from: { placeId: id, storageId: id }, to: { placeId: id, storageId: id }, ...extra });

  it('accept the lots, the lot a line creates and the numbers, and normalize them', () => {
    const line = validate(manualMovementBody, movement({ lots: [{ lotId, quantity: 1 }, { lotId: hex(new ObjectId()), quantity: 1 }] }), '(body)').lines[0]!;
    assert.deepEqual(line.lots!.map((lot) => lot.quantity), [1, 1]);
    assert.equal(validate(manualMovementBody, movement({ newLot: { code: 'N', expiry: '2027-01-01' } }), '(body)').lines[0]!.newLot!.expiry!.toISOString(), '2027-01-01T00:00:00.000Z');
    assert.equal(validate(manualMovementBody, movement({ newLot: { code: 'N' } }), '(body)').lines[0]!.newLot!.expiry, undefined);
    assert.deepEqual(validate(manualMovementBody, movement({ serials: [' é ', 'B'] }), '(body)').lines[0]!.serials, ['é', 'B']);
    assert.deepEqual(validate(transferBody, transfer({ lots: [{ lotId, quantity: 2 }] }), '(body)').lines[0]!.lots!.length, 1);
    assert.deepEqual(validate(transferBody, transfer({ serials: ['a', 'b'] }), '(body)').lines[0]!.serials, ['a', 'b']);
    assert.equal(validate(productionBody, production({ newLot: { code: 'K' } }), '(body)').newLot!.code, 'K');
    assert.deepEqual(validate(productionBody, production({ lots: [{ lotId, quantity: 2 }] }), '(body)').lots!.length, 1);
    assert.deepEqual(validate(productionBody, production({ serials: ['a', 'b'] }), '(body)').serials, ['a', 'b']);
    assert.equal(serialNumber().parse(' x ', 'n', { report: () => Symbol.for('x') } as never, 0), 'x');
  });

  it('refuse lots that do not add up, repeat or come with a lot to create, and numbers that are not valid, repeated or too many', () => {
    assert.deepEqual(details(manualMovementBody, movement({ lots: [{ lotId, quantity: 1 }] })), [['lines.0.lots', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, movement({ lots: [{ lotId, quantity: 1 }, { lotId, quantity: 1 }] })), [['lines.0.lots.1.lotId', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, movement({ lots: [{ lotId, quantity: 2 }], newLot: { code: 'N' } })), [['lines.0.newLot', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, { ...movement({ newLot: { code: 'N' } }), type: 'D' }), [['lines.0.newLot', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, movement({ lots: [] })), [['lines.0.lots', 'minLength']]);
    assert.deepEqual(details(manualMovementBody, movement({ serials: ['a\u0000'] })), [['lines.0.serials.0', 'format']]);
    assert.deepEqual(details(manualMovementBody, movement({ serials: ['a', 'a'] })), [['lines.0.serials.1', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, movement({ serials: [] })), [['lines.0.serials', 'minLength']]);
    assert.deepEqual(details(manualMovementBody, movement({ serials: Array.from({ length: 301 }, (_, index) => `S${String(index)}`) })), [['lines.0.serials', 'tooMany']]);
    assert.deepEqual(details(transferBody, transfer({ lots: [{ lotId, quantity: 1 }] })), [['lines.0.lots', 'incorrect']]);
    assert.deepEqual(details(productionBody, production({ lots: [{ lotId, quantity: 1 }] })), [['lots', 'incorrect']]);
    assert.deepEqual(details(productionBody, production({ lots: [{ lotId, quantity: 2 }], newLot: { code: 'K' } })), [['newLot', 'incorrect']]);
  });

  it('take a correction by lot, by the part with no lot, by new lots or by numbers, and refuse a line that counts nothing', () => {
    const parsed = validate(adjustmentBody, adjustment({ lots: [{ lotId, countedQuantity: 0 }], newLots: [{ code: 'N', countedQuantity: 2 }], unassignedCounted: 1, countedQuantity: 3 }), '(body)').lines[0]!;
    assert.deepEqual([parsed.lots!.length, parsed.newLots!.length, parsed.unassignedCounted, parsed.countedQuantity], [1, 1, 1, 3]);
    assert.deepEqual(validate(adjustmentBody, adjustment({ serials: [] }), '(body)').lines[0]!.serials, []);
    assert.deepEqual(validate(adjustmentBody, adjustment({ unassignedCounted: 0 }), '(body)').lines[0]!.unassignedCounted, 0);
    assert.deepEqual(details(adjustmentBody, adjustment({})), [['lines.0.countedQuantity', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, adjustment({ serials: ['a'], unassignedCounted: 1 })), [['lines.0.serials', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, adjustment({ serials: ['a'], lots: [{ lotId, countedQuantity: 1 }] })), [['lines.0.serials', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, adjustment({ serials: ['a'], newLots: [{ code: 'N', countedQuantity: 1 }] })), [['lines.0.serials', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, adjustment({ lots: [{ lotId, countedQuantity: 1 }, { lotId, countedQuantity: 2 }] })), [['lines.0.lots.1.lotId', 'incorrect']]);
  });
});

describe('the lines and records with lots and serial numbers', () => {
  it('carry the lots, the lot to create and the numbers of a manual line to the stock', () => {
    const [product, lot] = [new ObjectId(), new ObjectId()];
    assert.deepEqual(stockLinesOf([{ productId: product, quantity: 2, lots: [{ lotId: lot, quantity: 2 }] }, { productId: product, quantity: 1, newLot: { code: 'N', expiry: new Date('2027-01-01') } }, { productId: product, quantity: 1, newLot: { code: 'M' }, serials: ['S1'] }]), [
      { productId: hex(product), quantity: 2, unit: 'load', lots: [{ lotId: hex(lot), quantity: 2 }] },
      { productId: hex(product), quantity: 1, unit: 'load', newLot: { code: 'N', expiry: new Date('2027-01-01') } },
      { productId: hex(product), quantity: 1, unit: 'load', newLot: { code: 'M', expiry: null }, serials: ['S1'] },
    ]);
  });

  it('show the lot snapshot and the serial numbers of a record only when it has them', () => {
    const lot = new ObjectId();
    const detail = movementDetail({
      _id: new ObjectId(),
      type: 'L',
      records: [{ value: 1, lot: { id: lot, code: 'A', expiry: new Date('2027-01-01') }, serials: ['S1', 3] }, { value: 2, lot: { id: 'x' }, serials: [] }, { value: 3 }],
    });
    assert.deepEqual(detail.lines.map((line) => [line.lot, line.serials]), [
      [{ id: hex(lot), code: 'A', expiry: '2027-01-01T00:00:00.000Z' }, ['S1']],
      [{ id: null, code: null, expiry: null }, undefined],
      [undefined, undefined],
    ]);
  });
});

describe('the stock read of a tracked product', () => {
  const [place, storage] = [new ObjectId(), new ObjectId()];
  const lot = new ObjectId();
  const levelOf = (document: Document) => trackedProductOf({ _id: new ObjectId(), ...document }, [{ placeId: place, storageId: storage }]).levels.get(`${hex(place)}|${hex(storage)}`)!;

  it('reads the stock of a storage tolerantly: what is not there or is not a number is zero, and a key that is not a lot is left out', () => {
    assert.deepEqual(levelOf({}), { value: 0, lots: new Map() });
    assert.deepEqual(levelOf({ quantity: 'x' }), { value: 0, lots: new Map() });
    assert.deepEqual(levelOf({ quantity: { [`__${hex(place)}`]: 'x' } }), { value: 0, lots: new Map() });
    assert.deepEqual(levelOf({ quantity: { [`__${hex(place)}`]: { [`__${hex(storage)}`]: { value: Number.NaN, lots: 'x' } } } }), { value: 0, lots: new Map() });
    assert.deepEqual(levelOf({ quantity: { [`__${hex(place)}`]: { [`__${hex(storage)}`]: { value: 5, lots: { [`__${hex(lot)}`]: 2, junk: 3, [`__${hex(new ObjectId())}`]: 'x' } } } } }).lots.get(hex(lot)), 2);
  });

  it('counts the net serial numbers of an origin, ignoring what is not a list of numbers and the numbers that cancel out', () => {
    assert.deepEqual([...netSerials([['a', 'b'], 'junk', null, [3, 'c']], [['b'], ['c', 'c']])], [['a', 1], ['c', -1]]);
    assert.deepEqual([...netSerials([], [])], []);
  });
});

describe('the limit of the automatic allocation', () => {
  it('takes from at most the limit of lots for a line, puts the rest in the unassigned part and says so', () => {
    const lots = Array.from({ length: MAX_AUTOMATIC_LOTS + 5 }, (_, index) => lotAt(`L${String(index)}`, null, `2026-01-${String(index + 1).padStart(2, '0')}`));
    const level = { value: lots.length + 10, lots: new Map(lots.map((lot) => [hex(lot.id), 1])) };
    const result = allocateAutomatic({ tracking: 'lot', wanted: -(lots.length + 2), current: new Map(), lots, level });
    assert.equal([...result.desired].filter(([key]) => key !== UNASSIGNED).length, MAX_AUTOMATIC_LOTS);
    assert.equal(result.desired.get(UNASSIGNED), -7);
    assert.deepEqual([...result.anomalies], ['allocationLimit']);
    const within = allocateAutomatic({ tracking: 'lot', wanted: -MAX_AUTOMATIC_LOTS, current: new Map(), lots, level });
    assert.deepEqual([...within.anomalies], []);
    assert.equal(within.desired.size, MAX_AUTOMATIC_LOTS);
  });
});

describe('the leaves of the stock of a lot', () => {
  it('are found in every storage of every place that has the lot, whatever the amount, and only when their keys are ids', () => {
    const [place, storage, other] = [hex(new ObjectId()), hex(new ObjectId()), hex(new ObjectId())];
    const lot = new ObjectId();
    const quantity = { [`__${place}`]: { [`__${storage}`]: { value: 1, lots: { [`__${hex(lot)}`]: 0 } }, [`__${other}`]: { value: 1, lots: { [`__${hex(new ObjectId())}`]: 1 } }, plain: 'x', [`__${hex(new ObjectId())}`]: { value: 1, lots: 'x' } }, p1: { s1: { lots: { [`__${hex(lot)}`]: 3 } } }, junk: 5 };
    assert.deepEqual(lotLeavesOf(quantity, lot), [lotLeafPath(`__${place}`, `__${storage}`, hex(lot))]);
    assert.equal(LOT_LEAF_PATH.test(lotLeavesOf(quantity, lot)[0]!), true);
    assert.equal(LOT_LEAF_PATH.test('quantity.p1.s1.lots.__x'), false);
    assert.deepEqual(lotLeavesOf(undefined, lot), []);
  });
});
