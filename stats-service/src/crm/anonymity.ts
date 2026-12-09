/**
 * The rules that make the CRM aggregates of the trends safe to hand to an AI client (step ST23b): pure functions over counts and exact decimals, with no knowledge of the database, of a request or of
 * what a customer is called. Every figure that leaves the service for such a client goes through them.
 *
 * - Thresholds: a figure is published only when it stands for at least {@link MIN_CUSTOMERS} customers AND at least as many documents (sales).
 * - Complementary suppression: when a partition hides a cell, it hides enough others that the hidden part can never be read back from the published total.
 * - Dominance: a cell of which one customer is more than half of the amount shows no amount.
 * - Rounding: amounts are multiples of {@link ROUND_AMOUNTS_TO}; shares are worked out from the ROUNDED amounts, never from the exact ones.
 *
 * @module
 */
import { compare, divide, roundHalfAwayFromZero, ZERO, add, toNumber } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';

/** Fewest customers (and fewest documents) a published figure may stand for. */
export const MIN_CUSTOMERS = 10;

/** Amounts of money are published as multiples of this many euros. */
export const ROUND_AMOUNTS_TO = 10;

/** Decimals of a published share (0.1%). */
export const SHARE_PLACES = 3;

/** Decimals of the rate of a cohort (1%). */
export const RATE_PLACES = 2;

/** Fewest customers a cohort has to show a rate of return (never fewer than {@link MIN_CUSTOMERS}). */
export const MIN_RATE_COHORT = Math.max(MIN_CUSTOMERS, 20);

/** Customers of the top group of the concentration (the best ten). */
export const TOP_GROUP = 10;

/** What a slice of a population is made of, exact. */
export interface Part {
  /** Distinct customers. */
  readonly customers: number;
  /** Documents (sales) of those customers inside the slice. */
  readonly documents: number;
  /** Exact amount of the slice. */
  readonly revenue: Decimal;
  /** The largest amount of one single customer of the slice. */
  readonly top: Decimal;
}

/** A slice that carries only counts (no amount, no share of an amount): what a partition shows when its amounts are published by another partition of the same customers. */
export type CountCell = Pick<Cell, 'customers' | 'customerShare' | 'suppressed'>;

/** A slice as it is published: every figure is `null` when it is hidden. */
export interface Cell {
  /** Customers of the slice (never 1 to 9). */
  readonly customers: number | null;
  /** The slice over the whole partition, from the counts (0.1%). */
  readonly customerShare: number | null;
  /** The amount, a multiple of {@link ROUND_AMOUNTS_TO}; `null` when it is hidden or one customer holds most of it. */
  readonly revenue: number | null;
  /** The share of the amount, worked out from the rounded amounts (0.1%); `null` with the amount, and for the whole partition when any of its amounts is withheld. */
  readonly revenueShare: number | null;
  /** The whole slice is hidden: too small, or hidden to protect another. */
  readonly suppressed: boolean;
}

/** What a partition publishes. */
export interface ProtectedPartition {
  /** The slices, in the order they were given. */
  readonly cells: readonly Cell[];
  /** Customers of the whole partition; `null` when the whole partition is hidden. */
  readonly total: number | null;
}

const whole = (value: number): Decimal => ({ m: BigInt(value), e: 0 });

/**
 * A share of a part over a whole, at {@link SHARE_PLACES} decimals.
 *
 * @param part The part.
 * @param all The whole.
 * @returns The share, `null` when the whole is nothing.
 */
export function shareOf(part: Decimal, all: Decimal): number | null {
  return all.m === 0n ? null : toNumber(roundHalfAwayFromZero(divide(part, all), SHARE_PLACES));
}

/**
 * An amount of money rounded (half away from zero) to a multiple of {@link ROUND_AMOUNTS_TO}.
 *
 * @param value The exact amount.
 * @returns The rounded amount.
 * @example
 * roundAmount({ m: 1550n, e: 2 }); // 20 (15.50 is 1.55 tens, which is 2 tens)
 */
export function roundAmount(value: Decimal): number {
  return toNumber(roundHalfAwayFromZero(divide(value, whole(ROUND_AMOUNTS_TO)), 0)) * ROUND_AMOUNTS_TO;
}

