import {
  CALENDAR_DIMENSIONS,
  CalendarDimension,
  OTHERS,
  StatsResult,
  StatsRow,
} from '../stats.types';

/** The kinds of the tobaccos, games and monopoly in the order they are drawn; other kinds the groups declare follow. */
export const TGM_KINDS = ['tobacco', 'games', 'monopoly'] as const;

/** The product type whose sales are the games (the same the balance of the wins uses). */
export const GAMES_TYPE = 'games';

/** The sold of one kind of the tobaccos, games and monopoly in each period (euros). */
export interface KindTrend {
  /** The `tgmKind` of the lines, `null` for the ones with none. */
  readonly kind: string | null;
  /** One value per period, 0 where the kind sold nothing. */
  readonly values: readonly number[];
}

/** The games over time: what they sold, what they paid out and the balance, one value per period (euros). */
export interface TrendTotals {
  readonly games: number;
  readonly wins: number;
  readonly balance: number;
}

/** The trend of the tobaccos, games and monopoly over time. */
export interface Trend {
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

function periodOf(row: StatsRow, dimension: CalendarDimension): string | null {
  const value = row[dimension];
  return typeof value === 'string' && value !== OTHERS ? value : null;
}

/** Sums the cents of `measure` of the rows by period. */
function sumByPeriod(
  rows: readonly StatsRow[],
  dimension: CalendarDimension,
  measure: string,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) {
    const period = periodOf(row, dimension);
    if (period !== null) {
      sums.set(period, (sums.get(period) ?? 0) + cents(row[measure]));
    }
  }
  return sums;
}

function rankOf(kind: string | null): number {
  if (kind === null) {
    return TGM_KINDS.length + 1;
  }
  const index = (TGM_KINDS as readonly string[]).indexOf(kind);
  return index === -1 ? TGM_KINDS.length : index;
}

/**
 * The trend of the tobaccos, games and monopoly from three answers read at the same granularity
 * (by day, week or month): the sold by kind (`tgmKind`), the sold by product type (the rows of
 * the games are what the games sold, the same definition as the balance of the wins) and the
 * winnings. The balance of each period is what the games sold minus what they paid out, summed in
 * whole cents: over every period it is exactly the balance of the page of the wins.
 *
 * @param kinds Answer of the query by period and `tgmKind` (measure `lineRevenue`).
 * @param sold Answer of the query by period and `productType` (measure `lineRevenue`).
 * @param wins Answer of the query by period (measure `winsAmount`).
 */
export function trendOf(
  kinds: StatsResult | undefined,
  sold: StatsResult | undefined,
  wins: StatsResult | undefined,
): Trend {
  const all = [kinds, sold, wins].flatMap((result) => result?.rows ?? []);
  const dimension = CALENDAR_DIMENSIONS.find((one) => all.some((row) => row[one] != null)) ?? 'day';
  const gamesRows = (sold?.rows ?? []).filter((row) => row['productType'] === GAMES_TYPE);
  const games = sumByPeriod(gamesRows, dimension, 'lineRevenue');
  const paid = sumByPeriod(wins?.rows ?? [], dimension, 'winsAmount');
  const kindRows = (kinds?.rows ?? []).filter((row) => row['tgmKind'] !== OTHERS);
  const kindKeys = [...new Set(kindRows.map((row) => (row['tgmKind'] as string | null) ?? null))];
  const periods = [
    ...new Set([
      ...games.keys(),
      ...paid.keys(),
      ...kindRows.flatMap((row) => periodOf(row, dimension) ?? []),
    ]),
  ].sort();
  const byKind = kindKeys
    .sort((a, b) => rankOf(a) - rankOf(b) || String(a).localeCompare(String(b)))
    .map((kind) => ({
      kind,
      sums: sumByPeriod(
        kindRows.filter((row) => (row['tgmKind'] ?? null) === kind),
        dimension,
        'lineRevenue',
      ),
    }));
  const euros = (value: number) => value / 100;
  const gamesCents = periods.map((period) => games.get(period) ?? 0);
  const winsCents = periods.map((period) => paid.get(period) ?? 0);
  const balanceCents = gamesCents.map((value, index) => value - winsCents[index]);
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  return {
    dimension,
    periods,
    kinds: byKind.map(({ kind, sums }) => ({
      kind,
      values: periods.map((period) => euros(sums.get(period) ?? 0)),
    })),
    games: gamesCents.map(euros),
    wins: winsCents.map(euros),
    balance: balanceCents.map(euros),
    totals: {
      games: euros(sum(gamesCents)),
      wins: euros(sum(winsCents)),
      balance: euros(sum(balanceCents)),
    },
    truncated: [kinds, sold, wins].some((result) => result?.truncated === true),
  };
}
