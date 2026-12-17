import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { StoredLot } from '../../src/modules/products/products.tracking.ts';
import type { TrackedProduct } from '../../src/modules/stock/stock.tracking.ts';
import { chunkCorrections, correctionFor, countsInBlock, frozenExpected, hasTrackedDifference, judgeCount, judgeUntracked, trackedLine } from '../../src/modules/warehouse/warehouse-inventory.tracked.ts';
import type { AppliedCountInput, CountItem, ProductTracking } from '../../src/modules/warehouse/warehouse-inventory.tracked.ts';

const place = new ObjectId();
const storageId = new ObjectId();
const storage = { placeId: place, storageId };
const key = `${place.toHexString()}|${storageId.toHexString()}`;
const productId = new ObjectId();
const lot = (code: string, expiry: string | null, day = 1): StoredLot => ({ id: new ObjectId(), code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: null });
const lotA = lot('A', '2026-12-01', 1);
const lotB = lot('B', '2027-03-01', 2);
const lotC = lot('C', null, 3);
const view = (tracking: TrackedProduct['tracking'], lots: StoredLot[], value: number, leaves: Record<string, number> = {}, serials: string[] = []): TrackedProduct => ({
  id: productId,
  tracking,
  lots,
  serials: serials.map((number) => ({ number, placeId: place, storageId, insertDate: null })),
  levels: new Map([[key, { value, lots: new Map(Object.entries(leaves)) }]]),
});
const lotView = (value = 10) => view('lotExpiry', [lotA, lotB], value, { [lotA.id.toHexString()]: 3, [lotB.id.toHexString()]: 5 });
const product = (tracking: ProductTracking['tracking'], lots: StoredLot[] = []): ProductTracking => ({ tracking, lots });
const item = (extra: Partial<CountItem>): CountItem => ({ productId, ...extra });
const problems = (count: CountItem, tracked: ProductTracking | undefined) => judgeCount(count, tracked, 'counts.0.').problems.map((problem) => [problem.field, problem.issue]);

