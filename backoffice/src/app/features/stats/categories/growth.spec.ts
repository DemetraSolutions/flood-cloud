import { compareRow } from '../../../../testing/stats';
import { ComparedQuery } from '../stats-compare';
import { diffOf, GROWTH_SIZE, growthOf } from './growth';

function query(
  rows: ReturnType<typeof compareRow>[],
  truncated = { a: false, b: false },
): ComparedQuery {
  return { rows, all: rows, totals: {}, truncated };
}

const product = (code: string, a: number, b: number, presence: 'both' | 'a' | 'b' = 'both') =>
  compareRow({ product: code }, { lineRevenue: [a, b] }, presence);

describe('growthOf', () => {
  it('ranks the products that grew by the difference in currency, the largest first, and the ones that fell the other way round', () => {
    const model = growthOf(
      query([
        product('small-up', 10, 12),
        product('big-up', 10, 100),
        product('flat', 10, 10),
        product('small-down', 50, 40),
        product('big-down', 80, 5),
      ]),
    );
    expect(model.growth.map((row) => row['product'])).toEqual(['big-up', 'small-up']);
    expect(model.decline.map((row) => row['product'])).toEqual(['big-down', 'small-down']);
    expect(model.truncated).toBe(false);
  });

  it('ranks by the difference, not by the percentage', () => {
    const model = growthOf(query([product('pct', 1, 5), product('euro', 100, 130)]));
    expect(model.growth.map((row) => row['product'])).toEqual(['euro', 'pct']);
  });

  it('includes the products that sold only in the reference period in the decline, and the new ones in the growth', () => {
    const model = growthOf(query([product('gone', 30, 0, 'a'), product('new', 0, 7, 'b')]));
    expect(model.decline.map((row) => [row['product'], row.presence])).toEqual([['gone', 'a']]);
    expect(model.growth.map((row) => [row['product'], row.presence])).toEqual([['new', 'b']]);
  });

  it('keeps ten of each side and leaves the others rows out', () => {
    const rows = Array.from({ length: 12 }, (_, index) => product(`up${index}`, 0, index + 1));
    const others = compareRow({ product: '__others__' }, { lineRevenue: [0, 999] }, 'b', true);
    const model = growthOf(query([...rows, others]));
    expect(model.growth).toHaveLength(GROWTH_SIZE);
    expect(model.growth[0]!['product']).toBe('up11');
  });

  it('says the ranking is cut when a side was', () => {
    expect(growthOf(query([], { a: true, b: false })).truncated).toBe(true);
    expect(growthOf(query([], { a: false, b: true })).truncated).toBe(true);
  });

  it('is empty without a comparison', () => {
    expect(growthOf(undefined)).toEqual({ growth: [], decline: [], truncated: false });
  });
});

describe('diffOf', () => {
  it('is the difference of the sold, 0 for a row without it', () => {
    expect(diffOf(product('a', 3, 10))).toBe(7);
    expect(diffOf(compareRow({ product: 'a' }, {}))).toBe(0);
  });
});
