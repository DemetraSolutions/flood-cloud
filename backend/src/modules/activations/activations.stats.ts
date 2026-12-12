import type { Document } from 'mongodb';
import { ACTIVATION_PROVIDERS } from '../../shared/security/scope/mirror-activations.ts';
import type { GroupFacts } from './activations.repository.ts';
import { monthOf, periodOf } from './activations.period.ts';
import type { YearMonth } from './activations.period.ts';
import { LINE_FLAGS } from './activations.types.ts';
import type { Line, LineFlag } from './activations.types.ts';

/** How many months the trend covers, the current one included. */
export const TREND_MONTHS = 24;

/** Most entries of each of the keyed lists (fee items, plans, devices, integrations): the keys come from the data of the groups, so the answer is bounded whatever they hold. */
export const MAX_STATS_ENTRIES = 200;

/** Most dealers of the ranking. */
export const MAX_STATS_DEALERS = 100;

/** The longest text kept as a device type or a plan key: a longer one is cut. */
const MAX_KEY_LENGTH = 64;

/** The device type counted for a device with no usable type. */
export const UNKNOWN_DEVICE = 'unknown';

/** The categories the revenue is split in. The engine has no categories of its own: they are derived here from the key of the fee items. */
export const REVENUE_CATEGORIES = Object.freeze(['plans', 'devices', 'api', 'modules', 'flite'] as const);

/** A category of revenue. */
export type RevenueCategory = (typeof REVENUE_CATEGORIES)[number];

/** The category of a fee item: `plan:*` is a plan, the extra desks and the kiosks are devices, `api` is the API service, `fliteAccount` is the fLite accounts, every other service is a module. */
export function categoryOf(key: string): RevenueCategory {
  if (key.startsWith('plan:')) {
    return 'plans';
  }
  if (key === 'extraDesk' || key === 'kiosk') {
    return 'devices';
  }
  if (key === 'fliteAccount') {
    return 'flite';
  }
  return key === 'api' ? 'api' : 'modules';
}

/** The totals of the perimeter. */
export interface StatsTotals {
  readonly groups: number;
  /** The companies with at least one place that counts. */
  readonly companies: number;
  readonly places: number;
  /** The users of the groups of the perimeter, the platform administrators excluded. */
  readonly users: number;
  /** The places left out because their company is missing or in the trash. */
  readonly excludedPlaces: number;
  /** The fLite accounts that are billed (the demo ones are never): `places` does not count them, and the revenue does. */
  readonly fliteAccounts: number;
  /** The demo fLite accounts, left out of the billing and of every figure of the statistics. */
  readonly fliteDemoExcluded: number;
}

/** One entry of a list of counts by role. */
export interface RoleCount {
  readonly role: string;
  readonly count: number;
}

/** One entry of the devices by type. */
export interface DeviceCount {
  readonly type: string;
  readonly count: number;
}

/** One entry of the places by plan: `plan` is `null` for the places with no plan, `monthlyCents` the fee of the plan itself (the other items are in the fee items). */
export interface PlanCount {
  readonly plan: string | null;
  readonly count: number;
  readonly monthlyCents: number;
}

/** One entry of the fee items: the items with the same key summed over every place that has them. */
export interface FeeItemStat {
  readonly key: string;
  readonly quantity: number;
  readonly places: number;
  readonly monthlyCents: number;
}

/** One entry of the active integrations. */
export interface IntegrationCount {
  readonly key: string;
  readonly places: number;
}

/** The revenue of the perimeter at the prices in force: the monthly fee of every place that counts and of every billed fLite account, the year as twelve months, and the split by category (`flite` is the fLite accounts). */
export interface StatsRevenue {
  readonly monthlyCents: number;
  readonly annualCents: number;
  readonly byCategory: ReadonlyArray<{ readonly category: RevenueCategory; readonly monthlyCents: number }>;
}

/** The places activated in a month (Rome) and their monthly fee, and the fLite accounts created in it with theirs (apart: `places` and `monthlyCents` are the places only). */
export interface TrendPoint {
  readonly month: string;
  readonly places: number;
  readonly monthlyCents: number;
  readonly fliteAccounts: number;
  readonly fliteMonthlyCents: number;
}

/** One dealer of the ranking: `dealerId` is `null` for the groups with no dealer. `monthlyCents` is the fee of the places and of the fLite accounts together, `fliteMonthlyCents` the share of the accounts; `places` is the places only. */
export interface DealerStat {
  readonly dealerId: string | null;
  readonly dealerName: string;
  readonly groups: number;
  readonly places: number;
  readonly monthlyCents: number;
  readonly fliteAccounts: number;
  readonly fliteMonthlyCents: number;
}

/** How many lines have a flag. */
export interface FlagCount {
  readonly flag: LineFlag;
  readonly count: number;
}

