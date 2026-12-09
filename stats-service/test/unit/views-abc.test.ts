import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { ABC_VIEW, abcClassOf, abcOf } from '../../src/views/abc.ts';
import type { AbcResult } from '../../src/views/abc.ts';

// The vectors of `backoffice/src/app/features/stats/categories/abc.spec.ts`, with the same inputs and the same expected outputs: the view is the page's code moved here.

type Row = Record<string, unknown>;

/** A row by product: sold, quantity and the bases of the margin when given. */
function row(code: string, figures: Record<string, number | null>): Row {
  return { product: code, productCode: code, productName: `Product ${code}`, ...figures };
}

function result(rows: Row[], totals: Record<string, number>, truncated = false): QueryResult {
  return { rows, totals, truncated };
}

const model = (value: AbcResult | null): AbcResult => {
  assert.ok(value !== null);
  return value;
};

/** Ten products of 10 each: the cumulative share of the i-th one is exactly i * 10%. */
const TEN = Array.from({ length: 10 }, (_, index) => row(`p${String(index)}`, { lineRevenue: 10 }));

test('abcClassOf: A while the share before the product is under 80%, B under 95%, C from there', () => {
  assert.equal(abcClassOf(0, 1000), 'A');
  assert.equal(abcClassOf(799, 1000), 'A');
  assert.equal(abcClassOf(800, 1000), 'B');
  assert.equal(abcClassOf(949, 1000), 'B');
  assert.equal(abcClassOf(950, 1000), 'C');
  assert.equal(abcClassOf(1000, 1000), 'C');
});

