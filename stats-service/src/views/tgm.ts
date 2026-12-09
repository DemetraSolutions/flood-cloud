import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { CALENDAR_DIMENSIONS, GAMES_TYPE, NO_GAME, TGM_KINDS, TGM_KIND_PATTERN, UNALLOCATED_PRODUCT, isPeriodValue } from './constants.ts';
import type { CalendarDimension } from './constants.ts';
import { PRODUCT_FIELDS, WIN_PRODUCT_FIELDS, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView, ViewParams } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The tobaccos, games and monopoly: the balance of the games (what they sold against what they paid out) and its trend over time, ported literally from the
 * backoffice (`tgm/wins-balance.ts` and `tgm/trend.ts`). Both read only the lines of the tobaccos, games and monopoly (the filter `tgm`, fixed by the view).
 */

/** The most lines the balance holds: the games the query reads, the winnings the query reads and the "others" row of each. */
export const BALANCE_MAX_LINES = 2001;

/** A line of the balance: a game, the others, or the winnings with no game. */
export interface BalanceLine {
  /** The id of the game, `__others__` or `__none__` (the winnings with no game). */
  readonly key: string;
  /** The game, when it sold something: id, label, name and code only. */
  readonly product: Readonly<Record<string, unknown>> | null;
  /** The game of the winnings, when it paid something: id and label only (`winProduct` is `null` for the winnings with no game). */
  readonly winProduct: Readonly<Record<string, unknown>> | null;
  readonly soldAmount: number;
  readonly winsCount: number;
  readonly winsAmount: number;
}

/** The result of the view `gamesBalance`. */
export interface BalanceResult {
  /** The games first by what they sold, then the others, then the winnings with no game. */
  readonly lines: readonly BalanceLine[];
  /** What the games sold (exact: from the rows by type of product). */
  readonly soldTotal: number;
  readonly winsCountTotal: number;
  readonly winsAmountTotal: number;
  /** The rows of the sold were cut at the limit: some games may be missing from the lines. */
  readonly soldTruncated: boolean;
  /** The rows of the winnings were cut at the limit: some games may be missing from the lines. */
  readonly winsTruncated: boolean;
}

function numberOf(row: ViewRow | undefined, key: string): number {
  const value = row?.[key];
  return typeof value === 'number' ? value : 0;
}

/** Where a line goes in the table: the games first, then the others, then the winnings with no game. */
function rank(key: string): number {
  if (key === NO_GAME) {
    return 2;
  }
  return key === OTHERS ? 1 : 0;
}

/**
 * Joins the sold of the games and their winnings on the id of the product. The sold are the rows by `productType` and `product` whose type is `games` (the
 * unallocated amount is not a game); the winnings are the rows by `winProduct`, `null` meaning a winning with no game. The lines go by what the game sold, the
 * "others" row of the winnings and the winnings with no game last.
 *
 * @param sold Answer of the query by `productType` and `product`.
 * @param soldTypes Answer of the query by `productType`.
 * @param wins Answer of the query by `winProduct`.
 * @returns The balance.
 */
export function balanceOf(sold: QueryResult, soldTypes: QueryResult, wins: QueryResult): BalanceResult {
  const lines = new Map<string, { sold?: ViewRow; win?: ViewRow }>();
  for (const row of sold.rows as readonly ViewRow[]) {
    const product = row['product'];
    if (row['productType'] === GAMES_TYPE && typeof product === 'string' && product !== OTHERS && product !== UNALLOCATED_PRODUCT) {
      lines.set(product, { sold: row });
    }
  }
  for (const row of wins.rows as readonly ViewRow[]) {
    const product = row['winProduct'];
    const key = product == null ? NO_GAME : String(product);
    lines.set(key, { ...lines.get(key), win: row });
  }
  const list = [...lines].map(
    ([key, line]): BalanceLine => ({
      key,
      product: line.sold === undefined ? null : pickFields(line.sold, PRODUCT_FIELDS),
      winProduct: line.win === undefined ? null : pickFields(line.win, WIN_PRODUCT_FIELDS),
      soldAmount: numberOf(line.sold, 'lineRevenue'),
      winsCount: numberOf(line.win, 'winsCount'),
      winsAmount: numberOf(line.win, 'winsAmount'),
    }),
  );
  list.sort((a, b) => rank(a.key) - rank(b.key) || b.soldAmount - a.soldAmount || b.winsAmount - a.winsAmount);
  return {
    lines: list,
    soldTotal: numberOf(
      (soldTypes.rows as readonly ViewRow[]).find((row) => row['productType'] === GAMES_TYPE),
      'lineRevenue',
    ),
    winsCountTotal: wins.totals['winsCount'] ?? 0,
    winsAmountTotal: wins.totals['winsAmount'] ?? 0,
    soldTruncated: sold.truncated,
    winsTruncated: wins.truncated,
  };
}