describe('judgeCount', () => {
  it('takes a count away whatever the product is', () => {
    assert.deepEqual(judgeCount(item({ countedQuantity: null }), product('serial'), 'p.'), { problems: [], write: { productId, countedQuantity: null } });
  });

  it('keeps the total of a product that is not tracked, and refuses what only a tracked product has', () => {
    assert.deepEqual(judgeCount(item({ countedQuantity: 4 }), undefined, 'p.').write, { productId, countedQuantity: 4 });
    assert.deepEqual(judgeCount(item({ countedQuantity: 4 }), product('none'), 'p.').write, { productId, countedQuantity: 4 });
    assert.deepEqual(problems(item({ lots: [{ lotId: lotA.id, countedQuantity: 1 }] }), product('none')), [['counts.0.lots', 'notTracked']]);
    assert.deepEqual(problems(item({ unassigned: 1 }), undefined), [['counts.0.unassigned', 'notTracked']]);
    assert.deepEqual(problems(item({ serials: ['S1'] }), product('none')), [['counts.0.serials', 'notTracked']]);
  });

  it('counts a serial product by its numbers', () => {
    assert.deepEqual(judgeCount(item({ serials: ['S1', 'S2'] }), product('serial'), 'p.').write, { productId, countedQuantity: 2, serials: ['S1', 'S2'] });
    assert.deepEqual(judgeCount(item({ serials: [], countedQuantity: 0 }), product('serial'), 'p.').write, { productId, countedQuantity: 0, serials: [] });
    assert.deepEqual(problems(item({ countedQuantity: 3 }), product('serial')), [['counts.0.serials', 'serialsRequired']]);
    assert.deepEqual(problems(item({ countedQuantity: 3, serials: ['S1'] }), product('serial')), [['counts.0.countedQuantity', 'serialQuantity']]);
    assert.deepEqual(problems(item({ lots: [{ lotId: lotA.id, countedQuantity: 1 }] }), product('serial')), [['counts.0.lots', 'notTracked']]);
    assert.deepEqual(problems(item({ unassigned: 1 }), product('serial')), [['counts.0.unassigned', 'notTracked']]);
  });

  it('counts a lot product by its total alone, or by lot', () => {
    const tracked = product('lotExpiry', [lotA, lotB]);
    assert.deepEqual(judgeCount(item({ countedQuantity: 7 }), tracked, 'p.').write, { productId, countedQuantity: 7 });
    assert.deepEqual(problems(item({ serials: ['S1'] }), tracked), [['counts.0.serials', 'notTracked']]);
    const full = judgeCount(item({ lots: [{ lotId: lotA.id, countedQuantity: 2 }, { newLot: { code: 'N', expiry: new Date('2028-01-01') }, countedQuantity: 1.5 }], unassigned: 0.5 }), tracked, 'p.').write!;
    assert.equal(full.countedQuantity, 4);
    assert.deepEqual(full.lots, [
      { lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 2 },
      { lotId: null, code: 'N', expiry: new Date('2028-01-01'), countedQuantity: 1.5 },
    ]);
    assert.equal(full.unassigned, 0.5);
    assert.equal(judgeCount(item({ unassigned: 2, countedQuantity: 2 }), tracked, 'p.').write!.unassigned, 2);
    assert.equal(judgeCount(item({ lots: [{ newLot: { code: 'n' }, countedQuantity: 1 }] }), product('lot', [lotC]), 'p.').write!.lots![0]!.expiry, null);
  });

  it('refuses a lot that is unknown, a code that is taken, a missing expiry and a total that is not the sum', () => {
    const tracked = product('lotExpiry', [lotA]);
    assert.deepEqual(problems(item({ lots: [{ lotId: new ObjectId(), countedQuantity: 1 }] }), tracked), [['counts.0.lots.0.lotId', 'lotUnknown']]);
    assert.deepEqual(problems(item({ lots: [{ newLot: { code: ' a'.trim().toUpperCase(), expiry: new Date('2028-01-01') }, countedQuantity: 1 }] }), tracked), [['counts.0.lots.0.newLot.code', 'lotCodeTaken']]);
    assert.deepEqual(problems(item({ lots: [{ newLot: { code: 'N' }, countedQuantity: 1 }] }), tracked), [['counts.0.lots.0.newLot.expiry', 'expiryRequired']]);
    assert.deepEqual(problems(item({ lots: [{ newLot: { code: 'N', expiry: null }, countedQuantity: 1 }] }), tracked), [['counts.0.lots.0.newLot.expiry', 'expiryRequired']]);
    assert.deepEqual(problems(item({ lots: [{ lotId: lotA.id, countedQuantity: 1 }], countedQuantity: 2 }), tracked), [['counts.0.countedQuantity', 'countMismatch']]);
    assert.equal(judgeCount(item({ lots: [{ lotId: new ObjectId(), countedQuantity: 1 }] }), tracked, 'p.').write, null);
  });
});

describe('frozenExpected', () => {
  it('has nothing for a product that is not tracked', () => {
    assert.deepEqual(frozenExpected(undefined, storage), {});
    assert.deepEqual(frozenExpected(view('none', [], 4), storage), {});
  });

  it('freezes the lots with some stock and the part with no lot', () => {
    assert.deepEqual(frozenExpected(view('lotExpiry', [lotA, lotB], 12, { [lotA.id.toHexString()]: 3, [lotB.id.toHexString()]: 0 }), storage), {
      expectedLots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, quantity: 3 }],
      expectedUnassigned: 9,
    });
  });

  it('freezes the count and the list of the serial numbers of the storage', () => {
    const other = new ObjectId();
    const mixed = view('serial', [], 2, {}, ['S1', 'S2']);
    const away: TrackedProduct = { ...mixed, serials: [...mixed.serials, { number: 'S9', placeId: other, storageId, insertDate: null }] };
    assert.deepEqual(frozenExpected(away, storage), { expectedSerials: { count: 2, numbers: ['S1', 'S2'] } });
  });
});