test('by revenue: the product that crosses 80% is in A, the one that starts exactly at 80% in B', () => {
  const abc = model(abcOf(result(TEN, { lineRevenue: 100 }), 'revenue'));
  assert.deepEqual(
    abc.lines.map((line) => line.class),
    ['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'B', 'B'],
  );
  assert.equal(abc.lines[7]?.cumulative, 0.8);
  assert.deepEqual(abc.classes.A, { count: 8, countShare: 0.8, valueShare: 0.8 });
  assert.equal(abc.classes.B.count, 2);
  assert.equal(abc.classes.C.count, 0);
  assert.equal(abc.measure, 'revenue');
  assert.equal(abc.valueMeasure, 'lineRevenue');
  assert.deepEqual(abc.limits, { a: 80, b: 95 });
});

test('by revenue: the product that starts exactly at 95% is in C', () => {
  const rows = [row('big', { lineRevenue: 95 }), row('mid', { lineRevenue: 4 }), row('small', { lineRevenue: 1 })];
  const abc = model(abcOf(result(rows, { lineRevenue: 100 }), 'revenue'));
  // big starts at 0 (A) and ends at 95%; mid starts at 95% exactly (C); small starts at 99% (C).
  assert.deepEqual(
    abc.lines.map((line) => line.class),
    ['A', 'C', 'C'],
  );
  assert.equal(abc.classes.A.valueShare, 0.95);
  assert.deepEqual(abc.classes.C, { count: 2, countShare: 2 / 3, valueShare: 0.05 });
});

test('by revenue: sorted by value, on the total of the answer and not the sum of the rows', () => {
  const rows = [row('b', { lineRevenue: 10 }), row('a', { lineRevenue: 30 })];
  const abc = model(abcOf(result(rows, { lineRevenue: 100 }), 'revenue'));
  assert.deepEqual(
    abc.lines.map((line) => line.key['product']),
    ['a', 'b'],
  );
  assert.equal(abc.lines[0]?.share, 0.3);
  assert.equal(abc.lines[1]?.cumulative, 0.4);
});

test('by revenue: the others row is summed to the class C and the answer is said cut', () => {
  const rows = [row('a', { lineRevenue: 90 }), { product: '__others__', lineRevenue: 10 }];
  const abc = model(abcOf(result(rows, { lineRevenue: 100 }, true), 'revenue'));
  assert.equal(abc.truncated, true);
  assert.deepEqual(
    abc.lines.map((line) => [line.others, line.class]),
    [
      [false, 'A'],
      [true, 'C'],
    ],
  );
  assert.equal(abc.lines[1]?.cumulative, 1);
  assert.deepEqual(abc.lines[1]?.key, { product: '__others__' });
  // One product is counted; the others are not counted one by one, but their sold is in the class.
  assert.deepEqual(abc.classes.C, { count: 0, countShare: 0, valueShare: 0.1 });
  assert.equal(abc.classes.A.countShare, 1);
});

test('by quantity: exact thousandths, three tenths are not 0.30000000000000004', () => {
  const rows = [row('a', { quantity: 0.1 }), row('b', { quantity: 0.2 }), row('c', { quantity: 0.7 })];
  const abc = model(abcOf(result(rows, { quantity: 1 }), 'quantity'));
  // c ends at 70%; b starts at 70% (A), ends at 90%; a starts at 90% (B).
  assert.deepEqual(
    abc.lines.map((line) => [line.key['product'], line.class]),
    [
      ['c', 'A'],
      ['b', 'A'],
      ['a', 'B'],
    ],
  );
  assert.equal(abc.valueMeasure, 'quantity');
});

test('nothing to class with a total of zero or less, or without the total of the measure', () => {
  assert.equal(abcOf(result([], { lineRevenue: 0 }), 'revenue'), null);
  assert.equal(abcOf(result([row('a', { lineRevenue: 0 })], { lineRevenue: 0 }), 'revenue'), null);
  // returns make the total negative: nothing to class either
  assert.equal(abcOf(result([row('a', { lineRevenue: -5 })], { lineRevenue: -5 }), 'revenue'), null);
  // the server always answers the total of the measure: the page fell back on the sum of the rows, the server has nothing to class
  assert.equal(abcOf(result([row('a', { lineRevenue: 3 })], {}), 'revenue'), null);
});

test('a row without the measure counts as 0', () => {
  const abc = model(abcOf(result([row('a', { lineRevenue: 5 }), row('b', {})], { lineRevenue: 5 }), 'revenue'));
  assert.equal(abc.lines[1]?.value, 0);
});

/** A product with a cost: the margin and the bases. */
function costed(code: string, margin: number, net: number, sold = net): Row {
  return row(code, { lineRevenue: sold, lineNet: net, marginAverage: margin, lineNetWithAverageCost: net });
}

test('by margin: only a full cost takes part, classed on the sum of their margins, the rest excluded with its share of the sold', () => {
  const rows = [
    costed('a', 85, 100, 100),
    costed('b', 15, 100, 100),
    // Partial cost: its margin is not comparable.
    row('c', { lineRevenue: 50, lineNet: 50, marginAverage: 5, lineNetWithAverageCost: 10 }),
    // No cost at all.
    row('d', { lineRevenue: 50, lineNet: 50, marginAverage: null, lineNetWithAverageCost: 0 }),
  ];
  const abc = model(abcOf(result(rows, { lineRevenue: 300, marginAverage: 105 }), 'margin'));
  assert.deepEqual(
    abc.lines.map((line) => [line.key['product'], line.class]),
    [
      ['a', 'A'],
      ['b', 'B'],
    ],
  );
  assert.equal(abc.lines[0]?.share, 0.85);
  assert.equal(abc.lines[1]?.cumulative, 1);
  assert.deepEqual(abc.excluded, { count: 2, revenueShare: 100 / 300 });
  assert.equal(abc.negatives, 0);
  assert.equal(abc.truncated, false);
  assert.equal(abc.valueMeasure, 'marginAverage');
});

test('by margin: the products with a negative margin are listed apart, with no class, share or cumulative', () => {
  const rows = [costed('a', 10, 20), costed('loss', -5, 10), costed('worse', -8, 10), costed('zero', 0, 10)];
  const abc = model(abcOf(result(rows, { lineRevenue: 40 }), 'margin'));
  assert.equal(abc.negatives, 2);
  assert.deepEqual(
    abc.lines.map((line) => line.key['product']),
    ['a', 'zero', 'worse', 'loss'],
  );
  assert.equal(abc.lines[1]?.class, 'C');
  assert.deepEqual(abc.lines[2], { key: { product: 'worse', productCode: 'worse', productName: 'Product worse' }, value: -8, share: null, cumulative: null, class: null, others: false });
  assert.equal(abc.classes.A.count + abc.classes.B.count + abc.classes.C.count, 2);
});

test('by margin: the others row goes to the class C when its cost is full and its margin is not negative', () => {
  const rows = [costed('a', 90, 100), { ...costed('x', 10, 50), product: '__others__' }];
  const abc = model(abcOf(result(rows, { lineRevenue: 150 }, true), 'margin'));
  assert.equal(abc.truncated, true);
  assert.deepEqual([abc.lines[1]?.others, abc.lines[1]?.class, abc.lines[1]?.cumulative], [true, 'C', 1]);
  assert.deepEqual(abc.excluded, { count: 0, revenueShare: 0 });
});

test('by margin: the others row is left out, with its sold, when its cost is partial or its margin negative', () => {
  const partial: Row = { product: '__others__', lineRevenue: 30, lineNet: 30, marginAverage: 3, lineNetWithAverageCost: 5 };
  const abc = model(abcOf(result([costed('a', 90, 100), partial], { lineRevenue: 130 }, true), 'margin'));
  assert.equal(abc.lines.length, 1);
  assert.equal(abc.truncated, true);
  assert.deepEqual(abc.excluded, { count: 0, revenueShare: 30 / 130 });
  const negative = { ...costed('x', -4, 30), product: '__others__' };
  const other = model(abcOf(result([costed('a', 90, 100), negative], { lineRevenue: 130 }, true), 'margin'));
  assert.equal(other.lines.length, 1);
  assert.equal(other.excluded?.revenueShare, 30 / 130);
});

test('by margin: a product without a sold is 0 of the excluded; with only the others row no product is counted', () => {
  const rows = [costed('a', 10, 10), { product: 'nameless' }];
  assert.deepEqual(model(abcOf(result(rows, { lineRevenue: 10 }), 'margin')).excluded, { count: 1, revenueShare: 0 });
  const onlyOthers = model(abcOf(result([{ product: '__others__', lineRevenue: 8 }], { lineRevenue: 8 }, true), 'revenue'));
  assert.deepEqual(onlyOthers.classes.C, { count: 0, countShare: 0, valueShare: 1 });
  assert.equal(onlyOthers.classes.A.countShare, 0);
});

test('by margin: no share of the sold without a total, nothing to class when no margin is positive', () => {
  const abc = model(abcOf(result([costed('a', 10, 10), row('b', { lineRevenue: 4 })], {}), 'margin'));
  assert.deepEqual(abc.excluded, { count: 1, revenueShare: null });
  assert.equal(abcOf(result([costed('loss', -5, 10)], { lineRevenue: 10 }), 'margin'), null);
});

test('edge cases: the cumulative reaches 80% and 95% exactly on whole thousandths, with sold that are not round', () => {
  // 0.8 of 12.34 is 9.872: the first product ends exactly there, so the second starts at 80% exactly (B); 95% of 12.34 is 11.723
  const rows = [row('a', { lineRevenue: 9.872 }), row('b', { lineRevenue: 1.851 }), row('c', { lineRevenue: 0.617 })];
  const abc = model(abcOf(result(rows, { lineRevenue: 12.34 }), 'revenue'));
  assert.deepEqual(
    abc.lines.map((line) => line.class),
    ['A', 'B', 'C'],
  );
  assert.equal(abc.lines[2]?.cumulative, 1);
  // a thousandth less and the second product would still start in A
  const before = model(abcOf(result([row('a', { lineRevenue: 9.871 }), row('b', { lineRevenue: 2.469 })], { lineRevenue: 12.34 }), 'revenue'));
  assert.deepEqual(
    before.lines.map((line) => line.class),
    ['A', 'A'],
  );
});

test('the lines carry only the id, the label, the name and the code of the product: never another field of the row', () => {
  const rows = [{ product: 'p', productLabel: 'P - Pizza', productName: 'Pizza', productCode: 'P', lineRevenue: 10, customer: 'c1', customerLabel: 'Mario Rossi', secret: 'x' }];
  const abc = model(abcOf(result(rows, { lineRevenue: 10 }), 'revenue'));
  assert.deepEqual(abc.lines[0]?.key, { product: 'p', productLabel: 'P - Pizza', productName: 'Pizza', productCode: 'P' });
});

test('the view reads one query by product sorted by the measure, with the bases of the cost for the margin', () => {
  assert.deepEqual(ABC_VIEW.queries({ measure: 'revenue' }, false), [{ id: 'abc', measures: ['lineRevenue'], dimensions: ['product'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  assert.deepEqual(ABC_VIEW.queries({ measure: 'quantity' }, false), [{ id: 'abc', measures: ['quantity'], dimensions: ['product'], limit: 1000, sort: { measure: 'quantity', direction: 'desc' } }]);
  assert.deepEqual(ABC_VIEW.queries({ measure: 'margin' }, false), [{ id: 'abc', measures: ['marginAverage', 'lineNet', 'lineNetWithAverageCost', 'lineRevenue'], dimensions: ['product'], limit: 1000, sort: { measure: 'marginAverage', direction: 'desc' } }]);
  assert.deepEqual(ABC_VIEW.derive({ abc: result(TEN, { lineRevenue: 100 }) }, { measure: 'revenue' }, { period: { from: '2026-05-01', to: '2026-05-31' } }), abcOf(result(TEN, { lineRevenue: 100 }), 'revenue'));
});
