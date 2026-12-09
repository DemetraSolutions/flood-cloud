import { compareAnswer, compareResult, compareRow, comparison } from '../../../testing/stats';
import {
  ChangeTexts,
  changeOf,
  compareRequestOf,
  comparedAnswer,
  glyphOf,
  isCompareResponse,
  liftedQueries,
  comparisonOf,
  MAX_ROWS,
  sideAOf,
  statsChangeOf,
  sumRows,
} from './stats-compare';
import { StatsQuery } from './stats.types';

const TEXTS: ChangeTexts = {
  percent: (ratio) => `${Math.round(ratio * 1000) / 10}%`,
  added: 'nuovo',
  unknown: 'n.d.',
};

describe('compareRequestOf', () => {
  const queries: StatsQuery[] = [{ id: 'q', measures: ['revenue'] }];

  it('puts the reference on side A in place of the days and keeps the rest of the perimeter', () => {
    const body = {
      from: '2026-11-01',
      to: '2026-11-10',
      fromTime: '08:00',
      toTime: '12:00',
      places: ['p1'],
      filters: { tgm: true as const },
    };
    expect(compareRequestOf(body, 'previousYear', queries)).toEqual({
      a: {
        reference: 'previousYear',
        fromTime: '08:00',
        toTime: '12:00',
        places: ['p1'],
        filters: { tgm: true },
      },
      b: body,
      queries,
    });
  });

  it('has only the reference on side A when B has nothing else but a period', () => {
    expect(compareRequestOf({ period: 'today' }, 'previous', queries)).toEqual({
      a: { reference: 'previous' },
      b: { period: 'today' },
      queries,
    });
  });
});

describe('liftedQueries', () => {
  it('reads the queries with a limit whole and leaves the others as they are', () => {
    const top: StatsQuery = { id: 'top', measures: ['revenue'], limit: 10 };
    const wide: StatsQuery = { id: 'wide', measures: ['revenue'], limit: MAX_ROWS };
    const plain: StatsQuery = { id: 'plain', measures: ['revenue'] };
    const lifted = liftedQueries([top, wide, plain]);
    expect(lifted).toEqual([{ ...top, limit: MAX_ROWS }, wide, plain]);
    expect(lifted[1]).toBe(wide);
    expect(lifted[2]).toBe(plain);
  });
});

describe('isCompareResponse', () => {
  it('tells a comparison (side A and B) from a plain answer', () => {
    expect(isCompareResponse(compareAnswer({}))).toBe(true);
    const plain = { ...compareAnswer({}), meta: compareAnswer({}).meta.b };
    expect(isCompareResponse(plain as never)).toBe(false);
  });
});

