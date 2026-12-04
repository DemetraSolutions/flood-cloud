import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareValues } from '../../src/compare/compare.merge.ts';
import type { CompareResult, CompareRow } from '../../src/compare/compare.merge.ts';
import { GROWTH_SIZE, GROWTH_VIEW, diffOf, growthOf } from '../../src/views/growth.ts';

// The vectors of `backoffice/src/app/features/stats/categories/growth.spec.ts`, with the same inputs and the same expected outputs. The page said `truncated`
// for either side; the view tells each side.

function compareRow(fields: Record<string, unknown>, values: Record<string, readonly [number, number]>, presence: CompareRow['presence'] = 'both', others = false): CompareRow {
  return { ...fields, values: Object.fromEntries(Object.entries(values).map(([key, [a, b]]) => [key, compareValues(a, b)])), presence, others };
}

function query(rows: CompareRow[], truncated = { a: false, b: false }): CompareResult {
  return { rows, totals: {}, truncated };
}

const product = (code: string, a: number, b: number, presence: CompareRow['presence'] = 'both'): CompareRow => compareRow({ product: code }, { lineRevenue: [a, b] }, presence);

test('the products that grew by the difference in currency, the largest first, and the ones that fell the other way round', () => {
  const growth = growthOf(query([product('small-up', 10, 12), product('big-up', 10, 100), product('flat', 10, 10), product('small-down', 50, 40), product('big-down', 80, 5)]));
  assert.deepEqual(
    growth.growth.map((row) => row['product']),
    ['big-up', 'small-up'],
  );
  assert.deepEqual(
    growth.decline.map((row) => row['product']),
    ['big-down', 'small-down'],
  );
  assert.deepEqual(growth.truncated, { a: false, b: false });
});

test('ranked by the difference, not by the percentage', () => {
  assert.deepEqual(
    growthOf(query([product('pct', 1, 5), product('euro', 100, 130)])).growth.map((row) => row['product']),
    ['euro', 'pct'],
  );
});

test('the products sold only in the reference period are in the decline, the new ones in the growth', () => {
  const growth = growthOf(query([product('gone', 30, 0, 'a'), product('new', 0, 7, 'b')]));
  assert.deepEqual(
    growth.decline.map((row) => [row['product'], row.presence]),
    [['gone', 'a']],
  );
  assert.deepEqual(
    growth.growth.map((row) => [row['product'], row.presence]),
    [['new', 'b']],
  );
});

test('ten of each side, the others rows left out', () => {
  const rows = Array.from({ length: 12 }, (_, index) => product(`up${String(index)}`, 0, index + 1));
  const others = compareRow({ product: '__others__' }, { lineRevenue: [0, 999] }, 'b', true);
  const growth = growthOf(query([...rows, others]));
  assert.equal(growth.growth.length, GROWTH_SIZE);
  assert.equal(growth.growth[0]?.['product'], 'up11');
});

test('each side says whether it was cut', () => {
  assert.deepEqual(growthOf(query([], { a: true, b: false })).truncated, { a: true, b: false });
  assert.deepEqual(growthOf(query([], { a: false, b: true })).truncated, { a: false, b: true });
});

test('diffOf: the difference of the sold, 0 for a row without it', () => {
  assert.equal(diffOf(product('a', 3, 10)), 7);
  assert.equal(diffOf(compareRow({ product: 'a' }, {})), 0);
});

test('edge cases: equal differences keep the order of the comparison, negative values and cents are exact', () => {
  const growth = growthOf(query([product('x', -2.5, 0.1), product('y', 0, 2.6), product('z', 1.1, 1.2), product('w', 0.3, 0.1)]));
  // x and y rise by 2.6 exactly (the server's exact difference): the order of the comparison is kept
  assert.deepEqual(
    growth.growth.map((row) => [row['product'], diffOf(row as CompareRow)]),
    [
      ['x', 2.6],
      ['y', 2.6],
      ['z', 0.1],
    ],
  );
  assert.deepEqual(
    growth.decline.map((row) => [row['product'], diffOf(row as CompareRow)]),
    [['w', -0.2]],
  );
});

test('the rows carry only the fields of the product, the measures and the presence', () => {
  const growth = growthOf(query([compareRow({ product: 'p', productLabel: 'P', productName: 'Pizza', productCode: 'PIZ', customer: 'c1', customerLabel: 'Mario Rossi', operatorHidden: true }, { lineRevenue: [1, 2], quantity: [1, 3] })]));
  assert.deepEqual(growth.growth[0], { product: 'p', productLabel: 'P', productName: 'Pizza', productCode: 'PIZ', values: { lineRevenue: compareValues(1, 2), quantity: compareValues(1, 3) }, presence: 'both', others: false });
});

test('the view reads one query by product on the two sides', () => {
  assert.deepEqual(GROWTH_VIEW.queries({}, false), [{ id: 'growth', measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  assert.deepEqual(GROWTH_VIEW.derive({ growth: query([product('a', 1, 2)]) }, {}), growthOf(query([product('a', 1, 2)])));
});
