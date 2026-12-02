import { statsResult } from '../../../../testing/stats';
import { UNALLOCATED_PRODUCT } from '../stats-format';
import { OTHERS } from '../stats.types';
import { balanceOf, NO_GAME } from './wins-balance';

describe('balanceOf', () => {
  const SOLD = statsResult([
    { productType: 'games', product: 'g2', lineRevenue: 100 },
    { productType: 'tobaccos', product: 't1', lineRevenue: 900 },
    { productType: 'games', product: 'g1', lineRevenue: 300 },
    { productType: 'games', product: UNALLOCATED_PRODUCT, lineRevenue: 7 },
    { productType: 'games', product: OTHERS, lineRevenue: 9 },
    { productType: 'games', product: null, lineRevenue: 3 },
  ]);
  const TYPES = statsResult([
    { productType: 'tobaccos', lineRevenue: 900 },
    { productType: 'games', lineRevenue: 419 },
  ]);

  it('joins the sold of the games and their winnings on the product, the games by what they sold', () => {
    const wins = statsResult(
      [
        { winProduct: 'g2', winsCount: 1, winsAmount: 20 },
        { winProduct: 'g3', winsCount: 2, winsAmount: 50 },
        { winProduct: 'g4', winsCount: 1, winsAmount: 60 },
      ],
      { winsCount: 4, winsAmount: 130 },
    );
    const balance = balanceOf(SOLD, TYPES, wins);
    expect(
      balance.lines.map((line) => [line.key, line.soldAmount, line.winsCount, line.winsAmount]),
    ).toEqual([
      ['g1', 300, 0, 0],
      ['g2', 100, 1, 20],
      ['g4', 0, 1, 60],
      ['g3', 0, 2, 50],
    ]);
    expect(balance.lines[1].sold).toBe(SOLD.rows[0]);
    expect(balance.lines[1].win).toBe(wins.rows[0]);
    expect(balance.lines[0].win).toBeUndefined();
    expect(balance.lines[3].sold).toBeUndefined();
    expect(balance).toMatchObject({
      soldTotal: 419,
      winsCountTotal: 4,
      winsAmountTotal: 130,
      soldTruncated: false,
    });
  });

  it('puts the others of the winnings after the games and the winnings with no game last', () => {
    const balance = balanceOf(
      statsResult([{ productType: 'games', product: 'g1', lineRevenue: 5 }], {}, true),
      statsResult([]),
      statsResult([
        { winProduct: null, winsCount: 1, winsAmount: 1 },
        { winProduct: OTHERS, winsCount: 1, winsAmount: 2 },
        { winProduct: 'g1', winsCount: 1, winsAmount: 3 },
      ]),
    );
    expect(balance.lines.map((line) => line.key)).toEqual(['g1', OTHERS, NO_GAME]);
    expect(balance).toMatchObject({
      soldTotal: 0,
      winsCountTotal: 0,
      winsAmountTotal: 0,
      soldTruncated: true,
    });
  });

  it('sorts by the winnings when the sold is the same, and is empty without answers', () => {
    const balance = balanceOf(
      undefined,
      undefined,
      statsResult([
        { winProduct: 'a', winsCount: 1, winsAmount: 1 },
        { winProduct: 'b', winsCount: 1, winsAmount: 2 },
        { winProduct: 'c', winsCount: 'x', winsAmount: 2 },
      ]),
    );
    expect(balance.lines.map((line) => line.key)).toEqual(['b', 'c', 'a']);
    expect(balanceOf(undefined, undefined, undefined)).toEqual({
      lines: [],
      soldTotal: 0,
      winsCountTotal: 0,
      winsAmountTotal: 0,
      soldTruncated: false,
    });
  });
});