/** The sold of one kind of the tobaccos, games and monopoly in each period (euros). */
export interface KindTrend {
  /** The `tgmKind` of the lines, `null` for the ones with none. */
  readonly kind: string | null;
  /** One value per period, 0 where the kind sold nothing. */
  readonly values: readonly number[];
}

/** The games over time: what they sold, what they paid out and the balance, summed over the periods (euros). */
export interface TrendTotals {
  readonly games: number;
  readonly wins: number;
  readonly balance: number;
}

/** The result of the view `tgmTrend`. */
export interface TrendResult {
  /** What the periods are: days, weeks or months. */
  readonly dimension: CalendarDimension;
  /** The periods with data, oldest first (the value of the calendar dimension). */
  readonly periods: readonly string[];
  /** The sold by kind. */
  readonly kinds: readonly KindTrend[];
  /** What the games sold in each period. */
  readonly games: readonly number[];
  /** What the games paid out in each period. */
  readonly wins: readonly number[];
  /** The balance (the sold minus the winnings) in each period. */
  readonly balance: readonly number[];
  /** The sums of the periods. */
  readonly totals: TrendTotals;
  /** Some answer was cut at the limit of rows (its last row sums up the rest): the periods may be incomplete. */
  readonly truncated: boolean;
}

/** Euros as whole cents, so that sums have no floating point drift. */
function cents(value: unknown): number {
  return typeof value === 'number' ? Math.round(value * 100) : 0;
}

function periodOf(row: ViewRow, dimension: CalendarDimension): string | null {
  const value = row[dimension];
  return isPeriodValue(dimension, value) ? value : null;
}

/** Sums the cents of `measure` of the rows by period. */
function sumByPeriod(rows: readonly ViewRow[], dimension: CalendarDimension, measure: string): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) {
    const period = periodOf(row, dimension);
    if (period !== null) {
      sums.set(period, (sums.get(period) ?? 0) + cents(row[measure]));
    }
  }
  return sums;
}

/** The kind of a row: its `tgmKind` when it is a text, `null` for the lines with none. */
function kindOf(row: ViewRow): string | null {
  const kind = row['tgmKind'];
  return typeof kind === 'string' ? kind : null;
}

function rankOf(kind: string | null): number {
  if (kind === null) {
    return TGM_KINDS.length + 1;
  }
  const index = (TGM_KINDS as readonly string[]).indexOf(kind);
  return index === -1 ? TGM_KINDS.length : index;
}

/**
 * The trend of the tobaccos, games and monopoly from three answers read at the same granularity (by day, week or month): the sold by kind (`tgmKind`), the sold
 * by product type (the rows of the games are what the games sold, the same definition as the balance) and the winnings. The balance of each period is what the
 * games sold minus what they paid out, summed in whole cents: over every period it is exactly the balance of the page of the wins. The kinds that the groups
 * declare besides the three known ones follow them, ordered with `localeCompare` without a locale like the page.
 *
 * @param kinds Answer of the query by period and `tgmKind` (measure `lineRevenue`).
 * @param sold Answer of the query by period and `productType` (measure `lineRevenue`).
 * @param wins Answer of the query by period (measure `winsAmount`).
 * @returns The trend.
 */
