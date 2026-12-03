import { StatsMeasure } from '../stats.types';
import { Comparison, CompareResult, CompareRow, roundedQuotient, TOP } from './compare-views';

/** The data of a waterfall chart: the start total, the changes and the end total, with their names. */
export interface WaterfallData {
  /** Name of each step, the start and the end included. */
  readonly categories: readonly string[];
  /** Euros: the start total, the signed changes, the end total (the changes add up to `end − start` to the cent). */
  readonly values: readonly number[];
}

/** Amounts are euros with cents: all the arithmetic is on whole cents. */
const CENTS = 100;

/** An amount in euros as whole cents. */
function cents(amount: number): bigint {
  return BigInt(Math.round(amount * CENTS));
}

/** Whole cents as euros. */
function euros(amount: bigint): number {
  return Number(amount) / CENTS;
}

/** The names of the steps of the waterfall of the ticket. */
export interface TicketNames {
  /** The start total (side A). */
  readonly a: string;
  /** The effect of the number of sales. */
  readonly volume: string;
  /** The effect of the average ticket. */
  readonly ticket: string;
  /** The end total (side B). */
  readonly b: string;
}

/**
 * From the sold of A to the sold of B in two effects, split symmetrically: the one of the different
 * number of sales (`(nB − nA) × (tA + tB) / 2`, `t` being the average ticket of a side) and the
 * one of the different average ticket (the rest of the difference, so the steps add up to the cent).
 * With no sales on one side the whole difference is the effect of the number of sales.
 *
 * @param totals The totals of the comparison: `revenue` and `salesCount` are read.
 * @param names The names of the four steps.
 * @returns The steps, or `null` when there is nothing to show (no sales and no revenue on both sides, or no totals).
 */
export function ticketWaterfall(
  totals: CompareResult['totals'] | undefined,
  names: TicketNames,
): WaterfallData | null {
  const revenue = totals?.['revenue'];
  const sales = totals?.['salesCount'];
  if (revenue === undefined || sales === undefined) {
    return null;
  }
  const [ra, rb] = [cents(revenue.a), cents(revenue.b)];
  const [na, nb] = [BigInt(Math.round(sales.a)), BigInt(Math.round(sales.b))];
  if (na === 0n && nb === 0n && ra === 0n && rb === 0n) {
    return null;
  }
  const diff = rb - ra;
  const volume =
    na === 0n || nb === 0n ? diff : roundedQuotient((nb - na) * (ra * nb + rb * na), 2n * na * nb);
  return {
    categories: [names.a, names.volume, names.ticket, names.b],
    values: [euros(ra), euros(volume), euros(diff - volume), euros(rb)],
  };
}

/** The names of the steps of a waterfall by contribution. */
export interface ContributionNames {
  /** The start total (side A). */
  readonly a: string;
  /** The end total (side B). */
  readonly b: string;
  /** What is not among the named rows. */
  readonly others: string;
}

/**
 * From the total of A to the total of B by contribution: the ten rows that changed the most
 * (by the size of the difference, the server's order on ties), then a step for all the rest (the
 * "others" row, the rows after the tenth and what the server cut), shown only when it is not zero.
 *
 * @param result The comparison of a breakdown or a ranking, `undefined` while it is not read.
 * @param measure The measure of the waterfall.
 * @param label The name of a row.
 * @param names The names of the start, the end and the rest.
 * @returns The steps, or `null` when there is nothing to show (no result, or A and B are 0 with no row that changed).
 */
export function contributionWaterfall(
  result: CompareResult | undefined,
  measure: StatsMeasure,
  label: (row: CompareRow) => string,
  names: ContributionNames,
): WaterfallData | null {
  const total: Comparison | undefined = result?.totals[measure];
  if (result === undefined || total === undefined) {
    return null;
  }
  const changes = result.rows
    .filter((row) => !row.others)
    .map((row) => ({ row, diff: cents(row.values[measure]!.diff) }))
    .filter((change) => change.diff !== 0n);
  const abs = (value: bigint) => (value < 0n ? -value : value);
  const top = changes
    .sort((x, y) => (abs(y.diff) > abs(x.diff) ? 1 : abs(y.diff) < abs(x.diff) ? -1 : 0))
    .slice(0, TOP);
  const [start, end] = [cents(total.a), cents(total.b)];
  const rest = end - start - top.reduce((sum, change) => sum + change.diff, 0n);
  if (top.length === 0 && start === 0n && end === 0n) {
    return null;
  }
  return {
    categories: [
      names.a,
      ...top.map((change) => label(change.row)),
      ...(rest === 0n ? [] : [names.others]),
      names.b,
    ],
    values: [
      euros(start),
      ...top.map((change) => euros(change.diff)),
      ...(rest === 0n ? [] : [euros(rest)]),
      euros(end),
    ],
  };
}
