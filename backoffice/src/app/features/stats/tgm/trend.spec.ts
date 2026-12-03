import { statsResult } from '../../../../testing/stats';
import { balanceOf } from './wins-balance';
import { trendOf } from './trend';

describe('trendOf', () => {
  const kinds = statsResult([
    { day: '2026-11-02', tgmKind: 'games', lineRevenue: 100.1 },
    { day: '2026-11-01', tgmKind: 'tobacco', lineRevenue: 50 },
    { day: '2026-11-02', tgmKind: 'tobacco', lineRevenue: 20 },
    { day: '2026-11-03', tgmKind: null, lineRevenue: 5 },
    { day: '2026-11-03', tgmKind: 'lotto', lineRevenue: 6 },
    { day: '2026-11-03', tgmKind: 'bingo', lineRevenue: 7 },
    { day: '2026-11-03', tgmKind: '__others__', lineRevenue: 99 },
    { day: '__others__', tgmKind: 'games', lineRevenue: 99 },
  ]);
  const sold = statsResult([
    { day: '2026-11-01', productType: 'games', lineRevenue: 0.1 },
    { day: '2026-11-01', productType: 'tobaccos', lineRevenue: 900 },
    { day: '2026-11-02', productType: 'games', lineRevenue: 0.2 },
    { day: '2026-11-04', productType: 'games', lineRevenue: 0.3 },
    { day: '2026-11-04', productType: 'games', lineRevenue: null },
  ]);
  const wins = statsResult([
    { day: '2026-11-01', winsAmount: 0.05 },
    { day: '2026-11-02', winsAmount: 0.1 },
    { day: '2026-11-05', winsAmount: 0.7 },
  ]);

  it('has the periods of every answer, oldest first, with the day as dimension', () => {
    const trend = trendOf(kinds, sold, wins);
    expect(trend.dimension).toBe('day');
    expect(trend.periods).toEqual([
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
    ]);
    expect(trend.truncated).toBe(false);
  });

  it('has the sold by kind: tobacco, games and monopoly first, the other kinds after, no kind last', () => {
    const trend = trendOf(kinds, sold, wins);
    expect(trend.kinds.map((one) => one.kind)).toEqual([
      'tobacco',
      'games',
      'bingo',
      'lotto',
      null,
    ]);
    expect(trend.kinds[0].values).toEqual([50, 20, 0, 0, 0]);
    expect(trend.kinds[1].values).toEqual([0, 100.1, 0, 0, 0]);
  });

  it('has the balance of each period summed in cents, without floating point drift', () => {
    const trend = trendOf(kinds, sold, wins);
    expect(trend.games).toEqual([0.1, 0.2, 0, 0.3, 0]);
    expect(trend.wins).toEqual([0.05, 0.1, 0, 0, 0.7]);
    expect(trend.balance).toEqual([0.05, 0.1, 0, 0.3, -0.7]);
    expect(trend.totals).toEqual({ games: 0.6, wins: 0.85, balance: -0.25 });
  });

  it('adds up to the balance of the page of the wins', () => {
    const page = balanceOf(
      statsResult([{ productType: 'games', product: 'g1', lineRevenue: 0.6 }]),
      statsResult([
        { productType: 'games', lineRevenue: 0.6 },
        { productType: 'tobaccos', lineRevenue: 900 },
      ]),
      statsResult([{ winProduct: 'g1', winsAmount: 0.85 }], { winsAmount: 0.85 }),
    );
    const trend = trendOf(kinds, sold, wins);
    expect(trend.totals.balance).toBeCloseTo(page.soldTotal - page.winsAmountTotal, 10);
    expect(trend.totals.games).toBe(page.soldTotal);
    expect(trend.totals.wins).toBe(page.winsAmountTotal);
  });

  it('reads weeks and months, and says when an answer was cut', () => {
    const weeks = trendOf(
      statsResult([{ week: '2026-11-02', tgmKind: 'games', lineRevenue: 1 }], {}, true),
      undefined,
      undefined,
    );
    expect(weeks.dimension).toBe('week');
    expect(weeks.truncated).toBe(true);
    expect(
      trendOf(undefined, undefined, statsResult([{ month: '2026-11', winsAmount: 3 }])).dimension,
    ).toBe('month');
  });

  it('is empty without answers', () => {
    const trend = trendOf(undefined, undefined, undefined);
    expect(trend).toMatchObject({ dimension: 'day', periods: [], kinds: [], balance: [] });
    expect(trend.totals).toEqual({ games: 0, wins: 0, balance: 0 });
  });
});
