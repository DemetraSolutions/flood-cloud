import { StatsResult, StatsRow } from '../stats.types';
import { abcClassOf, abcOf } from './abc';

/** A row by product: sold, quantity and the bases of the margin when given. */
function row(code: string, figures: Record<string, number | null>): StatsRow {
  return { product: code, productCode: code, productName: `Product ${code}`, ...figures };
}

function result(
  rows: StatsRow[],
  totals: Record<string, number | null>,
  truncated = false,
): StatsResult {
  return { rows, totals, truncated };
}

/** Ten products of 10 each: the cumulative share of the i-th one is exactly i * 10%. */
const TEN = Array.from({ length: 10 }, (_, index) => row(`p${index}`, { lineRevenue: 10 }));

describe('abcClassOf', () => {
  it('is A while the share before the product is under 80%, B under 95%, C from there', () => {
    expect(abcClassOf(0, 1000)).toBe('A');
    expect(abcClassOf(799, 1000)).toBe('A');
    expect(abcClassOf(800, 1000)).toBe('B');
    expect(abcClassOf(949, 1000)).toBe('B');
    expect(abcClassOf(950, 1000)).toBe('C');
    expect(abcClassOf(1000, 1000)).toBe('C');
  });
});

describe('abcOf by revenue', () => {
  it('puts the product that crosses 80% in A and the one that starts exactly at 80% in B', () => {
    const model = abcOf(result(TEN, { lineRevenue: 100 }), 'revenue')!;
    expect(model.lines.map((line) => line.abcClass)).toEqual([
      'A',
      'A',
      'A',
      'A',
      'A',
      'A',
      'A',
      'A', // starts at 0..70%: the 8th ends exactly at 80%
      'B', // starts exactly at 80%
      'B', // starts at 90%
    ]);
    expect(model.lines[7]!.cumulative).toBeCloseTo(0.8, 12);
    expect(model.classes.A).toEqual({ count: 8, countShare: 0.8, valueShare: 0.8 });
    expect(model.classes.B.count).toBe(2);
    expect(model.classes.C.count).toBe(0);
  });

  it('puts the product that starts exactly at 95% in C', () => {
    const rows = [
      row('big', { lineRevenue: 95 }),
      row('mid', { lineRevenue: 4 }),
      row('small', { lineRevenue: 1 }),
    ];
    const model = abcOf(result(rows, { lineRevenue: 100 }), 'revenue')!;
    // big starts at 0 (A) and ends at 95%; mid starts at 95% exactly (C); small starts at 99% (C).
    expect(model.lines.map((line) => line.abcClass)).toEqual(['A', 'C', 'C']);
    expect(model.classes.A.valueShare).toBe(0.95);
    expect(model.classes.C).toEqual({ count: 2, countShare: 2 / 3, valueShare: 0.05 });
  });

  it('sorts by value and takes the total of the answer, not the sum of the rows', () => {
    const rows = [row('b', { lineRevenue: 10 }), row('a', { lineRevenue: 30 })];
    const model = abcOf(result(rows, { lineRevenue: 100 }), 'revenue')!;
    expect(model.lines.map((line) => line.row['product'])).toEqual(['a', 'b']);
    expect(model.lines[0]!.share).toBe(0.3);
    expect(model.lines[1]!.cumulative).toBe(0.4);
  });

  it('falls back to the sum of the rows when the answer has no total', () => {
    const model = abcOf(result([row('a', { lineRevenue: 3 })], {}), 'revenue')!;
    expect(model.lines[0]!.share).toBe(1);
  });

  it('sums the others row to the class C and says the answer was cut', () => {
    const rows = [
      row('a', { lineRevenue: 90 }),
      { product: '__others__', lineRevenue: 10 } as StatsRow,
    ];
    const model = abcOf(result(rows, { lineRevenue: 100 }, true), 'revenue')!;
    expect(model.truncated).toBe(true);
    expect(model.lines.map((line) => [line.others, line.abcClass])).toEqual([
      [false, 'A'],
      [true, 'C'],
    ]);
    expect(model.lines[1]!.cumulative).toBe(1);
    // One product is counted; the others are not counted one by one, but their sold is in the class.
    expect(model.classes.C).toEqual({ count: 0, countShare: 0, valueShare: 0.1 });
    expect(model.classes.A.countShare).toBe(1);
  });

  it('works on exact thousandths: three tenths are not 0.30000000000000004', () => {
    const rows = [
      row('a', { quantity: 0.1 }),
      row('b', { quantity: 0.2 }),
      row('c', { quantity: 0.7 }),
    ];
    const model = abcOf(result(rows, { quantity: 1 }), 'quantity')!;
    // c ends at 70%; b starts at 70% (A), ends at 90%; a starts at 90% (B).
    expect(model.lines.map((line) => [line.row['product'], line.abcClass])).toEqual([
      ['c', 'A'],
      ['b', 'A'],
      ['a', 'B'],
    ]);
  });

  it('has nothing to class without rows or with a total of zero', () => {
    expect(abcOf(undefined, 'revenue')).toBeNull();
    expect(abcOf(result([], { lineRevenue: 0 }), 'revenue')).toBeNull();
    expect(abcOf(result([row('a', { lineRevenue: 0 })], { lineRevenue: 0 }), 'revenue')).toBeNull();
  });

  it('takes the sum of the rows as the total, the others row included, when the answer has none', () => {
    const rows = [
      row('a', { lineRevenue: 90 }),
      { product: '__others__', lineRevenue: 10 } as StatsRow,
    ];
    const model = abcOf(result(rows, {}, true), 'revenue')!;
    expect(model.lines[0]!.share).toBe(0.9);
    expect(model.lines[1]!.cumulative).toBe(1);
  });

  it('counts a row without the measure as 0', () => {
    const model = abcOf(
      result([row('a', { lineRevenue: 5 }), row('b', {})], { lineRevenue: 5 }),
      'revenue',
    )!;
    expect(model.lines[1]!.value).toBe(0);
  });
});

