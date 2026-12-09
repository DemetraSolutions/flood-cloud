import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { NO_GAME, UNALLOCATED_PRODUCT } from '../../src/views/constants.ts';
import { BALANCE_MAX_LINES, BALANCE_VIEW, TREND_VIEW, balanceOf, trendOf } from '../../src/views/tgm.ts';
import type { BalanceResult, TrendResult } from '../../src/views/tgm.ts';

type Row = Record<string, unknown>;
const OTHERS = '__others__';
const PERIOD = { period: { from: '2026-11-01', to: '2026-11-30' } };
const result = (rows: Row[], totals: Record<string, number> = {}, truncated = false): QueryResult => ({ rows, totals, truncated });

const SOLD = result([
  { productType: 'games', product: 'g2', productLabel: 'G2', productName: 'Game 2', productCode: 'C2', lineRevenue: 100 },
  { productType: 'tobaccos', product: 't1', lineRevenue: 900 },
  { productType: 'games', product: 'g1', lineRevenue: 300 },
  { productType: 'games', product: UNALLOCATED_PRODUCT, lineRevenue: 7 },
  { productType: 'games', product: OTHERS, lineRevenue: 9 },
  { productType: 'games', product: null, lineRevenue: 3 },
]);
const TYPES = result([{ productType: 'tobaccos', lineRevenue: 900 }, { productType: 'games', lineRevenue: 419 }]);

test('balanceOf joins the sold of the games and their winnings on the product, the games by what they sold', () => {
  const wins = result(
    [
      { winProduct: 'g2', winProductLabel: 'W2', winsCount: 1, winsAmount: 20 },
      { winProduct: 'g3', winsCount: 2, winsAmount: 50 },
      { winProduct: 'g4', winsCount: 1, winsAmount: 60 },
    ],
    { winsCount: 4, winsAmount: 130 },
  );
  const balance: BalanceResult = balanceOf(SOLD, TYPES, wins);
  assert.deepEqual(balance.lines.map((line) => [line.key, line.soldAmount, line.winsCount, line.winsAmount]), [['g1', 300, 0, 0], ['g2', 100, 1, 20], ['g4', 0, 1, 60], ['g3', 0, 2, 50]]);
  assert.deepEqual(balance.lines[1]?.product, { product: 'g2', productLabel: 'G2', productName: 'Game 2', productCode: 'C2' });
  assert.deepEqual(balance.lines[1]?.winProduct, { winProduct: 'g2', winProductLabel: 'W2' });
  assert.equal(balance.lines[0]?.winProduct, null);
  assert.equal(balance.lines[3]?.product, null);
  assert.deepEqual([balance.soldTotal, balance.winsCountTotal, balance.winsAmountTotal, balance.soldTruncated, balance.winsTruncated], [419, 4, 130, false, false]);
  assert.deepEqual(Object.keys(balance), ['lines', 'soldTotal', 'winsCountTotal', 'winsAmountTotal', 'soldTruncated', 'winsTruncated']);
});

test('balanceOf puts the others of the winnings after the games and the winnings with no game last, and says which answer was cut', () => {
  const balance = balanceOf(
    result([{ productType: 'games', product: 'g1', lineRevenue: 5 }], {}, true),
    result([]),
    result([{ winProduct: null, winsCount: 1, winsAmount: 1 }, { winProduct: OTHERS, winsCount: 1, winsAmount: 2 }, { winProduct: 'g1', winsCount: 1, winsAmount: 3 }], {}, true),
  );
  assert.deepEqual(balance.lines.map((line) => line.key), ['g1', OTHERS, NO_GAME]);
  assert.deepEqual(balance.lines[2]?.winProduct, { winProduct: null });
  assert.deepEqual([balance.soldTotal, balance.winsCountTotal, balance.winsAmountTotal, balance.soldTruncated, balance.winsTruncated], [0, 0, 0, true, true]);
  // the sold alone cut: the winnings are whole
  assert.deepEqual([balanceOf(result([], {}, true), result([]), result([])).soldTruncated, balanceOf(result([], {}, true), result([]), result([])).winsTruncated], [true, false]);
});

test('balanceOf sorts by the winnings when the sold is the same, reads a value that is not a number as 0, and is empty without rows', () => {
  const balance = balanceOf(result([]), result([]), result([{ winProduct: 'a', winsCount: 1, winsAmount: 1 }, { winProduct: 'b', winsCount: 1, winsAmount: 2 }, { winProduct: 'c', winsCount: 'x', winsAmount: 2 }]));
  assert.deepEqual(balance.lines.map((line) => line.key), ['b', 'c', 'a']);
  assert.equal(balance.lines[1]?.winsCount, 0);
  assert.deepEqual(balanceOf(result([]), result([]), result([])), { lines: [], soldTotal: 0, winsCountTotal: 0, winsAmountTotal: 0, soldTruncated: false, winsTruncated: false });
});