/** What `GET /v1/activations/stats` answers. Amounts are integer cents. */
export interface ActivationStats {
  readonly totals: StatsTotals;
  readonly usersByRole: readonly RoleCount[];
  readonly devices: readonly DeviceCount[];
  readonly placesByPlan: readonly PlanCount[];
  readonly feeItems: readonly FeeItemStat[];
  readonly integrations: readonly IntegrationCount[];
  readonly revenue: StatsRevenue;
  readonly trend: readonly TrendPoint[];
  /** The dealers by fee, most first; `null` unless the caller is the platform administrator with no dealer chosen. */
  readonly byDealer: readonly DealerStat[] | null;
  readonly anomalies: readonly FlagCount[];
  /** ISO instant of the computation. */
  readonly generatedAt: string;
}

/** What the accumulator needs to close the answer. */
export interface StatsContext {
  /** The groups that count. */
  readonly groups: readonly GroupFacts[];
  /** Users of the groups of the perimeter by role, with the platform administrators already left out. */
  readonly usersByRole: readonly RoleCount[];
  /** Name of the dealer of a dealer key. */
  readonly dealerName: (key: string) => string;
  /** The ranking is built only when `true`. */
  readonly ranking: boolean;
  readonly now: Date;
}

/** Collects the statistics place by place: it holds counters only, never the lines. */
export interface StatsAccumulator {
  /** Takes in a line (a place that counts), the copy of its place, its group and its dealer key. */
  add(line: Line, place: Document, group: GroupFacts, dealerKey: string): void;
  /** Takes in an fLite account that is billed (a line of the engine, with its dealer key). */
  addFlite(line: Line, dealerKey: string): void;
  /** Takes in the places left out as anomalies of a dealer. */
  excluded(count: number): void;
  /** Takes in how many demo fLite accounts the billing leaves out. */
  fliteExcluded(count: number): void;
  /** Closes the answer. */
  finish(context: StatsContext): ActivationStats;
}

/** The last `TREND_MONTHS` months up to the one of `now` (Rome), oldest first. */
export function trendMonths(now: Date): string[] {
  const current = monthOf(now);
  const months: string[] = [];
  for (let back = TREND_MONTHS - 1; back >= 0; back -= 1) {
    const index = current.year * 12 + (current.month - 1) - back;
    const month: YearMonth = { year: Math.floor(index / 12), month: (index % 12) + 1 };
    months.push(periodOf(month));
  }
  return months;
}

/** A text cut to the longest key, or the fallback when it is not a usable text. */
function keyText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, MAX_KEY_LENGTH) : fallback;
}

/** The entries of a map as a list, the largest first (ties by key), at most {@link MAX_STATS_ENTRIES}. */
function top<T extends { readonly key: string }>(entries: Iterable<T>, size: (entry: T) => number): T[] {
  return [...entries].sort((a, b) => size(b) - size(a) || a.key.localeCompare(b.key)).slice(0, MAX_STATS_ENTRIES);
}

/**
 * Builds the accumulator of the statistics for a window of trend months. The fee comes from the lines of the activations engine, so the amounts are exactly the ones the billing computes for the same places
 * (the same items, the same prices of the dealer): nothing is estimated and nothing is priced here.
 *
 * @param months The months of the trend, oldest first (see {@link trendMonths}).
 */
