import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { COVERAGE_TOLERANCE, figureOf, hasFullCost, pickFields } from '../../src/views/fields.ts';
import { MARGINS_VIEW, REVIEW_POOL, REVIEW_SIZE, marginsOf, medianOf } from '../../src/views/margins.ts';

// The vectors of `backoffice/src/app/features/stats/categories/margins.spec.ts`, with the same inputs and the same expected outputs. The page held the points
// themselves in `byMargin` and `toReview`; the view gives their positions in `points`, so the tests read the points back through them.

type Row = Record<string, unknown>;

function product(code: string, sold: number, margin: number | null, net = sold, costed = net): Row {
  return { product: code, productCode: code, productName: `Product ${code}`, lineRevenue: sold, lineNet: net, marginAverage: margin, lineNetWithAverageCost: costed };
}

function result(rows: Row[], totals: Record<string, number> = {}): QueryResult {
  return { rows, totals, truncated: false };
}

test('hasFullCost: a margin, a cost base above zero and the whole net costed', () => {
  assert.equal(hasFullCost(product('a', 10, 4)), true);
  // Within the cents of the "parziale" mark.
  assert.equal(hasFullCost(product('a', 10, 4, 10, 9.996)), true);
  assert.equal(hasFullCost(product('a', 10, 4, 10, 9)), false);
  assert.equal(hasFullCost(product('a', 10, null)), false);
  assert.equal(hasFullCost(product('a', 10, 4, 10, 0)), false);
  assert.equal(hasFullCost({ product: 'a', marginAverage: 1, lineNetWithAverageCost: 5 }), false);
  assert.equal(hasFullCost({ product: 'a', marginAverage: 1, lineNet: 5 }), false);
  // the tolerance is the one of the "parziale" mark of the backoffice (`COVERAGE_TOLERANCE` of `stats-format.ts`)
  assert.equal(COVERAGE_TOLERANCE, 0.005);
});

test('figureOf reads a number and nothing else', () => {
  assert.equal(figureOf({ a: 1, b: '2', c: null }, 'a'), 1);
  assert.equal(figureOf({ a: 1, b: '2', c: null }, 'b'), null);
  assert.equal(figureOf({ a: 1, b: '2', c: null }, 'c'), null);
  assert.equal(figureOf({ a: 1 }, 'missing'), null);
});

test('pickFields copies only the fields of the list the row has', () => {
  assert.deepEqual(pickFields({ a: 1, b: undefined, c: 3 }, ['a', 'b', 'd']), { a: 1, b: undefined });
});

test('medianOf: the middle value, the mean of the two in the middle, or nothing', () => {
  assert.equal(medianOf([]), null);
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 2, 3]), 2.5);
});

test('a point for each product with a full cost, with its marginality, and the medians of both', () => {
  const margins = marginsOf(result([product('a', 100, 50), product('b', 60, 6), product('c', 30, 15)], { lineRevenue: 190 }));
  assert.deepEqual(
    margins.points.map((point) => [point.key['product'], point.revenue, point.margin, point.marginality]),
    [
      ['a', 100, 50, 0.5],
      ['b', 60, 6, 0.1],
      ['c', 30, 15, 0.5],
    ],
  );
  assert.equal(margins.medianRevenue, 60);
  assert.equal(margins.medianMarginality, 0.5);
  assert.deepEqual(
    margins.byMargin.map((position) => margins.points[position]?.key['product']),
    ['a', 'c', 'b'],
  );
  assert.equal(margins.excludedCount, 0);
  assert.equal(margins.excludedShare, 0);
  assert.equal(margins.truncated, false);
});

test('the products without a full cost are excluded with their share of the sold, the others row included', () => {
  const rows = [product('a', 100, 50), product('partial', 40, 4, 40, 10), product('none', 20, null), { product: '__others__', lineRevenue: 40 }];
  const margins = marginsOf(result(rows, { lineRevenue: 200 }));
  assert.equal(margins.points.length, 1);
  assert.equal(margins.excludedCount, 2);
  assert.equal(margins.excludedShare, 100 / 200);
  assert.equal(margins.truncated, true);
});

test('a product without a sold counts as 0', () => {
  const nameless: Row = { product: 'n', marginAverage: 1, lineNet: 5, lineNetWithAverageCost: 5 };
  const margins = marginsOf(result([nameless, { product: 'x' }], { lineRevenue: 10 }));
  assert.equal(margins.points[0]?.revenue, 0);
  assert.equal(margins.excludedShare, 0);
});

test('no share without a total, and nothing without products', () => {
  assert.equal(marginsOf(result([product('a', 10, null)])).excludedShare, null);
  const empty = marginsOf(result([], { lineRevenue: 0 }));
  assert.deepEqual(empty.points, []);
  assert.equal(empty.medianRevenue, null);
  assert.equal(empty.medianMarginality, null);
  assert.equal(empty.excludedCount, 0);
  assert.deepEqual(empty.toReview, []);
});

test('the products to review: the lowest marginalities among the best sellers, the lowest first', () => {
  // 60 products, sold 60 down to 1
  const rows = Array.from({ length: 60 }, (_, index) => {
    const sold = 60 - index;
    return product(`p${String(sold)}`, sold, sold * 0.5, sold * 1, sold);
  });
  // Make the margins differ from the sold: marginality = margin / costed net.
  const varied = rows.map((one, index) => ({ ...one, marginAverage: ((one['lineNetWithAverageCost'] as number) * (index % 7)) / 10 }));
  const margins = marginsOf(result(varied));
  assert.equal(margins.toReview.length, REVIEW_SIZE);
  // the best sellers only: every one is among the first fifty points
  assert.ok(margins.toReview.every((position) => position < REVIEW_POOL));
  const marginalities = margins.toReview.map((position) => margins.points[position]?.marginality as number);
  assert.deepEqual(
    marginalities,
    [...marginalities].sort((x, y) => x - y),
  );
  assert.equal(margins.points.slice(REVIEW_POOL).length, 10);
});

test('the positions keep the stable order of the page on ties', () => {
  // equal margins keep the order of the answer; equal marginalities among the best sellers too
  const margins = marginsOf(result([product('a', 30, 5, 10), product('b', 20, 5, 10), product('c', 10, 5, 10)], { lineRevenue: 60 }));
  assert.deepEqual(margins.byMargin, [0, 1, 2]);
  assert.deepEqual(margins.toReview, [0, 1, 2]);
});

test('the points carry only the id, the label, the name and the code of the product', () => {
  const margins = marginsOf(result([{ ...product('a', 10, 5), productLabel: 'A - a', operator: 'u1', customerLabel: 'Mario Rossi' }], { lineRevenue: 10 }));
  assert.deepEqual(margins.points[0]?.key, { product: 'a', productCode: 'a', productName: 'Product a', productLabel: 'A - a' });
});

test('the view reads one query by product sorted by the sold', () => {
  assert.deepEqual(MARGINS_VIEW.queries({}, false), [{ id: 'margins', measures: ['lineRevenue', 'lineNet', 'marginAverage', 'lineNetWithAverageCost'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  assert.deepEqual(MARGINS_VIEW.derive({ margins: result([product('a', 10, 5)], { lineRevenue: 10 }) }, {}, { period: { from: '2026-05-01', to: '2026-05-31' } }), marginsOf(result([product('a', 10, 5)], { lineRevenue: 10 })));
});