test('balanceOf copies only the fields of the product and of the game of the winnings', () => {
  const out = balanceOf(
    result([{ productType: 'games', product: 'g1', productLabel: 'L', lineRevenue: 1, customer: 'c-1', operator: 'u-1', foreign: 5 }]),
    result([]),
    result([{ winProduct: 'g1', winProductLabel: 'W', winsCount: 1, winsAmount: 1, operator: 'u-1', operatorLabel: 'Mario' }]),
  );
  assert.deepEqual(out.lines[0], { key: 'g1', product: { product: 'g1', productLabel: 'L' }, winProduct: { winProduct: 'g1', winProductLabel: 'W' }, soldAmount: 1, winsCount: 1, winsAmount: 1 });
});

test('the view of the balance: the queries of the page, the filter of the tobaccos, games and monopoly fixed, a reference is optional', () => {
  assert.deepEqual(BALANCE_VIEW.queries({}, false), [
    { id: 'soldTypes', measures: ['lineRevenue'], dimensions: ['productType'] },
    { id: 'sold', measures: ['lineRevenue'], dimensions: ['productType', 'product'], sort: { measure: 'lineRevenue', direction: 'desc' } },
    { id: 'wins', measures: ['winsCount', 'winsAmount'], dimensions: ['winProduct'], sort: { measure: 'winsAmount', direction: 'desc' } },
  ]);
  assert.deepEqual(BALANCE_VIEW.queries({}, true), BALANCE_VIEW.queries({}, false));
  assert.deepEqual([BALANCE_VIEW.filters, BALANCE_VIEW.reference, BALANCE_VIEW.tables, BALANCE_VIEW.maxLines], [{ fixed: { tgm: true }, allowed: [] }, 'optional', false, BALANCE_MAX_LINES]);
  assert.deepEqual(BALANCE_VIEW.derive({ sold: SOLD, soldTypes: TYPES, wins: result([]) }, {}, PERIOD), balanceOf(SOLD, TYPES, result([])));
});

const KINDS = result([
  { day: '2026-11-02', tgmKind: 'games', lineRevenue: 100.1 },
  { day: '2026-11-01', tgmKind: 'tobacco', lineRevenue: 50 },
  { day: '2026-11-02', tgmKind: 'tobacco', lineRevenue: 20 },
  { day: '2026-11-03', tgmKind: null, lineRevenue: 5 },
  { day: '2026-11-03', tgmKind: 'lotto', lineRevenue: 6 },
  { day: '2026-11-03', tgmKind: 'bingo', lineRevenue: 7 },
  { day: '2026-11-03', tgmKind: OTHERS, lineRevenue: 99 },
  { day: OTHERS, tgmKind: 'games', lineRevenue: 99 },
]);
const GAMES = result([
  { day: '2026-11-01', productType: 'games', lineRevenue: 0.1 },
  { day: '2026-11-01', productType: 'tobaccos', lineRevenue: 900 },
  { day: '2026-11-02', productType: 'games', lineRevenue: 0.2 },
  { day: '2026-11-04', productType: 'games', lineRevenue: 0.3 },
  { day: '2026-11-04', productType: 'games', lineRevenue: null },
]);
const WINS = result([{ day: '2026-11-01', winsAmount: 0.05 }, { day: '2026-11-02', winsAmount: 0.1 }, { day: '2026-11-05', winsAmount: 0.7 }]);

