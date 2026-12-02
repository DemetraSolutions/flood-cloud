import { OTHERS, StatsResult, StatsRow } from '../stats.types';
import { UNALLOCATED_PRODUCT } from '../stats-format';

/** Key of the line of the winnings that name no game. */
export const NO_GAME = '__none__';

/** A line of the balance: a game, the others, or the winnings with no game. */
export interface BalanceLine {
  readonly key: string;
  /** The row of the sold of the game, when it sold something. */
  readonly sold: StatsRow | undefined;
  /** The row of the winnings of the game, when it paid something. */
  readonly win: StatsRow | undefined;
  readonly soldAmount: number;
  readonly winsCount: number;
  readonly winsAmount: number;
}

/** The balance of the games: its lines and totals. */
export interface Balance {
  readonly lines: readonly BalanceLine[];
  /** What the games sold (exact: from the rows by type of product). */
  readonly soldTotal: number;
  readonly winsCountTotal: number;
  readonly winsAmountTotal: number;
  /** The rows of the sold were cut at the limit: some games may be missing from the lines. */
  readonly soldTruncated: boolean;
}

function numberOf(row: StatsRow | undefined, key: string): number {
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
 * Joins the sold of the games and their winnings on the id of the product. The sold are the rows
 * by `productType` and `product` whose type is `games` (the unallocated amount is not a game);
 * the winnings are the rows by `winProduct`, `null` meaning a winning with no game. The lines go
 * by what the game sold, the "others" row of the winnings and the winnings with no game last.
 *
 * @param sold Answer of the query by `productType` and `product`.
 * @param soldTypes Answer of the query by `productType`.
 * @param wins Answer of the query by `winProduct`.
 */
export function balanceOf(
  sold: StatsResult | undefined,
  soldTypes: StatsResult | undefined,
  wins: StatsResult | undefined,
): Balance {
  const lines = new Map<string, { sold?: StatsRow; win?: StatsRow }>();
  for (const row of sold?.rows ?? []) {
    const product = row['product'];
    if (
      row['productType'] === 'games' &&
      product != null &&
      product !== OTHERS &&
      product !== UNALLOCATED_PRODUCT
    ) {
      lines.set(String(product), { sold: row });
    }
  }
  for (const row of wins?.rows ?? []) {
    const product = row['winProduct'];
    const key = product == null ? NO_GAME : String(product);
    lines.set(key, { ...lines.get(key), win: row });
  }
  const list = [...lines].map(([key, line]): BalanceLine => ({
    key,
    sold: line.sold,
    win: line.win,
    soldAmount: numberOf(line.sold, 'lineRevenue'),
    winsCount: numberOf(line.win, 'winsCount'),
    winsAmount: numberOf(line.win, 'winsAmount'),
  }));
  list.sort(
    (a, b) =>
      rank(a.key) - rank(b.key) || b.soldAmount - a.soldAmount || b.winsAmount - a.winsAmount,
  );
  return {
    lines: list,
    soldTotal: numberOf(
      (soldTypes?.rows ?? []).find((row) => row['productType'] === 'games'),
      'lineRevenue',
    ),
    winsCountTotal: wins?.totals['winsCount'] ?? 0,
    winsAmountTotal: wins?.totals['winsAmount'] ?? 0,
    soldTruncated: sold?.truncated === true,
  };
}