describe('comparedAnswer', () => {
  it('reads side B as a plain answer and keeps the comparison row for row', () => {
    const query: StatsQuery = {
      id: 'q',
      measures: ['revenue', 'salesCount'],
      dimensions: ['place'],
    };
    const answer = compareAnswer({
      q: compareResult(
        [
          compareRow({ place: 'p1', placeLabel: 'Uno' }, { revenue: [10, 5], salesCount: [2, 1] }),
          compareRow({ place: 'p2', placeLabel: 'Due' }, { revenue: [1, 30], salesCount: [1, 3] }),
          compareRow({ place: 'p3' }, { revenue: [7, 0], salesCount: [1, 0] }, 'a'),
          compareRow({ place: 'p4' }, { revenue: [0, 8], salesCount: [0, 2] }, 'b'),
        ],
        { revenue: [18, 43], salesCount: [4, 6] },
      ),
    });
    const read = comparedAnswer(answer, [query]);
    expect(read.meta).toBe(answer.meta.b);
    // The first measure descending by B; the row only A has is not in the plain answer.
    expect(read.results['q']).toEqual({
      rows: [
        { place: 'p2', placeLabel: 'Due', revenue: 30, salesCount: 3 },
        { place: 'p4', revenue: 8, salesCount: 2 },
        { place: 'p1', placeLabel: 'Uno', revenue: 5, salesCount: 1 },
      ],
      totals: { revenue: 43, salesCount: 6 },
      truncated: false,
    });
    const compared = read.comparison.queries['q']!;
    expect(compared.rows.map((row) => row['place'])).toEqual(['p2', 'p4', 'p1']);
    expect(compared.all).toHaveLength(4);
    expect(compared.totals['revenue']).toEqual(comparison(18, 43));
    expect(read.comparison.a).toBe(answer.meta.a);
    expect(read.comparison.b).toBe(answer.meta.b);
  });

  it('skips a query the server did not answer and has null for a measure it left out', () => {
    const queries: StatsQuery[] = [
      { id: 'missing', measures: ['revenue'] },
      { id: 'thin', measures: ['revenue', 'salesCount'], dimensions: ['place'] },
    ];
    const answer = compareAnswer({
      thin: compareResult([compareRow({ place: 'p1' }, { revenue: [1, 2] })], {
        revenue: [1, 2],
      }),
    });
    const read = comparedAnswer(answer, queries);
    expect(Object.keys(read.results)).toEqual(['thin']);
    expect(read.results['thin']).toEqual({
      rows: [{ place: 'p1', revenue: 2, salesCount: null }],
      totals: { revenue: 2, salesCount: null },
      truncated: false,
    });
  });

  it('orders by the sort of the query on the values of B, in both directions', () => {
    const rows = [
      compareRow({ place: 'a' }, { revenue: [1, 20] }),
      compareRow({ place: 'b' }, { revenue: [9, 5] }),
      compareRow({ place: 'c' }, { revenue: [3, 10] }),
    ];
    const answer = compareAnswer({ q: compareResult(rows, { revenue: [13, 35] }) });
    const sorted = (direction: 'asc' | 'desc') =>
      comparedAnswer(answer, [
        {
          id: 'q',
          measures: ['revenue'],
          dimensions: ['place'],
          sort: { measure: 'revenue', direction },
        },
      ]).results['q']!.rows.map((row) => row['place']);
    expect(sorted('desc')).toEqual(['a', 'c', 'b']);
    expect(sorted('asc')).toEqual(['b', 'c', 'a']);
  });

  it('keeps the "others" row last, with the rows it sums up', () => {
    const answer = compareAnswer({
      q: compareResult(
        [
          compareRow({ place: 'a' }, { revenue: [1, 2] }),
          compareRow({ place: 'b' }, { revenue: [1, 20] }),
          compareRow({ place: '__others__' }, { revenue: [5, 50] }, 'both', true),
        ],
        { revenue: [7, 72] },
        { a: true, b: true },
      ),
    });
    const read = comparedAnswer(answer, [
      { id: 'q', measures: ['revenue'], dimensions: ['place'] },
    ]);
    expect(read.results['q']!.rows.map((row) => row['place'])).toEqual(['b', 'a', '__others__']);
    expect(read.results['q']!.truncated).toBe(true);
  });

  it('cuts a ranking to its limit after sorting by B, without the "others" row', () => {
    const answer = compareAnswer({
      q: compareResult(
        [
          compareRow({ product: 'a' }, { lineRevenue: [100, 1] }),
          compareRow({ product: 'b' }, { lineRevenue: [1, 50] }, 'both'),
          compareRow({ product: 'c' }, { lineRevenue: [0, 30] }, 'b'),
          compareRow({ product: 'd' }, { lineRevenue: [5, 40] }),
        ],
        { lineRevenue: [106, 121] },
      ),
    });
    const read = comparedAnswer(answer, [
      {
        id: 'q',
        measures: ['lineRevenue'],
        dimensions: ['product'],
        limit: 2,
        sort: { measure: 'lineRevenue', direction: 'desc' },
      },
    ]);
    expect(read.results['q']!.rows).toEqual([
      { product: 'b', lineRevenue: 50 },
      { product: 'd', lineRevenue: 40 },
    ]);
    // More rows than the limit: the answer is cut, and the totals still are over every row.
    expect(read.results['q']!.truncated).toBe(true);
    expect(read.results['q']!.totals).toEqual({ lineRevenue: 121 });
    expect(read.comparison.queries['q']!.rows.map((row) => row['product'])).toEqual(['b', 'd']);
  });

  it('does not say a ranking is cut when it has no more rows than its limit', () => {
    const answer = compareAnswer({
      q: compareResult([compareRow({ product: 'a' }, { lineRevenue: [1, 2] })], {
        lineRevenue: [1, 2],
      }),
    });
    const read = comparedAnswer(answer, [
      { id: 'q', measures: ['lineRevenue'], dimensions: ['product'], limit: 10 },
    ]);
    expect(read.results['q']!.truncated).toBe(false);
  });

  it('says a ranking is cut when the server cut side B', () => {
    const answer = compareAnswer({
      q: compareResult(
        [compareRow({ product: 'a' }, { lineRevenue: [1, 2] })],
        {},
        { a: false, b: true },
      ),
    });
    const read = comparedAnswer(answer, [
      { id: 'q', measures: ['lineRevenue'], dimensions: ['product'], limit: 10 },
    ]);
    expect(read.results['q']!.truncated).toBe(true);
  });

  describe('a series by time', () => {
    it.each(['day', 'week', 'month'] as const)(
      'takes the %s of B and orders the rows by their position',
      (dimension) => {
        const answer = compareAnswer({
          q: compareResult(
            [
              compareRow(
                { [`${dimension}Index`]: 2, [`${dimension}A`]: 'a2', [`${dimension}B`]: 'b2' },
                { revenue: [1, 1] },
              ),
              compareRow(
                { [`${dimension}Index`]: 1, [`${dimension}A`]: 'a1', [`${dimension}B`]: 'b1' },
                { revenue: [2, 2] },
              ),
              compareRow(
                { [`${dimension}Index`]: 3, [`${dimension}A`]: 'a3', [`${dimension}B`]: null },
                { revenue: [3, 0] },
                'a',
              ),
              compareRow(
                { [`${dimension}Index`]: 4, [`${dimension}A`]: null, [`${dimension}B`]: 'b4' },
                { revenue: [0, 4] },
                'b',
              ),
            ],
            { revenue: [6, 7] },
          ),
        });
        const read = comparedAnswer(answer, [
          { id: 'q', measures: ['revenue'], dimensions: [dimension] },
        ]);
        expect(read.results['q']!.rows).toEqual([
          { [dimension]: 'b1', revenue: 2 },
          { [dimension]: 'b2', revenue: 1 },
          { [dimension]: 'b4', revenue: 4 },
        ]);
      },
    );

    it('has null for a calendar value the row does not carry', () => {
      const answer = compareAnswer({
        q: compareResult([compareRow({ dayIndex: 1 }, { revenue: [1, 1] })]),
      });
      const read = comparedAnswer(answer, [
        { id: 'q', measures: ['revenue'], dimensions: ['day'] },
      ]);
      expect(read.results['q']!.rows).toEqual([{ day: null, revenue: 1 }]);
    });

    it.each(['hour', 'weekday'] as const)('orders by the number of the %s', (dimension) => {
      const answer = compareAnswer({
        q: compareResult([
          compareRow({ [dimension]: 10 }, { revenue: [1, 100] }),
          compareRow({ [dimension]: 2 }, { revenue: [1, 1] }),
          compareRow({ [dimension]: 5 }, { revenue: [1, 50] }, 'b'),
        ]),
      });
      const read = comparedAnswer(answer, [
        { id: 'q', measures: ['revenue'], dimensions: [dimension] },
      ]);
      expect(read.results['q']!.rows.map((row) => row[dimension])).toEqual([2, 5, 10]);
    });

    it('keeps the order of the server for the time slots', () => {
      const answer = compareAnswer({
        q: compareResult([
          compareRow({ timeSlot: 'Pranzo' }, { revenue: [1, 1] }),
          compareRow({ timeSlot: 'Cena' }, { revenue: [1, 100] }),
        ]),
      });
      const read = comparedAnswer(answer, [
        { id: 'q', measures: ['revenue'], dimensions: ['timeSlot'] },
      ]);
      expect(read.results['q']!.rows.map((row) => row['timeSlot'])).toEqual(['Pranzo', 'Cena']);
    });
  });
});