/** The hidden cell: what a slice that is not published looks like. */
export const HIDDEN_CELL: Cell = Object.freeze({ customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true });

/**
 * Whether one customer holds more than half of an amount: twice its amount is more than the amount (an amount of nothing is held by nobody).
 *
 * @param top The largest amount of a single customer.
 * @param revenue The amount of the slice.
 */
function dominates(top: Decimal, revenue: Decimal): boolean {
  return compare(revenue, ZERO) > 0 && compare(add(top, top), revenue) > 0;
}

/**
 * The counts of a slice, nothing else.
 *
 * @param cell A published or hidden slice.
 * @returns The slice without its amount and the share of its amount.
 */
export function countsOf(cell: Cell): CountCell {
  return { customers: cell.customers, customerShare: cell.customerShare, suppressed: cell.suppressed };
}

/**
 * Hides the slices of a partition that are too small and, with them, enough others to keep the hidden ones out of reach.
 *
 * A slice with 1 to 9 customers, or with fewer than {@link MIN_CUSTOMERS} documents, is hidden. If what is hidden is a single slice, or adds up to fewer than {@link MIN_CUSTOMERS} customers, the
 * smallest slice that is still shown is hidden too, and so on, so that the total never gives the hidden slices back. A slice with no customer is shown (it hides nobody). When no choice of slices
 * gets the hidden part to {@link MIN_CUSTOMERS}, the whole partition, total included, is hidden.
 *
 * Of the slices that stay, the one of which a single customer holds more than half of the amount shows no amount; and if any slice shows none, no slice of the partition shows an amount or a share of the
 * amount (all or nothing: the missing amount would come back from the total, or from the amounts of another partition of the same customers). The slices that are hidden are taken as one, too: if a single customer holds more than half of what they add up to, the partition shows no amount and no share
 * of an amount at all (the sum of the hidden ones would come back from the shares of the others). The amounts are rounded, the shares worked out from the rounded amounts and the rounded total.
 *
 * @param parts The slices of the partition, exact.
 * @param withRevenue Whether the slices carry an amount (a partition of birthdays has none).
 * @returns The published slices and the total number of customers.
 */
export function protectPartition(parts: readonly Part[], withRevenue: boolean): ProtectedPartition {
  const hidden = parts.map((part) => part.customers > 0 && (part.customers < MIN_CUSTOMERS || part.documents < MIN_CUSTOMERS));
  const hiddenCustomers = (): number => parts.reduce((sum, part, at) => (hidden[at] === true ? sum + part.customers : sum), 0);
  if (hidden.includes(true)) {
    while (hidden.filter(Boolean).length < 2 || hiddenCustomers() < MIN_CUSTOMERS) {
      let pick = -1;
      parts.forEach((part, at) => {
        if (hidden[at] !== true && part.customers > 0 && (pick === -1 || part.customers < (parts[pick] as Part).customers)) {
          pick = at;
        }
      });
      if (pick === -1) {
        return { cells: parts.map(() => HIDDEN_CELL), total: null };
      }
      hidden[pick] = true;
    }
  }
  const total = parts.reduce((sum, part) => sum + part.customers, 0);
  const rounded = roundAmount(parts.reduce<Decimal>((sum, part) => add(sum, part.revenue), ZERO));
  // one customer holding more than half of a slice: twice its amount is more than the slice
  const dominated = parts.map((part, at) => withRevenue && hidden[at] !== true && dominates(part.top, part.revenue));
  // the hidden slices as ONE: their sum can be read back from the shares of the others, so a customer who holds most of it would show; then the partition shows no amount at all
  const shut = parts.filter((_, at) => hidden[at] === true);
  const amounts = withRevenue && !shut.some((part) => dominates(part.top, shut.reduce<Decimal>((sum, one) => add(sum, one.revenue), ZERO)));
  // all or nothing: a slice that is shown with no amount (a customer holds most of it) takes the amounts of the whole partition with it, or two partitions of the same customers would give it back by difference
  const sharesShown = amounts && !dominated.includes(true);
  const cells = parts.map((part, at): Cell => {
    if (hidden[at] === true) {
      return HIDDEN_CELL;
    }
    const revenue = sharesShown ? roundAmount(part.revenue) : null;
    return { customers: part.customers, customerShare: shareOf(whole(part.customers), whole(total)), revenue, revenueShare: revenue === null ? null : shareOf(whole(revenue), whole(rounded)), suppressed: false };
  });
  return { cells, total };
}

