import { formatDate, formatNumber } from '../../core/i18n/format';
import { Language } from '../../core/i18n/language';
import { Role } from '../../core/session/session.types';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { deviceTypeKey, isDeviceType } from '../diagnostics/diagnostics.types';
import { itemText, PROVIDER_KEYS, Translate } from './activations.types';

/** Counts of the places and people the statistics cover. */
export interface StatsTotals {
  readonly groups: number;
  readonly companies: number;
  readonly places: number;
  readonly users: number;
  /** Places left out of the count (missing company, another group, in the trash). */
  readonly excludedPlaces: number;
  /** fLite accounts invoiced (they are not in `places`). */
  readonly fliteAccounts: number;
  /** fLite demo accounts, left out of every figure. */
  readonly fliteDemoExcluded: number;
}

/** Users of one role (the platform administrators are not counted). */
export interface RoleCount {
  readonly role: string;
  readonly count: number;
}

/** Places that have one type of device (`unknown` for a type that is not valid). */
export interface DeviceCount {
  readonly type: string;
  readonly count: number;
}

/** Places on one plan; `plan` is `null` for the places without one. `monthlyCents` is the fee of the plan alone. */
export interface PlanCount {
  readonly plan: string | null;
  readonly count: number;
  readonly monthlyCents: number;
}

/** One item of the monthly fee summed over the places (`plan:<plan>` or a service key). */
export interface FeeTotal {
  readonly key: string;
  readonly quantity: number;
  readonly places: number;
  readonly monthlyCents: number;
}

/** Places that have one integration active. */
export interface IntegrationCount {
  readonly key: string;
  readonly places: number;
}

/** The five categories of the revenue. */
export interface CategoryRevenue {
  readonly category: string;
  readonly monthlyCents: number;
}

/** The revenue of the whole fleet, in cents. */
export interface StatsRevenue {
  readonly monthlyCents: number;
  /** Twelve times the monthly fee, as the backend computes it. */
  readonly annualCents: number;
  readonly byCategory: readonly CategoryRevenue[];
}

/** Places activated in a month (`YYYY-MM`) and their current monthly fee; the trend has 24 of them. */
export interface TrendPoint {
  readonly month: string;
  readonly places: number;
  readonly monthlyCents: number;
  /** fLite accounts created in the month. */
  readonly fliteAccounts: number;
  /** Their monthly fee. */
  readonly fliteMonthlyCents: number;
}

/** A dealer with its groups, places and monthly fee; `dealerId` is `null` for the groups without one. */
export interface DealerStats {
  readonly dealerId: string | null;
  readonly dealerName: string;
  readonly groups: number;
  /** Places, the fLite accounts not included. */
  readonly places: number;
  /** Monthly fee, the fLite accounts included. */
  readonly monthlyCents: number;
  readonly fliteAccounts: number;
  readonly fliteMonthlyCents: number;
}

/** How many places carry a flag of the statements. */
export interface AnomalyCount {
  readonly flag: string;
  readonly count: number;
}

/** `GET /v1/activations/stats`: the picture of the whole fleet (amounts in cents), computed on request. */
export interface ActivationStats {
  readonly totals: StatsTotals;
  readonly usersByRole: readonly RoleCount[];
  readonly devices: readonly DeviceCount[];
  readonly placesByPlan: readonly PlanCount[];
  readonly feeItems: readonly FeeTotal[];
  readonly integrations: readonly IntegrationCount[];
  readonly revenue: StatsRevenue;
  readonly trend: readonly TrendPoint[];
  /** `null` unless the caller is a platform administrator without a dealer filter. */
  readonly byDealer: readonly DealerStats[] | null;
  readonly anomalies: readonly AnomalyCount[];
  /** ISO instant of the computation. */
  readonly generatedAt: string;
}

/** Envelope of the response. */
export interface ActivationStatsResponse {
  readonly data: ActivationStats;
}

/** Most entries a bar chart of a long list draws (the table shows them all). */
export const TOP_ENTRIES = 10;

const ROLE_CODES: readonly Role[] = ['PSA', 'D', 'SA', 'CA', 'PA', 'E'];

/** Category of the revenue to the key of its label. */
const CATEGORY_KEYS: Readonly<Record<string, string>> = {
  plans: 'ACTIVATIONS.STATS.CATEGORY.PLANS',
  devices: 'ACTIVATIONS.STATS.CATEGORY.DEVICES',
  api: 'ACTIVATIONS.STATS.CATEGORY.API',
  modules: 'ACTIVATIONS.STATS.CATEGORY.MODULES',
  flite: 'ACTIVATIONS.STATS.CATEGORY.FLITE',
};

/**
 * The text of a fee item or integration key: a plan ("Piano basic"), a service ("Kiosk") or a
 * provider ("Qodeup"). A key that is none of them is shown as it is.
 *
 * @param t Translation function.
 * @param key Key as the backend sends it.
 */
export function statKeyText(t: Translate, key: string): string {
  if (Object.hasOwn(PROVIDER_KEYS, key)) {
    return t(PROVIDER_KEYS[key]);
  }
  return itemText(t, { key, quantity: 1, unitCents: null, amountCents: 0 });
}

/** The text of a plan; `null` is a place with no plan. */
export function planText(t: Translate, plan: string | null): string {
  return statKeyText(t, `plan:${plan ?? ''}`);
}

/** The text of a role; an unknown code is shown as it is. */
export function roleText(t: Translate, role: string): string {
  return ROLE_CODES.some((code) => code === role) ? t(`ROLE.${role}`) : role;
}

/** The text of a device type; `unknown` has its own text and any other unknown type is shown as it is. */
export function deviceText(t: Translate, type: string): string {
  if (isDeviceType(type)) {
    return t(deviceTypeKey(type));
  }
  return type === 'unknown' ? t('ACTIVATIONS.STATS.DEVICE_UNKNOWN') : type;
}

/** The text of a category of the revenue; an unknown one is shown as it is. */
export function categoryText(t: Translate, category: string): string {
  return Object.hasOwn(CATEGORY_KEYS, category) ? t(CATEGORY_KEYS[category]) : category;
}

/**
 * A share as a percentage with one decimal ("12,5%"); nothing to share gives "0%".
 *
 * @param part The part.
 * @param total The whole.
 * @param language Language of the output.
 */
export function shareText(part: number, total: number, language: Language): string {
  return formatNumber(total === 0 ? 0 : part / total, language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
}

/** A month as a short label ("dic 26"). */
export function shortMonth(month: string, language: Language): string {
  return formatDate(`${month}-15T12:00:00Z`, language, {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

/** Sum of a list of numbers. */
export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * The data of a bar chart with one series.
 *
 * @param categories Labels (already translated).
 * @param name Name of the series.
 * @param values One value per label.
 * @param labels Text next to each bar of a horizontal chart (the share of the total).
 */
export function singleSeries(
  categories: readonly string[],
  name: string,
  values: readonly number[],
  labels?: readonly string[],
): ChartData {
  return {
    categories,
    series: [{ name, values, ...(labels === undefined ? {} : { labels }) }],
  };
}