describe('changeOf', () => {
  it('writes the percentage of the server with its sign, and marks a rise of a refund as for the worse', () => {
    expect(changeOf(comparison(100, 112.3), 'both', false, 'revenue', TEXTS)).toEqual({
      text: '+12.3%',
      trend: 'up',
      tone: 'good',
    });
    expect(changeOf(comparison(100, 90), 'both', false, 'revenue', TEXTS)).toMatchObject({
      text: '−10%',
      trend: 'down',
      tone: 'bad',
    });
    expect(changeOf(comparison(100, 120), 'both', false, 'refundAmount', TEXTS)).toMatchObject({
      trend: 'up',
      tone: 'bad',
    });
    expect(changeOf(comparison(100, 80), 'both', false, 'discount', TEXTS)).toMatchObject({
      trend: 'down',
      tone: 'good',
    });
    expect(changeOf(comparison(100, 100), 'both', false, 'revenue', TEXTS)).toEqual({
      text: '0%',
      trend: 'flat',
      tone: 'none',
    });
  });

  it('says "nuovo" when the reference is 0, and nothing when both sides are', () => {
    expect(changeOf(comparison(0, 5), 'both', false, 'revenue', TEXTS).text).toBe('nuovo');
    expect(changeOf(comparison(0, 0), 'both', false, 'revenue', TEXTS).text).toBe('–');
    // A percentage the server did not give for a reference that is not 0 is not made up.
    expect(changeOf({ a: 2, b: 3, diff: 1, pct: null }, 'both', false, 'revenue', TEXTS).text).toBe(
      '–',
    );
  });

  it('says "nuovo" for a key only B has, and "n.d." when the rows of A were cut', () => {
    expect(changeOf(comparison(0, 5), 'b', false, 'revenue', TEXTS)).toEqual({
      text: 'nuovo',
      trend: 'flat',
      tone: 'none',
    });
    expect(changeOf(comparison(0, 5), 'b', true, 'revenue', TEXTS).text).toBe('n.d.');
  });

  it('has a dash for a line with nothing to compare', () => {
    expect(changeOf(undefined, 'both', false, 'revenue', TEXTS).text).toBe('–');
    expect(changeOf(comparison(1, 2), undefined, false, 'revenue', TEXTS).text).toBe('–');
  });
});