describe('trackedLine', () => {
  const count = (extra: Document): Document => ({ productId, countedQuantity: 0, ...extra });

  it('is nothing for a product that is not tracked', () => {
    assert.equal(trackedLine(undefined, undefined, storage, false, false), undefined);
    assert.equal(trackedLine(view('none', [], 1), undefined, storage, false, false), undefined);
  });

  it('shows the lots of a count of the total alone with no count of their own', () => {
    const shown = trackedLine(lotView(), count({}), storage, false, false)!;
    assert.deepEqual(shown, {
      tracking: 'lotExpiry',
      lots: [
        { lotId: lotA.id.toHexString(), code: 'A', expiry: '2026-12-01', expected: 3, counted: null, difference: null },
        { lotId: lotB.id.toHexString(), code: 'B', expiry: '2027-03-01', expected: 5, counted: null, difference: null },
      ],
      unassigned: { expected: 2, counted: null, difference: null },
    });
    assert.equal(hasTrackedDifference(shown), false);
  });

  it('compares each lot and the part with no lot with the count, with a lot to create and a lot that is not listed', () => {
    const shown = trackedLine(lotView(), count({ lots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 4 }, { lotId: null, code: 'N', expiry: new Date('2030-01-01'), countedQuantity: 1 }], unassigned: 2 }), storage, false, false)!;
    assert.deepEqual(
      shown.lots!.map((row) => [row.code, row.expected, row.counted, row.difference]),
      [['A', 3, 4, 1], ['B', 5, 0, -5], ['N', 0, 1, 1]],
    );
    assert.deepEqual(shown.unassigned, { expected: 2, counted: 2, difference: 0 });
    assert.equal(hasTrackedDifference(shown), true);
    assert.equal(shown.lots![2]!.lotId, null);
  });

  it('sorts a lot with no expiry last, by code, and shows a difference of the part with no lot', () => {
    const view3 = view('lot', [lotC, lotB, lotA], 0, { [lotC.id.toHexString()]: 1, [lotB.id.toHexString()]: 1, [lotA.id.toHexString()]: 1 });
    assert.deepEqual(trackedLine(view3, count({ unassigned: 4 }), storage, false, false)!.lots!.map((row) => row.code), ['A', 'B', 'C']);
    assert.equal(trackedLine(view3, count({ unassigned: 4 }), storage, false, false)!.unassigned!.difference, 7);
    const same = view('lot', [lotA, { ...lotA, id: new ObjectId(), code: 'A2' }], 0, { [lotA.id.toHexString()]: 1 });
    assert.equal(trackedLine(same, undefined, storage, false, false)!.lots!.length, 1);
  });

  it('hides the stock and the differences of a blind count', () => {
    const shown = trackedLine(lotView(), count({ lots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 3 }] }), storage, true, false)!;
    assert.deepEqual(shown.lots![0], { lotId: lotA.id.toHexString(), code: 'A', expiry: '2026-12-01', counted: 3 });
    assert.equal(shown.lots!.length, 1);
    assert.deepEqual(shown.unassigned, { counted: 0 });
    assert.equal(hasTrackedDifference(shown), false);
    // Not even the lots that hold stock are listed, whether the session is confirmed or not.
    assert.equal(trackedLine(lotView(), count({ lots: [] }), storage, true, true)!.lots!.length, 0);
    const serialShown = trackedLine(view('serial', [], 1, {}, ['S1']), count({ serials: ['S2'] }), storage, true, false)!;
    assert.deepEqual(serialShown.serials, { counted: ['S2'] });
  });

  it('shows the serial numbers missing and extra, with the ones in stock now or the frozen ones', () => {
    const stocked = view('serial', [], 2, {}, ['S1', 'S2']);
    const live = trackedLine(stocked, count({ serials: ['S2', 'S3'] }), storage, false, false)!;
    assert.deepEqual(live.serials, { expectedCount: 2, counted: ['S2', 'S3'], missing: ['S1'], extra: ['S3'] });
    assert.equal(hasTrackedDifference(live), true);
    assert.deepEqual(trackedLine(stocked, undefined, storage, false, false)!.serials, { expectedCount: 2, counted: null, missing: null, extra: null });
    const frozen = trackedLine(view('serial', [], 0), count({ serials: ['S2'], expectedSerials: { count: 1, numbers: ['S2'] } }), storage, false, true)!;
    assert.deepEqual(frozen.serials, { expectedCount: 1, counted: ['S2'], missing: [], extra: [] });
    assert.equal(hasTrackedDifference(frozen), false);
    assert.deepEqual(trackedLine(stocked, count({ serials: ['S2'] }), storage, false, true)!.serials, { expectedCount: null, counted: ['S2'], missing: null, extra: null });
  });

  it('shows the figures frozen when the count was applied, or none when it was confirmed before', () => {
    const applied = count({
      lots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 2 }],
      unassigned: 0,
      expectedLots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, quantity: 3 }, { lotId: lotB.id, code: 'B', expiry: lotB.expiry, quantity: 1 }],
      expectedUnassigned: 0,
    });
    const shown = trackedLine(view('lotExpiry', [lotA, lotB], 99), applied, storage, false, true)!;
    assert.deepEqual(shown.lots!.map((row) => [row.code, row.expected, row.counted, row.difference]), [['A', 3, 2, -1], ['B', 1, 0, -1]]);
    assert.deepEqual(shown.unassigned, { expected: 0, counted: 0, difference: 0 });
    const old = trackedLine(view('lotExpiry', [lotA], 99), count({ lots: [{ lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 2 }] }), storage, false, true)!;
    assert.deepEqual(old.lots![0], { lotId: lotA.id.toHexString(), code: 'A', expiry: '2026-12-01', expected: null, counted: 2, difference: null });
    assert.deepEqual(old.unassigned, { expected: null, counted: 0, difference: null });
    assert.equal(hasTrackedDifference(old), false);
    assert.equal(hasTrackedDifference(undefined), false);
  });

  it('reads tolerantly a count with odd fields', () => {
    const odd = trackedLine(lotView(), count({ lots: [{ lotId: 'x', code: 'Z', expiry: 'no', countedQuantity: 'a' }], unassigned: 'a' }), storage, false, false)!;
    assert.deepEqual(odd.lots!.find((row) => row.code === 'Z'), { lotId: null, code: 'Z', expiry: null, expected: 0, counted: 0, difference: 0 });
    assert.equal(odd.unassigned!.counted, 0);
  });
});