test('trendOf: the periods of every answer oldest first with the day as dimension; the sold by kind in the order of the page, the unknown kinds after, no kind last', () => {
  const trend: TrendResult = trendOf(KINDS, GAMES, WINS);
  assert.equal(trend.dimension, 'day');
  assert.deepEqual(trend.periods, ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  assert.equal(trend.truncated, false);
  assert.deepEqual(trend.kinds.map((one) => one.kind), ['tobacco', 'games', 'bingo', 'lotto', null]);
  assert.deepEqual(trend.kinds[0]?.values, [50, 20, 0, 0, 0]);
  assert.deepEqual(trend.kinds[1]?.values, [0, 100.1, 0, 0, 0]);
});

test('trendOf: the balance of each period is summed in cents, without floating point drift, over every period the balance of the wins', () => {
  const trend = trendOf(KINDS, GAMES, WINS);
  assert.deepEqual(trend.games, [0.1, 0.2, 0, 0.3, 0]);
  assert.deepEqual(trend.wins, [0.05, 0.1, 0, 0, 0.7]);
  assert.deepEqual(trend.balance, [0.05, 0.1, 0, 0.3, -0.7]);
  assert.deepEqual(trend.totals, { games: 0.6, wins: 0.85, balance: -0.25 });
  const page = balanceOf(result([{ productType: 'games', product: 'g1', lineRevenue: 0.6 }]), result([{ productType: 'games', lineRevenue: 0.6 }, { productType: 'tobaccos', lineRevenue: 900 }]), result([{ winProduct: 'g1', winsAmount: 0.85 }], { winsAmount: 0.85 }));
  assert.ok(Math.abs(trend.totals.balance - (page.soldTotal - page.winsAmountTotal)) < 1e-10);
  assert.deepEqual([trend.totals.games, trend.totals.wins], [page.soldTotal, page.winsAmountTotal]);
});

test('trendOf: negative cents, a kind that is not a text counts as no kind, weeks and months, a cut answer', () => {
  const negative = trendOf(result([]), result([{ day: '2026-11-01', productType: 'games', lineRevenue: -0.004 }]), result([{ day: '2026-11-01', winsAmount: 0.006 }]));
  assert.deepEqual([negative.games, negative.wins, negative.balance], [[0], [0.01], [-0.01]]);
  const odd = trendOf(result([{ day: '2026-11-01', tgmKind: 5, lineRevenue: 1 }, { day: '2026-11-01', tgmKind: 'games', lineRevenue: 2 }]), result([]), result([]));
  assert.deepEqual(odd.kinds.map((one) => one.kind), ['games', null]);
  const weeks = trendOf(result([{ week: '2026-11-02', tgmKind: 'games', lineRevenue: 1 }], {}, true), result([]), result([]));
  assert.deepEqual([weeks.dimension, weeks.truncated], ['week', true]);
  assert.equal(trendOf(result([]), result([]), result([{ month: '2026-11', winsAmount: 3 }])).dimension, 'month');
  const empty = trendOf(result([]), result([]), result([]));
  assert.deepEqual([empty.dimension, empty.periods, empty.kinds, empty.balance, empty.totals], ['day', [], [], [], { games: 0, wins: 0, balance: 0 }]);
});

test('the view of the trend: the queries of the page at each granularity, the filter fixed, a reference is optional', () => {
  for (const grain of ['day', 'week', 'month']) {
    assert.deepEqual(TREND_VIEW.queries({ grain }, false), [
      { id: 'kinds', measures: ['lineRevenue'], dimensions: [grain, 'tgmKind'] },
      { id: 'games', measures: ['lineRevenue'], dimensions: [grain, 'productType'] },
      { id: 'wins', measures: ['winsAmount'], dimensions: [grain] },
    ]);
    assert.deepEqual(TREND_VIEW.queries({ grain }, true), TREND_VIEW.queries({ grain }, false));
  }
  assert.deepEqual([TREND_VIEW.filters, TREND_VIEW.reference, TREND_VIEW.tables, TREND_VIEW.maxLines], [{ fixed: { tgm: true }, allowed: [] }, 'optional', false, 366]);
  assert.deepEqual(TREND_VIEW.derive({ kinds: KINDS, games: GAMES, wins: WINS }, { grain: 'day' }, PERIOD), trendOf(KINDS, GAMES, WINS));
});

test('trendOf: a period that is not a real one and a kind that is not a plain code are never copied, the valid data stays the same', () => {
  const trend = trendOf(
    result([
      { day: '2026-11-01', tgmKind: 'games', lineRevenue: 2 },
      { day: '2026-11-01', tgmKind: '<b>x</b>', lineRevenue: 3 },
      { day: '2026-11-01', tgmKind: 'k'.repeat(41), lineRevenue: 3 },
      { day: '2026-11-01', tgmKind: '', lineRevenue: 3 },
      { day: 'not a day', tgmKind: 'games', lineRevenue: 4 },
    ]),
    result([{ day: '2026-11-01T00:00', productType: 'games', lineRevenue: 9 }]),
    result([{ day: '2026-11-01', winsAmount: 1 }, { day: '<i>', winsAmount: 5 }]),
  );
  assert.deepEqual(trend.periods, ['2026-11-01']);
  assert.deepEqual(trend.kinds, [{ kind: 'games', values: [2] }]);
  assert.deepEqual([trend.games, trend.wins, trend.balance], [[0], [1], [-1]]);
  const months = trendOf(result([{ month: '2026-11-01', tgmKind: 'games', lineRevenue: 1 }, { month: '2026-11', tgmKind: 'games', lineRevenue: 1 }]), result([]), result([{ month: '2026-12', winsAmount: 1 }]));
  assert.deepEqual(months.periods, ['2026-11', '2026-12']);
});
