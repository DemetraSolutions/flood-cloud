import { ZERO, add, compare as compareDecimals } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { isMonthEnd, monthIndex, monthLabel } from './dates.ts';
import { money, ratio } from './profile.ts';
import type { Profile } from './profile.ts';
import { RFM_SEGMENTS } from './rfm.ts';
import type { RfmResult, RfmSegment } from './rfm.ts';
import { bitSet } from './scan.ts';
import type { CustomerState } from './scan.ts';

/** The months a cohort is followed for. */
export const COHORT_RETURNS = [1, 3, 6, 12] as const;

/** A cohort smaller than this has no percentages (its counts are shown). */
export const MIN_COHORT_RATE = 20;

/** Frequency buckets of the visits of the period: `max` is `null` for the open one. */
export const FREQUENCY_BUCKETS = [
  { bucket: '1', min: 1, max: 1 },
  { bucket: '2-3', min: 2, max: 3 },
  { bucket: '4-9', min: 4, max: 9 },
  { bucket: '10+', min: 10, max: null },
] as const;

/** Customers and revenue of one slice of the base. */
interface Group {
  customers: number;
  revenue: Decimal;
}

const emptyGroup = (): Group => ({ customers: 0, revenue: ZERO });
const shown = (group: Group): { customers: number; revenue: number } => ({ customers: group.customers, revenue: money(group.revenue) });

/** The share of a part of a whole as an exact ratio of 4 decimals, `null` of nothing. */
const share = (part: Decimal, whole: Decimal): number | null => ratio(part, whole, 4);
const count = (value: number): Decimal => ({ m: BigInt(value), e: 0 });

/** New, returning and dormant customers: the counts of the whole history. */
export interface Newness {
  /** Customers with a visit in the period. */
  readonly active: number;
  /** First visit ever inside the period. */
  readonly new: { readonly customers: number; readonly revenue: number };
  /** A visit before the period and one inside it. */
  readonly returning: { readonly customers: number; readonly revenue: number };
  /** A visit before the period and none inside it, counted at the end of the period. */
  readonly dormant: { readonly customers: number; readonly asOf: string };
}

/** The frequency distribution of the visits of the period. */
export type Frequency = ReadonlyArray<{ readonly bucket: string; readonly min: number; readonly max: number | null; readonly customers: number; readonly revenue: number; readonly share: number | null }>;

/** How concentrated the revenue of the period is. */
export interface Concentration {
  readonly customers: number;
  readonly revenue: number;
  readonly top10: { readonly customers: number; readonly revenue: number; readonly share: number | null };
  readonly top10Percent: { readonly customers: number; readonly revenue: number; readonly share: number | null };
}

/** The return of one cohort after a number of months. */
export interface CohortReturn {
  readonly months: number;
  /** Customers of the cohort with a visit in one of the calendar months that follow the first, up to `months` of them. */
  readonly customers: number;
  /** `customers` over the cohort (4 decimals): `null` for a cohort under 20 customers. */
  readonly rate: number | null;
  /** `false` while the months to observe are not over yet (the figure can still grow). */
  readonly complete: boolean;
}

/** The customers whose first purchase ever was in a month of the window. */
export interface Cohort {
  /** `YYYY-MM` of the first purchase. */
  readonly month: string;
  readonly customers: number;
  readonly returns: readonly CohortReturn[];
}

/** The RFM block: how the customers were scored and how many each segment holds. */
export interface RfmBlock {
  readonly method: RfmResult['method'];
  readonly customers: number;
  /** Whether each dimension told customers apart (else all got the neutral score 3). */
  readonly discriminating: { readonly recency: boolean; readonly frequency: boolean; readonly monetary: boolean };
  readonly segments: ReadonlyArray<{ readonly segment: RfmSegment; readonly customers: number; readonly revenue: number; readonly share: number | null }>;
}

/** New, returning and dormant counts, from the whole history. */
export function newness(states: readonly CustomerState[], asOf: string): Newness {
  const fresh = emptyGroup();
  const again = emptyGroup();
  let dormant = 0;
  let active = 0;
  for (const state of states) {
    if (state.visitsPeriod > 0) {
      active += 1;
      const group = state.beforePeriod ? again : fresh;
      group.customers += 1;
      group.revenue = add(group.revenue, state.revenuePeriod);
    } else if (state.beforePeriod) {
      dormant += 1;
    }
  }
  return { active, new: shown(fresh), returning: shown(again), dormant: { customers: dormant, asOf } };
}

