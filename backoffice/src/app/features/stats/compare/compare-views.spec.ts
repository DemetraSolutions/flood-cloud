import {
  BREAKDOWN_TABLES,
  COMPARE_QUERIES,
  compareLine,
  CompareResult,
  CompareRow,
  compareReport,
  dayChart,
  mergeHidden,
  sumComparisons,
  rankingOf,
  statsRowOf,
  trendOf,
} from './compare-views';
import { cmp } from '../../../../testing/compare';


const row = (key: string, a: number, b: number, extra: Partial<CompareRow> = {}): CompareRow => ({
  product: key,
  values: { lineRevenue: cmp(a, b) },
  presence: a === 0 ? 'b' : b === 0 ? 'a' : 'both',
  others: false,
  ...extra,
});

describe('COMPARE_QUERIES', () => {
  it('has the total, the days, the rankings and the breakdowns, within the ten queries of a request', () => {
    expect(COMPARE_QUERIES.map((query) => query.id)).toEqual([
      'total',
      'byDay',
      'products',
      'categories',
      'departments',
      'companies',
      'places',
      'operators',
    ]);
    expect(COMPARE_QUERIES.length).toBeLessThanOrEqual(10);
    expect(BREAKDOWN_TABLES.map((table) => table.dimension)).toEqual([
      'company',
      'place',
      'operator',
    ]);
  });
});

describe('statsRowOf', () => {
  it('keeps the texts, numbers, booleans and nulls of a row, and drops the measures', () => {
    expect(
      statsRowOf({
        product: 'p',
        productLabel: null,
        dayIndex: 3,
        others: false,
        values: {},
        presence: 'both',
      }),
    ).toEqual({ product: 'p', productLabel: null, dayIndex: 3, others: false, presence: 'both' });
  });
});

describe('rankingOf', () => {
  it('takes the ten best of A, with B beside, and the ten best of B that are not among them', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, index) =>
        row(`a${index}`, 100 - index, index === 0 ? 5 : 1),
      ),
      row('b1', 0, 90),
      row('b2', 0, 80),
      row('a11', 2, 85, { product: 'x' }),
    ];
    const result: CompareResult = {
      rows: [...rows, row('__others__', 7, 7, { others: true })],
      totals: {},
      truncated: { a: false, b: false },
    };
    const { top, onlyB } = rankingOf(result, 'product', 'lineRevenue');
    expect(top.map((r) => r['product'])).toEqual([
      'a0',
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
      'a6',
      'a7',
      'a8',
      'a9',
    ]);
    expect(top[0]!.values['lineRevenue']!.b).toBe(5);
    expect(onlyB.map((r) => r['product'])).toEqual(['b1', 'x', 'b2']);
  });

  it('has nothing in the second table when B has the same best as A', () => {
    const result: CompareResult = {
      rows: [row('p', 10, 10)],
      totals: {},
      truncated: { a: false, b: false },
    };
    expect(rankingOf(result, 'product', 'lineRevenue')).toMatchObject({ onlyB: [] });
  });
});

describe('dayChart', () => {
  const names = { a: 'A', b: 'B' };
  const days = (rows: Partial<CompareRow>[]): CompareResult => ({
    rows: rows.map((r) => ({
      values: { revenue: cmp(10, 20) },
      presence: 'both',
      others: false,
      ...r,
    })),
    totals: {},
    truncated: { a: false, b: false },
  });

  it('draws a series per side over the day numbers, empty where a period has no such day', () => {
    const chart = dayChart(
      days([
        { dayIndex: 1, dayA: '2026-10-01', dayB: '2026-11-01' },
        { dayIndex: 2, dayA: null, dayB: '2026-11-02' },
        { dayIndex: 3, dayA: '2026-10-03', dayB: null },
        { others: true },
      ]),
      'revenue',
      names,
    );
    expect(chart.categories).toEqual(['1', '2', '3']);
    expect(chart.series).toEqual([
      { name: 'A', values: [10, null, 10] },
      { name: 'B', values: [20, 20, null] },
    ]);
  });

  it('has nothing to draw without an answer', () => {
    expect(dayChart(undefined, 'revenue', names)).toEqual({
      categories: [],
      series: [
        { name: 'A', values: [] },
        { name: 'B', values: [] },
      ],
    });
  });
});

describe('compareLine', () => {
  const format = { value: (n: number) => `€${n}`, percent: (r: number) => `${r * 100}%` };

  it('writes the difference and the percentage with their sign, a rise being for the better', () => {
    const line = compareLine('Vini', cmp(100, 150), format);
    expect(line).toEqual({
      label: 'Vini',
      a: '€100',
      b: '€150',
      diff: { text: '+€50', trend: 'up', tone: 'good' },
      pct: { text: '+50%', trend: 'up', tone: 'good' },
    });
  });

  it('writes a fall as worse, and a rise of a refund as worse too', () => {
    expect(compareLine('x', cmp(100, 60), format).diff).toEqual({
      text: '−€40',
      trend: 'down',
      tone: 'bad',
    });
    expect(compareLine('x', cmp(100, 160), format, true).diff).toEqual({
      text: '+€60',
      trend: 'up',
      tone: 'bad',
    });
    expect(compareLine('x', cmp(100, 60), format, true).pct).toEqual({
      text: '−40%',
      trend: 'down',
      tone: 'good',
    });
  });

  it('writes no sign and no tone for no change, and a dash for a percentage with nothing to compare to', () => {
    expect(compareLine('x', cmp(5, 5), format).diff).toEqual({
      text: '€0',
      trend: 'flat',
      tone: 'none',
    });
    expect(compareLine('x', cmp(0, 5), format).pct).toEqual({
      text: '–',
      trend: 'flat',
      tone: 'none',
    });
  });
});

