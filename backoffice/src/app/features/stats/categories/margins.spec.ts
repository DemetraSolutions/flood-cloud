import { StatsResult, StatsRow } from '../stats.types';
import { marginsOf, medianOf, REVIEW_POOL, REVIEW_SIZE } from './margins';
import { figureOf, hasFullCost } from './product-cost';

function product(
  code: string,
  sold: number,
  margin: number | null,
  net = sold,
  costed = net,
): StatsRow {
  return {
    product: code,
    productCode: code,
    productName: `Product ${code}`,
    lineRevenue: sold,
    lineNet: net,
    marginAverage: margin,
    lineNetWithAverageCost: costed,
  };
}

function result(rows: StatsRow[], totals: Record<string, number | null> = {}): StatsResult {
  return { rows, totals, truncated: false };
}

describe('hasFullCost', () => {
  it('needs a margin, a cost base above zero and the whole net costed', () => {
    expect(hasFullCost(product('a', 10, 4))).toBe(true);
    // Within the cents of the "parziale" mark.
    expect(hasFullCost(product('a', 10, 4, 10, 9.996))).toBe(true);
    expect(hasFullCost(product('a', 10, 4, 10, 9))).toBe(false);
    expect(hasFullCost(product('a', 10, null))).toBe(false);
    expect(hasFullCost(product('a', 10, 4, 10, 0))).toBe(false);
    expect(hasFullCost({ product: 'a', marginAverage: 1, lineNetWithAverageCost: 5 })).toBe(false);
    expect(hasFullCost({ product: 'a', marginAverage: 1, lineNet: 5 })).toBe(false);
  });
});

describe('figureOf', () => {
  it('reads a number and nothing else', () => {
    expect(figureOf({ a: 1, b: '2', c: null }, 'a')).toBe(1);
    expect(figureOf({ a: 1, b: '2', c: null }, 'b')).toBeNull();
    expect(figureOf({ a: 1, b: '2', c: null }, 'c')).toBeNull();
    expect(figureOf({ a: 1 }, 'missing')).toBeNull();
  });
});

describe('medianOf', () => {
  it('is the middle value, the mean of the two in the middle, or nothing', () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 2, 3])).toBe(2.5);
  });
});

describe('marginsOf', () => {
  it('makes a point of each product with a full cost, with its marginality, and medians of both', () => {
    const model = marginsOf(
      result([product('a', 100, 50), product('b', 60, 6), product('c', 30, 15)], {
        lineRevenue: 190,
      }),
    );
    expect(
      model.points.map((point) => [
        point.row['product'],
        point.revenue,
        point.margin,
        point.marginality,
      ]),
    ).toEqual([
      ['a', 100, 50, 0.5],
      ['b', 60, 6, 0.1],
      ['c', 30, 15, 0.5],
    ]);
    expect(model.medianRevenue).toBe(60);
    expect(model.medianMarginality).toBe(0.5);
    expect(model.byMargin.map((point) => point.row['product'])).toEqual(['a', 'c', 'b']);
    expect(model.excludedCount).toBe(0);
    expect(model.excludedShare).toBe(0);
    expect(model.truncated).toBe(false);
  });

  it('counts the products without a full cost as excluded with their share of the sold, the others row included', () => {
    const rows = [
      product('a', 100, 50),
      product('partial', 40, 4, 40, 10),
      product('none', 20, null),
      { product: '__others__', lineRevenue: 40 } as StatsRow,
    ];
    const model = marginsOf(result(rows, { lineRevenue: 200 }));
    expect(model.points).toHaveLength(1);
    expect(model.excludedCount).toBe(2);
    expect(model.excludedShare).toBe(100 / 200);
    expect(model.truncated).toBe(true);
  });

  it('counts a product without a sold as 0', () => {
    const nameless: StatsRow = {
      product: 'n',
      marginAverage: 1,
      lineNet: 5,
      lineNetWithAverageCost: 5,
    };
    const model = marginsOf(result([nameless, { product: 'x' }], { lineRevenue: 10 }));
    expect(model.points[0]!.revenue).toBe(0);
    expect(model.excludedShare).toBe(0);
  });

  it('has no share without a total, and nothing without an answer', () => {
    expect(marginsOf(result([product('a', 10, null)])).excludedShare).toBeNull();
    const empty = marginsOf(undefined);
    expect(empty.points).toEqual([]);
    expect(empty.medianRevenue).toBeNull();
    expect(empty.medianMarginality).toBeNull();
    expect(empty.excludedCount).toBe(0);
  });

  it('reviews the lowest marginalities among the best sellers, the lowest first', () => {
    // 60 products, sold 60 down to 1: the marginality of the i-th is i/100, so the best sellers have the highest.
    const rows = Array.from({ length: 60 }, (_, index) => {
      const sold = 60 - index;
      return product(`p${sold}`, sold, sold * 0.5, sold * 1, sold);
    });
    // Make the margins differ from the sold: marginality = margin / costed net.
    const varied = rows.map((row, index) => ({
      ...row,
      marginAverage: ((row['lineNetWithAverageCost'] as number) * (index % 7)) / 10,
    }));
    const model = marginsOf(result(varied));
    expect(model.toReview).toHaveLength(REVIEW_SIZE);
    const pool = new Set(model.points.slice(0, REVIEW_POOL));
    for (const point of model.toReview) {
      expect(pool.has(point)).toBe(true);
    }
    const marginalities = model.toReview.map((point) => point.marginality);
    expect(marginalities).toEqual([...marginalities].sort((x, y) => x - y));
    // Nothing outside the pool is lower than the highest of the ten: the best sellers only.
    const outside = model.points.slice(REVIEW_POOL);
    expect(outside).toHaveLength(10);
    expect(model.toReview.every((point) => model.points.indexOf(point) < REVIEW_POOL)).toBe(true);
  });
});