describe('correctionFor', () => {
  const input = (extra: Partial<AppliedCountInput> & { countedQuantity: number }): AppliedCountInput => extra;

  it('writes the total of a product that is not tracked, or of a group that does not track', () => {
    assert.deepEqual(correctionFor(productId, input({ countedQuantity: 3 }), undefined, storage, true), { line: { productId, countedQuantity: 3 }, anomalies: [], expected: {} });
    assert.deepEqual(correctionFor(productId, input({ countedQuantity: 3 }), view('none', [], 1), storage, true).line, { productId, countedQuantity: 3 });
    const off = correctionFor(productId, input({ countedQuantity: 3, lots: [] }), lotView(), storage, false);
    assert.deepEqual(off.line, { productId, countedQuantity: 3 });
    assert.deepEqual(off.expected, {});
  });

  it('puts a surplus of the total alone in the part with no lot', () => {
    const built = correctionFor(productId, input({ countedQuantity: 14 }), lotView(), storage, true);
    assert.deepEqual(built.line, { productId, unassignedCounted: 6 });
    assert.deepEqual(built.anomalies, []);
    assert.equal(built.expected.expectedUnassigned, 2);
  });

  it('takes a shortage of the total alone from the part with no lot first, then from the lots in order of expiry, then below zero', () => {
    const free = correctionFor(productId, input({ countedQuantity: 9 }), lotView(), storage, true);
    assert.deepEqual(free.line, { productId, unassignedCounted: 1 });
    const lots = correctionFor(productId, input({ countedQuantity: 5 }), lotView(), storage, true);
    assert.deepEqual(lots.line, { productId, lots: [{ lotId: lotA.id, countedQuantity: 0 }], unassignedCounted: 0 });
    const more = correctionFor(productId, input({ countedQuantity: 1 }), lotView(), storage, true);
    assert.deepEqual(more.line.lots, [{ lotId: lotA.id, countedQuantity: 0 }, { lotId: lotB.id, countedQuantity: 1 }]);
    assert.equal(more.line.unassignedCounted, 0);
    const below = correctionFor(productId, input({ countedQuantity: -3 }), view('lot', [lotA], 2, { [lotA.id.toHexString()]: 2 }), storage, true);
    assert.deepEqual(below.line, { productId, lots: [{ lotId: lotA.id, countedQuantity: 0 }], unassignedCounted: -3 });
    const negative = correctionFor(productId, input({ countedQuantity: 0 }), view('lot', [lotA], -1, {}), storage, true);
    assert.deepEqual(negative.line, { productId, unassignedCounted: 0 });
  });

  it('leaves a lot that holds nothing as it is when a shortage is taken from the lots after it', () => {
    const empty = view('lotExpiry', [lotA, lotB], 5, { [lotA.id.toHexString()]: 0, [lotB.id.toHexString()]: 5 });
    assert.deepEqual(correctionFor(productId, input({ countedQuantity: 2 }), empty, storage, true).line, { productId, lots: [{ lotId: lotB.id, countedQuantity: 2 }], unassignedCounted: 0 });
  });

  it('takes the lots, the part with no lot and the new lots of a count by lot, and zeroes the lots that were not counted', () => {
    const built = correctionFor(productId, input({ countedQuantity: 9, lots: [{ lotId: lotB.id, code: 'B', expiry: lotB.expiry, countedQuantity: 6 }, { lotId: null, code: 'N', expiry: new Date('2030-01-01'), countedQuantity: 2 }, { lotId: null, code: 'Z', expiry: new Date('2030-01-01'), countedQuantity: 0 }], unassigned: 1 }), lotView(), storage, true);
    assert.deepEqual(built.line, {
      productId,
      lots: [{ lotId: lotA.id, countedQuantity: 0 }, { lotId: lotB.id, countedQuantity: 6 }],
      // A new lot counted at zero is not created.
      newLots: [{ code: 'N', expiry: new Date('2030-01-01'), countedQuantity: 2 }],
      unassignedCounted: 1,
    });
    assert.deepEqual(built.anomalies, []);
    assert.deepEqual(built.expected.expectedLots!.map((row) => row.code), ['A', 'B']);
  });

  it('does not touch a lot that holds nothing, and a count of the part with no lot alone zeroes the lots', () => {
    const built = correctionFor(productId, input({ countedQuantity: 0, unassigned: 0 }), view('lot', [lotA, lotB], 0, { [lotA.id.toHexString()]: 0, [lotB.id.toHexString()]: 4 }), storage, true);
    assert.deepEqual(built.line, { productId, lots: [{ lotId: lotB.id, countedQuantity: 0 }], unassignedCounted: 0 });
    assert.equal(correctionFor(productId, input({ countedQuantity: 0, lots: [] }), view('lot', [lotA], 0, { [lotA.id.toHexString()]: 0 }), storage, true).line.lots, undefined);
  });

  it('sends the quantity to the part with no lot, with an anomaly, when its lot cannot be written', () => {
    const gone = correctionFor(productId, input({ countedQuantity: 3, lots: [{ lotId: new ObjectId(), code: 'G', expiry: null, countedQuantity: 3 }] }), lotView(), storage, true);
    assert.deepEqual(gone.anomalies, ['lotUnknown']);
    assert.equal(gone.line.unassignedCounted, 3);
    const noExpiry = correctionFor(productId, input({ countedQuantity: 3, lots: [{ lotId: null, code: 'N', expiry: null, countedQuantity: 3 }] }), lotView(), storage, true);
    assert.deepEqual(noExpiry.anomalies, ['expiryRequired']);
    assert.equal(noExpiry.line.unassignedCounted, 3);
    const many = Array.from({ length: 100 }, (_, index) => lot(`L${String(index)}`, '2030-01-01'));
    const full = correctionFor(productId, input({ countedQuantity: 3, lots: [{ lotId: null, code: 'N', expiry: new Date('2030-01-01'), countedQuantity: 3 }] }), view('lotExpiry', many, 0, {}), storage, true);
    assert.deepEqual(full.anomalies, ['lotLimitReached']);
    assert.equal(full.line.unassignedCounted, 3);
    assert.equal(full.line.newLots, undefined);
  });

  it('counts a new lot in the lot that took its code meanwhile, with an anomaly', () => {
    const built = correctionFor(productId, input({ countedQuantity: 6, lots: [{ lotId: null, code: 'a', expiry: new Date('2030-01-01'), countedQuantity: 4 }, { lotId: lotA.id, code: 'A', expiry: lotA.expiry, countedQuantity: 2 }] }), lotView(), storage, true);
    assert.deepEqual(built.anomalies, ['lotCodeTaken']);
    assert.deepEqual(built.line.lots, [{ lotId: lotA.id, countedQuantity: 6 }, { lotId: lotB.id, countedQuantity: 0 }]);
    const alone = correctionFor(productId, input({ countedQuantity: 4, lots: [{ lotId: null, code: 'b', expiry: new Date('2030-01-01'), countedQuantity: 4 }] }), lotView(), storage, true);
    assert.deepEqual(alone.line.lots, [{ lotId: lotA.id, countedQuantity: 0 }, { lotId: lotB.id, countedQuantity: 4 }]);
  });

  it('brings the serial numbers of the storage to the counted ones', () => {
    const stocked = view('serial', [], 2, {}, ['S1', 'S2']);
    const built = correctionFor(productId, input({ countedQuantity: 2, serials: ['S2', 'S3'] }), stocked, storage, true);
    assert.deepEqual(built.line, { productId, serials: ['S2', 'S3'] });
    assert.deepEqual(built.expected, { expectedSerials: { count: 2, numbers: ['S1', 'S2'] } });
    assert.deepEqual(correctionFor(productId, input({ countedQuantity: 0 }), stocked, storage, true).line, { productId, serials: [] });
    assert.deepEqual(correctionFor(productId, input({ countedQuantity: 3 }), stocked, storage, true).line, { productId, countedQuantity: 3 });
  });

  it('leaves out the serial numbers that would take the product over the limit, with an anomaly', () => {
    const others = Array.from({ length: 299 }, (_, index) => `O${String(index)}`);
    const away: TrackedProduct = { ...view('serial', [], 299, {}, []), serials: others.map((number) => ({ number, placeId: new ObjectId(), storageId: new ObjectId(), insertDate: null })) };
    const built = correctionFor(productId, input({ countedQuantity: 2, serials: ['N1', 'N2'] }), away, storage, true);
    assert.deepEqual(built.line, { productId, serials: ['N1'] });
    assert.deepEqual(built.anomalies, ['serialLimitReached']);
  });
});