export function createStatsAccumulator(months: readonly string[]): StatsAccumulator {
  const companies = new Set<string>();
  let places = 0;
  let monthlyCents = 0;
  let excludedPlaces = 0;
  let fliteAccounts = 0;
  let fliteDemoExcluded = 0;
  const devices = new Map<string, number>();
  const plans = new Map<string, { plan: string | null; count: number; monthlyCents: number }>();
  const items = new Map<string, { key: string; quantity: number; places: number; monthlyCents: number }>();
  const integrations = new Map<string, number>();
  const categories = new Map<RevenueCategory, number>(REVENUE_CATEGORIES.map((category) => [category, 0]));
  const trend = new Map<string, { places: number; monthlyCents: number; fliteAccounts: number; fliteMonthlyCents: number }>(months.map((month) => [month, { places: 0, monthlyCents: 0, fliteAccounts: 0, fliteMonthlyCents: 0 }]));
  const flags = new Map<LineFlag, number>(LINE_FLAGS.map((flag) => [flag, 0]));
  const dealers = new Map<string, { places: number; monthlyCents: number; fliteAccounts: number; fliteMonthlyCents: number }>();
  const dealerOf = (key: string) => dealers.get(key) ?? { places: 0, monthlyCents: 0, fliteAccounts: 0, fliteMonthlyCents: 0 };

  return {
    add: (line, place, group, dealerKey) => {
      places += 1;
      monthlyCents += line.monthlyCents;
      companies.add(line.companyId.toHexString());
      const dealer = dealerOf(dealerKey);
      dealer.places += 1;
      dealer.monthlyCents += line.monthlyCents;
      dealers.set(dealerKey, dealer);
      for (const flag of line.flags) {
        flags.set(flag, flags.get(flag)! + 1);
      }
      const planKey = line.plan ?? '';
      const planEntry = plans.get(planKey) ?? { plan: line.plan, count: 0, monthlyCents: 0 };
      planEntry.count += 1;
      planEntry.monthlyCents += line.items.find((item) => item.key.startsWith('plan:'))?.amountCents ?? 0;
      plans.set(planKey, planEntry);
      for (const item of line.items) {
        const entry = items.get(item.key) ?? { key: item.key, quantity: 0, places: 0, monthlyCents: 0 };
        entry.quantity += item.quantity;
        entry.places += 1;
        entry.monthlyCents += item.amountCents;
        items.set(item.key, entry);
        const category = categoryOf(item.key);
        categories.set(category, categories.get(category)! + item.amountCents);
      }
      const list: unknown = place['devices'];
      if (Array.isArray(list)) {
        for (const device of list as unknown[]) {
          const type = keyText(typeof device === 'object' && device !== null ? (device as { type?: unknown }).type : undefined, UNKNOWN_DEVICE);
          devices.set(type, (devices.get(type) ?? 0) + 1);
        }
      }
      const integration = place['integrations'] as Record<string, { status?: unknown } | null> | null | undefined;
      for (const provider of ACTIVATION_PROVIDERS) {
        if (integration?.[provider]?.status === true) {
          integrations.set(provider, (integrations.get(provider) ?? 0) + 1);
        }
      }
      if (group.switches.statManager) {
        integrations.set('statmanager', (integrations.get('statmanager') ?? 0) + 1);
      }
      const point = trend.get(periodOf(monthOf(line.activatedAt)));
      if (point !== undefined) {
        point.places += 1;
        point.monthlyCents += line.monthlyCents;
      }
    },

    addFlite: (line, dealerKey) => {
      fliteAccounts += 1;
      monthlyCents += line.monthlyCents;
      const dealer = dealerOf(dealerKey);
      dealer.monthlyCents += line.monthlyCents;
      dealer.fliteAccounts += 1;
      dealer.fliteMonthlyCents += line.monthlyCents;
      dealers.set(dealerKey, dealer);
      for (const flag of line.flags) {
        flags.set(flag, flags.get(flag)! + 1);
      }
      for (const item of line.items) {
        const entry = items.get(item.key) ?? { key: item.key, quantity: 0, places: 0, monthlyCents: 0 };
        entry.quantity += item.quantity;
        entry.places += 1;
        entry.monthlyCents += item.amountCents;
        items.set(item.key, entry);
        const category = categoryOf(item.key);
        categories.set(category, categories.get(category)! + item.amountCents);
      }
      const point = trend.get(periodOf(monthOf(line.activatedAt)));
      if (point !== undefined) {
        point.fliteAccounts += 1;
        point.fliteMonthlyCents += line.monthlyCents;
      }
    },

    excluded: (count) => {
      excludedPlaces += count;
    },

    fliteExcluded: (count) => {
      fliteDemoExcluded += count;
    },

    finish: (context) => {
      const groupsOf = new Map<string, number>();
      for (const group of context.groups) {
        const key = group.dealerId === null ? 'none' : group.dealerId.toHexString();
        groupsOf.set(key, (groupsOf.get(key) ?? 0) + 1);
      }
      const ranking: DealerStat[] = context.ranking
        ? [...new Set([...groupsOf.keys(), ...dealers.keys()])]
            .map((key) => ({ dealerId: key === 'none' ? null : key, dealerName: context.dealerName(key), groups: groupsOf.get(key) ?? 0, places: dealerOf(key).places, monthlyCents: dealerOf(key).monthlyCents, fliteAccounts: dealerOf(key).fliteAccounts, fliteMonthlyCents: dealerOf(key).fliteMonthlyCents }))
            .sort((a, b) => b.monthlyCents - a.monthlyCents || a.dealerName.localeCompare(b.dealerName, 'it') || (a.dealerId ?? '').localeCompare(b.dealerId ?? ''))
            .slice(0, MAX_STATS_DEALERS)
        : [];
      return {
        totals: { groups: context.groups.length, companies: companies.size, places, users: context.usersByRole.reduce((sum, entry) => sum + entry.count, 0), excludedPlaces, fliteAccounts, fliteDemoExcluded },
        usersByRole: [...context.usersByRole].sort((a, b) => a.role.localeCompare(b.role)),
        devices: [...devices].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)).slice(0, MAX_STATS_ENTRIES),
        placesByPlan: [...plans].sort(([keyA, a], [keyB, b]) => b.count - a.count || keyA.localeCompare(keyB)).slice(0, MAX_STATS_ENTRIES).map(([, entry]) => entry),
        feeItems: top(items.values(), (entry) => entry.monthlyCents),
        integrations: top([...integrations].map(([key, count]) => ({ key, places: count })), (entry) => entry.places),
        revenue: { monthlyCents, annualCents: monthlyCents * 12, byCategory: REVENUE_CATEGORIES.map((category) => ({ category, monthlyCents: categories.get(category)! })) },
        trend: months.map((month) => ({ month, places: trend.get(month)!.places, monthlyCents: trend.get(month)!.monthlyCents, fliteAccounts: trend.get(month)!.fliteAccounts, fliteMonthlyCents: trend.get(month)!.fliteMonthlyCents })),
        byDealer: context.ranking ? ranking : null,
        anomalies: LINE_FLAGS.map((flag) => ({ flag, count: flags.get(flag)! })),
        generatedAt: context.now.toISOString(),
      };
    },
  };
}