describe('glyphOf', () => {
  it('has an arrow for a rise or a fall and none for the rest', () => {
    expect(glyphOf({ text: '', trend: 'up', tone: 'good' })).toBe('▲');
    expect(glyphOf({ text: '', trend: 'down', tone: 'bad' })).toBe('▼');
    expect(glyphOf({ text: '', trend: 'flat', tone: 'none' })).toBe('');
  });
});

describe('sumRows', () => {
  it('adds A and B exactly and recomputes the change from the sums', () => {
    const rows = [
      compareRow({}, { quantity: [0.1, 0.2], revenue: [10.1, 5.1] }),
      compareRow({}, { quantity: [0.2, 0.1], revenue: [20.2, 10.2] }, 'b'),
    ];
    const sum = sumRows(rows, ['quantity', 'revenue']);
    expect(sum.values['quantity']).toEqual({ a: 0.3, b: 0.3, diff: 0, pct: 0 });
    expect(sum.values['revenue']).toEqual({ a: 30.3, b: 15.3, diff: -15, pct: -49.5 });
    expect(sum.presence).toBe('both');
  });

  it('has the presence of the sides that any row has, and 0 for a measure a row lacks', () => {
    const onlyB = [compareRow({}, { revenue: [0, 4] }, 'b'), compareRow({}, {}, 'b')];
    expect(sumRows(onlyB, ['revenue']).presence).toBe('b');
    expect(sumRows(onlyB, ['revenue']).values['revenue']).toEqual({
      a: 0,
      b: 4,
      diff: 4,
      pct: null,
    });
    expect(sumRows([compareRow({}, { revenue: [1, 0] }, 'a')], ['revenue']).presence).toBe('a');
  });
});

describe('sideAOf', () => {
  it('reads side A as a plain answer: its rows, its days, its values, its totals and its cut', () => {
    const answer = sideAOf({
      rows: [],
      all: [
        compareRow({ day: '2026-11-02', dayA: '2026-10-02', dayIndex: 2 }, { revenue: [10, 20] }),
        compareRow({ day: '2026-11-03', dayA: null, dayIndex: 3 }, { revenue: [0, 5] }, 'b'),
        compareRow({ place: 'p1', week: null }, { revenue: [7, 0] }, 'a', true),
      ],
      totals: { revenue: comparison(17, 25) },
      truncated: { a: true, b: false },
    });
    expect(answer).toEqual({
      rows: [
        { day: '2026-10-02', dayA: '2026-10-02', dayIndex: 2, revenue: 10 },
        { place: 'p1', week: null, revenue: 7 },
      ],
      totals: { revenue: 17 },
      truncated: true,
    });
  });
});

describe('comparisonOf', () => {
  it('compares two computed values exactly, in cents by default or in the parts asked', () => {
    expect(comparisonOf(10.1, 20.2)).toEqual({ a: 10.1, b: 20.2, diff: 10.1, pct: 100 });
    expect(comparisonOf(0.1, 0.3, 1000)).toEqual({ a: 0.1, b: 0.3, diff: 0.2, pct: 200 });
    expect(comparisonOf(0, 5).pct).toBeNull();
  });
});

describe('statsChangeOf', () => {
  it('gives the text of the change with the mark of its direction and its tone', () => {
    expect(statsChangeOf(comparison(10, 15), 'both', false, 'revenue', TEXTS)).toEqual({
      text: '+50%',
      glyph: '▲',
      tone: 'good',
    });
    expect(statsChangeOf(comparison(0, 4), 'b', false, 'revenue', TEXTS)).toEqual({
      text: 'nuovo',
      glyph: '',
      tone: 'none',
    });
  });
});