/**
 * Whether a count over a population may be published when the sets can overlap (a tag, a segment): the set AND the rest of the population are at least {@link MIN_CUSTOMERS}, and so are its documents. A set with a
 * single customer, one with everybody but one, an empty one and one holding everybody are all hidden.
 *
 * @param customers Customers of the set.
 * @param population Customers of the population the set is in.
 * @param documents Documents (sales) of the customers of the set.
 * @returns `true` when the count may be published.
 */
export function publishableSet(customers: number, population: number, documents: number): boolean {
  return customers >= MIN_CUSTOMERS && population - customers >= MIN_CUSTOMERS && documents >= MIN_CUSTOMERS;
}

/** The shares of the amount of the period held by the best customers. Never an amount. */
export interface ConcentrationShares {
  /** The best {@link TOP_GROUP}: only with at least `TOP_GROUP + MIN_CUSTOMERS` customers. */
  readonly top10Share: number | null;
  /** The best tenth (at least one customer): only when the tenth and the rest are each at least {@link MIN_CUSTOMERS} and the tenth is the best ten or at least {@link TOP_GROUP} + {@link MIN_CUSTOMERS} customers (a group of 11 to 19 against the best ten would give the amount of 1 to 9 customers). */
  readonly top10PercentShare: number | null;
}

/**
 * How concentrated the amount of a population is, as shares only: the share of the best ten and of the best tenth, over the rounded total, each published only when the group and the rest are
 * large enough that the share cannot be read as the amount of a single customer, and no customer holds more than half of the group, of the rest or (with both shares out) of the group between them.
 *
 * @param revenues The exact amount of each customer, from the largest to the smallest.
 * @returns The shares.
 */
export function concentrationShares(revenues: readonly Decimal[]): ConcentrationShares {
  const count = revenues.length;
  const total = roundAmount(revenues.reduce<Decimal>((sum, value) => add(sum, value), ZERO));
  const top = (size: number): number | null => shareOf(whole(roundAmount(revenues.slice(0, size).reduce<Decimal>((sum, value) => add(sum, value), ZERO))), whole(total));
  const tenth = Math.max(1, Math.ceil(count / 10));
  // a group of customers from `from` to `to` (the list is sorted, so the first of them is the largest) of which no customer holds more than half
  const spread = (from: number, to: number): boolean => !dominates(revenues[from] as Decimal, revenues.slice(from, to).reduce<Decimal>((sum, value) => add(sum, value), ZERO));
  // a share leaves only when neither the group nor the rest is held by a customer (the total comes from the amounts of other partitions: a share of a group with a customer that dominates it is that customer's amount)
  const bestTen = count >= TOP_GROUP + MIN_CUSTOMERS && spread(0, TOP_GROUP) && spread(TOP_GROUP, count);
  const bestTenth = (tenth === TOP_GROUP || tenth >= TOP_GROUP + MIN_CUSTOMERS) && count - tenth >= MIN_CUSTOMERS && spread(0, tenth) && spread(tenth, count);
  // with both out, their difference is the group between the best ten and the best tenth: no customer may dominate that one either
  const both = bestTen && bestTenth && tenth > TOP_GROUP;
  return { top10Share: bestTen ? top(TOP_GROUP) : null, top10PercentShare: bestTenth && !(both && !spread(TOP_GROUP, tenth)) ? top(tenth) : null };
}

/**
 * The rate of return of a cohort at {@link RATE_PLACES} decimals, published only for a cohort of at least {@link MIN_RATE_COHORT} customers in which the ones who came back and the ones who did not are
 * each none or at least {@link MIN_CUSTOMERS}.
 *
 * @param members Customers of the cohort.
 * @param returned Customers of the cohort who came back.
 * @returns The rate, or `null`.
 */
export function cohortRate(members: number, returned: number): number | null {
  const away = members - returned;
  if (members < MIN_RATE_COHORT || (returned !== 0 && returned < MIN_CUSTOMERS) || (away !== 0 && away < MIN_CUSTOMERS)) {
    return null;
  }
  return toNumber(roundHalfAwayFromZero(divide(whole(returned), whole(members)), RATE_PLACES));
}
