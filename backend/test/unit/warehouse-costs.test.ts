import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { costsOf } from '../../src/modules/warehouse/warehouse.costs.ts';
import type { CostGroup } from '../../src/modules/warehouse/warehouse.costs.ts';

/** The cost record of a product (step MG2) from the groups of its loads with a supplier: the year of the latest load, in total and for each supplier, with the averages to two decimals. */
const product = new ObjectId().toHexString();
const other = new ObjectId().toHexString();
const s1 = new ObjectId().toHexString();
const s2 = new ObjectId().toHexString();
const group = (extra: Partial<CostGroup>): CostGroup => ({ product, year: 2026, supplier: s1, rows: 1, unitPrices: 2, quantity: 10, cost: 20, lastDate: new Date('2026-05-01T00:00:00Z'), lastId: new ObjectId(), lastPrice: 2, ...extra });

describe('the costs of a product', () => {
  it('add up the loads of the year of the latest one, in total and for each supplier, and ignore the earlier years', () => {
    const groups = [
      group({ rows: 2, unitPrices: 5, quantity: 30, cost: 80, lastDate: new Date('2026-05-01'), lastPrice: 3 }),
      group({ supplier: s2, rows: 1, unitPrices: 4, quantity: 10, cost: 40, lastDate: new Date('2026-06-01'), lastPrice: 4 }),
      group({ year: 2025, rows: 9, unitPrices: 900, quantity: 900, cost: 9000, lastDate: new Date('2025-12-31'), lastPrice: 100 }),
    ];
    const costs = costsOf([product], groups).get(product)!;
    assert.deepEqual(costs['total'], { year: 2026, lastPrice: 4, totalN: 3, totalCost: 9, averagePrice: 3, totalQuantity: 40, totalCostQt: 120, weightedAveragePrice: 3 });
    assert.deepEqual(costs['lastSupplierId'], new ObjectId(s2));
    assert.deepEqual(costs['suppliers'][s1], { year: 2026, lastPrice: 3, totalN: 2, totalCost: 5, averagePrice: 2.5, totalQuantity: 30, totalCostQt: 80, weightedAveragePrice: 2.67 });
    assert.deepEqual(costs['suppliers'][s2], { year: 2026, lastPrice: 4, totalN: 1, totalCost: 4, averagePrice: 4, totalQuantity: 10, totalCostQt: 40, weightedAveragePrice: 4 });
  });

  it('are the zero costs of a new product when no load with a supplier is left, and never touch another product', () => {
    const costs = costsOf([product, other], [group({ product: other })]);
    assert.deepEqual(costs.get(product), { lastSupplierId: null, total: { year: null, lastPrice: 0, totalN: 0, totalCost: 0, averagePrice: 0, totalQuantity: 0, totalCostQt: 0, weightedAveragePrice: 0 }, suppliers: {} });
    assert.equal(costs.get(other)!['total'].year, 2026);
    assert.equal(costsOf([], [group({})]).size, 0);
  });

  it('take the latest of two loads at the same instant by the id, and leave out a supplier that is not an id', () => {
    const low = new ObjectId('000000000000000000000001');
    const high = new ObjectId('000000000000000000000002');
    const same = new Date('2026-03-03');
    const costs = costsOf([product], [group({ supplier: s1, lastDate: same, lastId: high, lastPrice: 7 }), group({ supplier: s2, lastDate: same, lastId: low, lastPrice: 9 }), group({ supplier: 'not an id', lastDate: new Date('2026-12-31'), lastPrice: 1 })]);
    const total = costs.get(product)!;
    assert.deepEqual([total['total'].lastPrice, total['lastSupplierId']], [7, new ObjectId(s1)]);
    assert.deepEqual(Object.keys(total['suppliers']).sort(), [s1, s2].sort());
    assert.equal(costsOf([product], [group({ supplier: 'x' })]).get(product)!['total'].year, null);
  });

  it('never has a value that is not finite or a division by zero', () => {
    const costs = costsOf([product], [group({ rows: 0, unitPrices: 0, quantity: 0, cost: 0, lastPrice: Number.NaN }), group({ supplier: s2, rows: 1, unitPrices: Number.POSITIVE_INFINITY, quantity: 4, cost: Number.NaN, lastPrice: 1 })]).get(product)!;
    for (const record of [costs['total'], costs['suppliers'][s1], costs['suppliers'][s2]]) {
      for (const value of Object.values(record)) {
        assert.ok(Number.isFinite(value), JSON.stringify(record));
      }
    }
    assert.deepEqual([costs['suppliers'][s1].averagePrice, costs['suppliers'][s1].weightedAveragePrice, costs['suppliers'][s2].totalCost], [0, 0, 0]);
  });
});
