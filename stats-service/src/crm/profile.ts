import { divide, roundHalfAwayFromZero, subtract, toNumber } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { displayName } from './text.ts';
import { daysBetween } from './dates.ts';
import type { CustomerState } from './scan.ts';

/** Where a customer stands in the period (inside what was read). */
export type Status = 'new' | 'returning' | 'dormant';
/** The statuses a request may filter on. */
export const STATUSES: readonly Status[] = ['new', 'returning', 'dormant'];

/** Margin of a customer over the window, with how much of its revenue has a known cost. */
export interface MarginFacts {
  /** Net revenue minus the average cost of the lines whose cost is known. */
  readonly amount: number;
  /** Share (0 to 1, 4 decimals) of the net revenue of the lines that carry an average cost, `null` when the customer has no net revenue. */
  readonly coverage: number | null;
}

/** The facts about a customer that every CRM output is made of (all inside the profiling window). */
export interface Profile {
  readonly id: string;
  /** The latest non-empty name copied in a sale of the perimeter, cleaned; `null` when none. */
  readonly name: string | null;
  readonly status: Status;
  readonly visits: number;
  readonly visitsInPeriod: number;
  readonly sales: number;
  readonly revenue: number;
  readonly revenueInPeriod: number;
  /** Exact revenue of the window, for sums and ranks. */
  readonly revenueExact: Decimal;
  readonly revenueInPeriodExact: Decimal;
  readonly averageTicket: number;
  readonly averagePerVisit: number;
  readonly firstVisit: string;
  readonly lastVisit: string;
  readonly daysSinceLastVisit: number;
  readonly margin: MarginFacts | null;
}

/**
 * The money of an exact decimal as a number of two decimals (half away from zero).
 *
 * @param value The exact amount.
 * @returns The number.
 */
export function money(value: Decimal): number {
  return toNumber(roundHalfAwayFromZero(value, 2));
}

/**
 * A ratio of two exact decimals rounded to a number of places, `null` when the denominator is zero.
 *
 * @param numerator The numerator.
 * @param denominator The denominator.
 * @param places Decimal places.
 * @returns The ratio.
 */
export function ratio(numerator: Decimal, denominator: Decimal, places: number): number | null {
  return denominator.m === 0n ? null : toNumber(roundHalfAwayFromZero(divide(numerator, denominator), places));
}

/** The name of a state: the part of the key after the date. */
export function nameOf(state: Pick<CustomerState, 'nameKey'>): string | null {
  return state.nameKey === null ? null : displayName(state.nameKey.slice(state.nameKey.indexOf('|') + 1));
}

/**
 * The profile of a customer that has at least one visit in the window.
 *
 * @param state The state the scan accumulated.
 * @param asOf The last day of the period: the days since the last visit are counted up to it.
 * @param margin Whether the margin is shown (the caller has `stats:read`).
 * @returns The profile.
 */
export function profileOf(state: CustomerState, asOf: string, margin: boolean): Profile {
  const status: Status = state.visitsPeriod === 0 ? 'dormant' : state.beforePeriod ? 'returning' : 'new';
  const visits = state.visitsWindow;
  const revenue = state.revenueWindow;
  const sales = state.salesWindow;
  return {
    id: state.id,
    name: nameOf(state),
    status,
    visits,
    visitsInPeriod: state.visitsPeriod,
    sales,
    revenue: money(revenue),
    revenueInPeriod: money(state.revenuePeriod),
    revenueExact: revenue,
    revenueInPeriodExact: state.revenuePeriod,
    // a profile has at least one visit and one sale: the divisors are never zero
    averageTicket: money(divide(revenue, { m: BigInt(sales), e: 0 })),
    averagePerVisit: money(divide(revenue, { m: BigInt(visits), e: 0 })),
    firstVisit: state.firstWindow as string,
    lastVisit: state.lastWindow as string,
    daysSinceLastVisit: Math.max(0, daysBetween(state.lastWindow as string, asOf)),
    margin: margin ? { amount: money(subtract(state.netWithCost, state.cost)), coverage: ratio(state.netWithCost, state.net, 4) } : null,
  };
}