/** The frequency distribution of the visits of the period among the customers that visited. */
export function frequency(states: readonly CustomerState[]): Frequency {
  const groups = FREQUENCY_BUCKETS.map(() => emptyGroup());
  let active = 0;
  for (const state of states) {
    if (state.visitsPeriod > 0) {
      const at = FREQUENCY_BUCKETS.findIndex((bucket) => state.visitsPeriod >= bucket.min && (bucket.max === null || state.visitsPeriod <= bucket.max));
      const group = groups[at] as Group;
      group.customers += 1;
      group.revenue = add(group.revenue, state.revenuePeriod);
      active += 1;
    }
  }
  return FREQUENCY_BUCKETS.map((bucket, at) => ({ ...bucket, ...shown(groups[at] as Group), share: share(count((groups[at] as Group).customers), count(active)) }));
}

/** The share of the revenue of the period held by the 10 best customers and by the best tenth of them (at least one). */
export function concentration(states: readonly CustomerState[]): Concentration {
  const ranked = states.filter((state) => state.visitsPeriod > 0).sort((a, b) => compareDecimals(b.revenuePeriod, a.revenuePeriod) || (a.id < b.id ? -1 : 1));
  const total = ranked.reduce<Decimal>((sum, state) => add(sum, state.revenuePeriod), ZERO);
  const top = (size: number): { customers: number; revenue: number; share: number | null } => {
    const taken = ranked.slice(0, size);
    const revenue = taken.reduce<Decimal>((sum, state) => add(sum, state.revenuePeriod), ZERO);
    return { customers: taken.length, revenue: money(revenue), share: share(revenue, total) };
  };
  return { customers: ranked.length, revenue: money(total), top10: top(10), top10Percent: top(Math.max(1, Math.ceil(ranked.length / 10))) };
}

/**
 * The cohorts: customers whose first purchase ever was inside the profiling window, by month of that purchase. A customer returned after N months when it has a visit in one of the N calendar
 * months that follow its first month. A figure is complete when those months are all over at the end of the period (the month of the period end counts only when the period ends on its last day).
 * A cohort under {@link MIN_COHORT_RATE} customers shows no rate.
 *
 * @param states The customers that may be profiled, read over the whole history.
 * @param maskBase The months mask base of the scan.
 * @param periodTo The last day of the period.
 * @returns The cohorts in month order.
 */
export function cohorts(states: readonly CustomerState[], maskBase: number, periodTo: string): Cohort[] {
  const observed = monthIndex(periodTo) - (isMonthEnd(periodTo) ? 0 : 1);
  const byMonth = new Map<number, CustomerState[]>();
  for (const state of states) {
    if (state.visitsWindow > 0 && !state.beforeWindow) {
      const month = monthIndex(state.firstWindow as string);
      byMonth.set(month, [...(byMonth.get(month) ?? []), state]);
    }
  }
  return [...byMonth]
    .sort(([a], [b]) => a - b)
    .map(([month, members]) => ({
      month: monthLabel(month),
      customers: members.length,
      returns: COHORT_RETURNS.map((months) => {
        const returned = members.filter((member) => Array.from({ length: months }, (_, offset) => month + 1 + offset).some((later) => bitSet(member.mask, later - maskBase))).length;
        return { months, customers: returned, rate: members.length < MIN_COHORT_RATE ? null : share(count(returned), count(members.length)), complete: month + months <= observed };
      }),
    }));
}

/** The RFM block: the customers and the window revenue of each of the eleven segments. */
export function rfmBlock(profiles: readonly Profile[], rfm: RfmResult): RfmBlock {
  const groups = new Map<RfmSegment, Group>(RFM_SEGMENTS.map((segment) => [segment, emptyGroup()]));
  for (const profile of profiles) {
    const group = groups.get((rfm.scores.get(profile.id) as { segment: RfmSegment }).segment) as Group;
    group.customers += 1;
    group.revenue = add(group.revenue, profile.revenueExact);
  }
  return {
    method: rfm.method,
    customers: rfm.customers,
    discriminating: { recency: rfm.recency.discriminating, frequency: rfm.frequency.discriminating, monetary: rfm.monetary.discriminating },
    segments: RFM_SEGMENTS.map((segment) => ({ segment, ...shown(groups.get(segment) as Group), share: share(count((groups.get(segment) as Group).customers), count(rfm.customers)) })),
  };
}