export function trendOf(kinds: QueryResult, sold: QueryResult, wins: QueryResult): TrendResult {
  const all = [kinds, sold, wins].flatMap((result) => result.rows as readonly ViewRow[]);
  const dimension = CALENDAR_DIMENSIONS.find((one) => all.some((row) => row[one] != null)) ?? 'day';
  const gamesRows = (sold.rows as readonly ViewRow[]).filter((row) => row['productType'] === GAMES_TYPE);
  const games = sumByPeriod(gamesRows, dimension, 'lineRevenue');
  const paid = sumByPeriod(wins.rows as readonly ViewRow[], dimension, 'winsAmount');
  // a kind that is not a plain code is left out like `__others__` (the one without a kind, `null`, stays)
  const kindRows = (kinds.rows as readonly ViewRow[]).filter((row) => row['tgmKind'] !== OTHERS && (typeof row['tgmKind'] !== 'string' || TGM_KIND_PATTERN.test(row['tgmKind'])));
  const kindKeys = [...new Set(kindRows.map(kindOf))];
  const periods = [...new Set([...games.keys(), ...paid.keys(), ...kindRows.flatMap((row) => periodOf(row, dimension) ?? [])])].sort();
  const byKind = kindKeys
    .sort((a, b) => rankOf(a) - rankOf(b) || String(a).localeCompare(String(b)))
    .map((kind) => ({
      kind,
      sums: sumByPeriod(
        kindRows.filter((row) => kindOf(row) === kind),
        dimension,
        'lineRevenue',
      ),
    }));
  const euros = (value: number): number => value / 100;
  const gamesCents = periods.map((period) => games.get(period) ?? 0);
  const winsCents = periods.map((period) => paid.get(period) ?? 0);
  const balanceCents = gamesCents.map((value, index) => value - (winsCents[index] as number));
  const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
  return {
    dimension,
    periods,
    kinds: byKind.map(({ kind, sums }) => ({ kind, values: periods.map((period) => euros(sums.get(period) ?? 0)) })),
    games: gamesCents.map(euros),
    wins: winsCents.map(euros),
    balance: balanceCents.map(euros),
    totals: { games: euros(sum(gamesCents)), wins: euros(sum(winsCents)), balance: euros(sum(balanceCents)) },
    truncated: [kinds, sold, wins].some((result) => result.truncated),
  };
}

/** The filters the views of the tobaccos, games and monopoly fix on every side. */
const TGM_ONLY = { tgm: true } as const;

/** The view `gamesBalance`: one period (or with a reference), the sold of the games and their winnings. */
export const BALANCE_VIEW: OnePeriodView = {
  id: 'gamesBalance',
  sides: 'one',
  reference: 'optional',
  params: enumParams({}),
  filters: { fixed: TGM_ONLY, allowed: [] },
  tables: false,
  queries: () => [
    { id: 'soldTypes', measures: ['lineRevenue'], dimensions: ['productType'] },
    { id: 'sold', measures: ['lineRevenue'], dimensions: ['productType', 'product'], sort: { measure: 'lineRevenue', direction: 'desc' } },
    { id: 'wins', measures: ['winsCount', 'winsAmount'], dimensions: ['winProduct'], sort: { measure: 'winsAmount', direction: 'desc' } },
  ],
  derive: (results) => balanceOf(results['sold'] as QueryResult, results['soldTypes'] as QueryResult, results['wins'] as QueryResult),
  maxLines: BALANCE_MAX_LINES,
  guides: ['tgm.balance'],
  ...VIEW_TEXTS.gamesBalance,
};

/** The view `tgmTrend`: one period (or with a reference), the sold by kind and the balance of the games for each day, week or month. */
export const TREND_VIEW: OnePeriodView = {
  id: 'tgmTrend',
  sides: 'one',
  reference: 'optional',
  params: enumParams({ grain: { values: ['day', 'week', 'month'], default: 'day', description: 'The periods the trend is cut in.' } }),
  filters: { fixed: TGM_ONLY, allowed: [] },
  tables: false,
  queries: (params: ViewParams) => {
    const grain = params['grain'] as CalendarDimension;
    return [
      { id: 'kinds', measures: ['lineRevenue'], dimensions: [grain, 'tgmKind'] },
      { id: 'games', measures: ['lineRevenue'], dimensions: [grain, 'productType'] },
      { id: 'wins', measures: ['winsAmount'], dimensions: [grain] },
    ];
  },
  derive: (results) => trendOf(results['kinds'] as QueryResult, results['games'] as QueryResult, results['wins'] as QueryResult),
  // the periods of a year, in days
  maxLines: 366,
  guides: ['tgm.trend'],
  ...VIEW_TEXTS.tgmTrend,
};