describe('chunkCorrections', () => {
  it('has no chunk for no line, and splits by the lines and by the lots a stock call takes', () => {
    assert.deepEqual(chunkCorrections([]), []);
    const plain = Array.from({ length: 501 }, () => ({ productId }));
    assert.deepEqual(chunkCorrections(plain).map((chunk) => chunk.length), [500, 1]);
    const tracked = Array.from({ length: 251 }, () => ({ productId, unassignedCounted: 1 }));
    assert.deepEqual(chunkCorrections(tracked).map((chunk) => chunk.length), [250, 1]);
    const named = Array.from({ length: 3 }, () => ({ productId, lots: Array.from({ length: 900 }, () => ({ lotId: new ObjectId(), countedQuantity: 1 })) }));
    assert.deepEqual(chunkCorrections(named).map((chunk) => chunk.length), [2, 1]);
    assert.deepEqual(chunkCorrections([{ productId, serials: ['S'] }, { productId, newLots: [{ code: 'N', expiry: null, countedQuantity: 1 }] }]).map((chunk) => chunk.length), [2]);
  });
});

describe('the serial numbers in the budget', () => {
  it('count what comes in and what goes out in a call of the stock, and in a block of the confirmation', () => {
    const serials = (count: number): string[] => Array.from({ length: count }, (_, index) => `S${String(index)}`);
    const heavy = Array.from({ length: 4 }, () => ({ productId, serials: serials(300) }));
    // 300 in and 300 out make 600 for each line: three fit in 2000, the fourth does not.
    assert.deepEqual(chunkCorrections(heavy, [300, 300, 300, 300]).map((chunk) => chunk.length), [3, 1]);
    assert.deepEqual(chunkCorrections(heavy).map((chunk) => chunk.length), [4]);
    assert.deepEqual(chunkCorrections(heavy, [1000]).map((chunk) => chunk.length), [3, 1]);
    const counts = Array.from({ length: 20 }, () => ({ countedQuantity: 300, serials: serials(300) }));
    assert.equal(countsInBlock(counts), 8);
    assert.equal(countsInBlock([]), 0);
    assert.equal(countsInBlock([{ countedQuantity: 1, serials: serials(3000) }, { countedQuantity: 1 }]), 1);
    const lots = Array.from({ length: 60 }, () => ({ countedQuantity: 100, lots: Array.from({ length: 100 }, () => ({ lotId: new ObjectId(), code: 'L', expiry: null, countedQuantity: 1 })) }));
    assert.equal(countsInBlock(lots), 50);
    assert.equal(countsInBlock(Array.from({ length: 500 }, () => ({ countedQuantity: 1 }))), 500);
  });
});