describe('trendOf', () => {
  it('has the direction of the sign', () => {
    expect([trendOf(1), trendOf(-1), trendOf(0), trendOf(null)]).toEqual([
      'up',
      'down',
      'flat',
      'flat',
    ]);
  });
});

describe('compareReport', () => {
  const report = compareReport({ t: (key) => key });

  it('has a section per query of the page, with the totals but for the first', () => {
    expect(report.title).toBe('STATS.COMPARE.TITLE');
    expect(report.sections.map((section) => [section.query, section.totals])).toEqual(
      COMPARE_QUERIES.map((query) => [query.id, query.id !== 'total']),
    );
  });

  it('names every hidden operator in the operator column, each id once and at most 100', () => {
    const ids = Array.from({ length: 105 }, (_, index) => `h${index}`);
    const column = compareReport({ t: (key) => key }, [...ids, 'h0']).sections.find(
      (section) => section.query === 'operators',
    )!.columns[0]!;
    expect(Object.keys(column.values!)).toHaveLength(100);
    expect(column.values!['h0']).toBe('STATS.OPERATOR.HIDDEN_ONE');
    expect(
      report.sections.find((s) => s.query === 'operators')!.columns[0]!.values,
    ).toBeUndefined();
  });

  it('names the dimension columns with the texts of the page for the values with none or without a name', () => {
    const column = (query: string, key: string) =>
      report.sections.find((s) => s.query === query)!.columns.find((c) => c.key === key)!;
    expect(column('categories', 'category')).toMatchObject({
      none: 'STATS.CATEGORY.NONE',
      unnamed: 'STATS.CATEGORY.DELETED',
    });
    expect(column('operators', 'operator')).toMatchObject({ none: 'STATS.OPERATOR.NONE' });
    expect(column('byDay', 'dayA')).toBeDefined();
    expect(column('products', 'productCode')).toBeDefined();
  });
});

describe('sumComparisons', () => {
  it('adds A and B in cents and recomputes the difference and the percentage from the sums', () => {
    expect(sumComparisons([cmp(0.1, 0.2), cmp(0.2, 0.4)])).toEqual({
      a: 0.3,
      b: 0.6,
      diff: 0.3,
      pct: 100,
    });
  });

  it('rounds the percentage half away from zero, for a rise and for a fall', () => {
    expect(sumComparisons([cmp(3, 4)]).pct).toBe(33.33);
    expect(sumComparisons([cmp(3, 2)]).pct).toBe(-33.33);
    expect(sumComparisons([cmp(8, 9)]).pct).toBe(12.5);
    expect(sumComparisons([cmp(200, 100.01)]).pct).toBe(-50);
  });

  it('divides by a negative A as the arithmetic says', () => {
    expect(sumComparisons([cmp(-10, -5)]).pct).toBe(-50);
  });

  it('has no percentage when A sums to 0', () => {
    expect(sumComparisons([cmp(0, 5), cmp(0, 1)])).toEqual({ a: 0, b: 6, diff: 6, pct: null });
  });
});

describe('mergeHidden', () => {
  const user = (id: string, a: number, b: number, extra: Partial<CompareRow> = {}): CompareRow => ({
    operator: id,
    values: { revenue: cmp(a, b) },
    presence: a === 0 ? 'b' : b === 0 ? 'a' : 'both',
    others: false,
    ...extra,
  });

  it('merges the hidden operators into one row where the first was, the others untouched', () => {
    const rows = [
      user('u1', 10, 20),
      user('h1', 0.1, 0, { operatorHidden: true }),
      user('u2', 5, 5),
      user('h2', 0.2, 0.3, { operatorHidden: true }),
      user('__others__', 1, 1, { others: true }),
    ];
    const merged = mergeHidden(rows, 'operator');
    expect(merged.map((row) => row['operator'])).toEqual(['u1', '__hidden__', 'u2', '__others__']);
    expect(merged[1]).toMatchObject({
      presence: 'both',
      others: false,
      values: { revenue: { a: 0.3, b: 0.3, diff: 0, pct: 0 } },
    });
  });

  it('is present on the sides that any of the merged operators is present on', () => {
    const presence = (...rows: CompareRow[]) => mergeHidden(rows, 'operator')[0]!.presence;
    expect(
      presence(
        user('h1', 1, 0, { operatorHidden: true }),
        user('h2', 2, 0, { operatorHidden: true }),
      ),
    ).toBe('a');
    expect(
      presence(
        user('h1', 0, 1, { operatorHidden: true }),
        user('h2', 0, 2, { operatorHidden: true }),
      ),
    ).toBe('b');
    expect(
      presence(
        user('h1', 1, 0, { operatorHidden: true }),
        user('h2', 0, 2, { operatorHidden: true }),
      ),
    ).toBe('both');
  });

  it('merges a single hidden operator too, so it is never named as a deleted user', () => {
    const merged = mergeHidden([user('h1', 4, 5, { operatorHidden: true })], 'operator');
    expect(merged).toHaveLength(1);
    expect(merged[0]!['operator']).toBe('__hidden__');
  });

  it('returns the rows as they are when none is hidden', () => {
    const rows = [user('u1', 1, 2)];
    expect(mergeHidden(rows, 'operator')).toEqual(rows);
  });
});