/** A product with a cost: the margin and the bases. */
function costed(code: string, margin: number, net: number, sold = net) {
  return row(code, {
    lineRevenue: sold,
    lineNet: net,
    marginAverage: margin,
    lineNetWithAverageCost: net,
  });
}

describe('abcOf by margin', () => {
  it('takes part only with a full cost, classes on the sum of their margins and counts the rest as excluded with its share of the sold', () => {
    const rows = [
      costed('a', 85, 100, 100),
      costed('b', 15, 100, 100),
      // Partial cost: its margin is not comparable.
      row('c', { lineRevenue: 50, lineNet: 50, marginAverage: 5, lineNetWithAverageCost: 10 }),
      // No cost at all.
      row('d', { lineRevenue: 50, lineNet: 50, marginAverage: null, lineNetWithAverageCost: 0 }),
    ];
    const model = abcOf(result(rows, { lineRevenue: 300, marginAverage: 105 }), 'margin')!;
    expect(model.lines.map((line) => [line.row['product'], line.abcClass])).toEqual([
      ['a', 'A'],
      ['b', 'B'],
    ]);
    expect(model.lines[0]!.share).toBe(0.85);
    expect(model.lines[1]!.cumulative).toBe(1);
    expect(model.excluded).toEqual({ count: 2, revenueShare: 100 / 300 });
    expect(model.negatives).toBe(0);
    expect(model.truncated).toBe(false);
  });

  it('lists the products with a negative margin apart, with no class, share or cumulative', () => {
    const rows = [
      costed('a', 10, 20),
      costed('loss', -5, 10),
      costed('worse', -8, 10),
      costed('zero', 0, 10),
    ];
    const model = abcOf(result(rows, { lineRevenue: 40 }), 'margin')!;
    expect(model.negatives).toBe(2);
    expect(model.lines.map((line) => line.row['product'])).toEqual(['a', 'zero', 'worse', 'loss']);
    const [, zero, worse] = model.lines;
    expect(zero!.abcClass).toBe('C');
    expect(worse).toMatchObject({ abcClass: null, share: null, cumulative: null, value: -8 });
    expect(model.classes.A.count + model.classes.B.count + model.classes.C.count).toBe(2);
  });

  it('adds the others row to the class C when its cost is full and its margin is not negative', () => {
    const rows = [
      costed('a', 90, 100),
      { ...costed('x', 10, 50), product: '__others__' } as StatsRow,
    ];
    const model = abcOf(result(rows, { lineRevenue: 150 }, true), 'margin')!;
    expect(model.truncated).toBe(true);
    expect(model.lines[1]).toMatchObject({ others: true, abcClass: 'C', cumulative: 1 });
    expect(model.excluded).toEqual({ count: 0, revenueShare: 0 });
  });

  it('leaves the others row out, with its sold, when its cost is partial or its margin negative', () => {
    const partial: StatsRow = {
      product: '__others__',
      lineRevenue: 30,
      lineNet: 30,
      marginAverage: 3,
      lineNetWithAverageCost: 5,
    };
    const model = abcOf(
      result([costed('a', 90, 100), partial], { lineRevenue: 130 }, true),
      'margin',
    )!;
    expect(model.lines).toHaveLength(1);
    expect(model.truncated).toBe(true);
    expect(model.excluded).toEqual({ count: 0, revenueShare: 30 / 130 });
    const negative = { ...costed('x', -4, 30), product: '__others__' } as StatsRow;
    const other = abcOf(
      result([costed('a', 90, 100), negative], { lineRevenue: 130 }, true),
      'margin',
    )!;
    expect(other.lines).toHaveLength(1);
    expect(other.excluded!.revenueShare).toBe(30 / 130);
  });

  it('counts a product without a sold as 0 of the excluded, and has no product to count with only the others row', () => {
    const rows = [costed('a', 10, 10), { product: 'nameless' } as StatsRow];
    expect(abcOf(result(rows, { lineRevenue: 10 }), 'margin')!.excluded).toEqual({
      count: 1,
      revenueShare: 0,
    });
    const onlyOthers = abcOf(
      result([{ product: '__others__', lineRevenue: 8 } as StatsRow], { lineRevenue: 8 }, true),
      'revenue',
    )!;
    expect(onlyOthers.classes.C).toEqual({ count: 0, countShare: 0, valueShare: 1 });
    expect(onlyOthers.classes.A.countShare).toBe(0);
  });

  it('has no share of the sold when the answer has no total, and nothing to class when no margin is positive', () => {
    const model = abcOf(result([costed('a', 10, 10), row('b', { lineRevenue: 4 })], {}), 'margin')!;
    expect(model.excluded).toEqual({ count: 1, revenueShare: null });
    expect(abcOf(result([costed('loss', -5, 10)], { lineRevenue: 10 }), 'margin')).toBeNull();
  });
});