describe('judgeUntracked', () => {
  it('allows only the total in a group that does not track', () => {
    assert.deepEqual(judgeUntracked(item({ countedQuantity: 5 }), 'p.'), { problems: [], write: { productId, countedQuantity: 5 } });
    assert.deepEqual(judgeUntracked(item({ countedQuantity: null }), 'p.').write, { productId, countedQuantity: null });
    assert.deepEqual(judgeUntracked(item({ lots: [] }), 'p.').problems, [{ field: 'p.lots', issue: 'notAllowed' }]);
    assert.deepEqual(judgeUntracked(item({ unassigned: 1 }), 'p.').problems, [{ field: 'p.unassigned', issue: 'notAllowed' }]);
    assert.deepEqual(judgeUntracked(item({ serials: [] }), 'p.').write, null);
  });
});

describe('the remaining orders and gaps', () => {
  it('shows two lots with no expiry by their code, and reads a lot with no leaf in the order of consumption', () => {
    const noExpiryB = lot('B2', null, 4);
    const two = view('lot', [lotC, noExpiryB], 2, { [lotC.id.toHexString()]: 1, [noExpiryB.id.toHexString()]: 1 });
    assert.deepEqual(trackedLine(two, undefined, storage, false, false)!.lots!.map((row) => row.code), ['B2', 'C']);
    // The first lot in the order has no leaf at all: the shortage is taken from the next one.
    const gap = view('lotExpiry', [lotA, lotB], 5, { [lotB.id.toHexString()]: 5 });
    assert.deepEqual(correctionFor(productId, { countedQuantity: 3 }, gap, storage, true).line, { productId, lots: [{ lotId: lotB.id, countedQuantity: 3 }], unassignedCounted: 0 });
  });
});
