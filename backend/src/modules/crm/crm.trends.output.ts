/**
 * The answer of the trends of the customers (step ST23c), rebuilt for an AI client. The statistics service already protects every figure (`stats-service/src/crm/anonymity.ts`); this module does not trust it: it reads the answer member by member, keeps only the members of
 * a closed list (nothing else passes, whatever the service sent), checks again the invariants of the protection (nothing published stands for fewer than {@link TRENDS_MIN_CUSTOMERS} customers, the hidden part of a partition cannot be read back from its total, amounts are
 * multiples of {@link TRENDS_AMOUNT_STEP}, shares have their decimals, a rate of return needs a large cohort) and refuses the whole answer when one of them is broken.
 *
 * Nothing here knows how to name a customer: the answer holds counts, shares and rounded amounts, and the only text in it comes from fixed lists.
 *
 * @module
 */
import { CATALOG_RFM_SEGMENTS } from './crm.catalog.ts';
import type { CrmFilter } from './crm.conditions.ts';

/** Fewest customers a published figure may stand for. Equal to the constant of the statistics service (a contract test keeps them equal). */
export const TRENDS_MIN_CUSTOMERS = 10;

/** The amounts of money are multiples of this many euros. Equal to the constant of the statistics service. */
export const TRENDS_AMOUNT_STEP = 10;

/** Fewest customers of a cohort that shows a rate of return. Equal to the constant of the statistics service. */
export const TRENDS_MIN_RATE_COHORT = 20;

/** Customers of the best group of the concentration. */
export const TRENDS_TOP_GROUP = 10;

/** Most places a trends answer names (the statistics service caps its perimeter at the same number). */
const MAX_PLACES = 1000;

/** Most rows of the cohorts (the profiling window is at most 36 months). */
const MAX_COHORTS = 36;

/** The buckets of the frequency, in the order of the answer. */
const FREQUENCY = ['1', '2-3', '4-9', '10+'] as const;

/** The lengths of the periods of the returns of a cohort, in months. */
const RETURN_MONTHS: readonly number[] = [1, 3, 6, 12];

/** First accounting day a read of the whole history starts from. Equal to the constant of the statistics service (a contract test keeps them equal). */
export const TRENDS_HISTORY_FLOOR = '2010-01-01';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const ID = /^[0-9a-f]{24}$/;

/** Thrown when an answer of the service breaks an invariant: the answer is not given. The reason is a fixed code (never a value) that goes in the log. */
export class TrendsInvariantError extends Error {
  /** The fixed code of the invariant that was broken. */
  reason: string;

  constructor(reason: string) {
    super('A trends answer broke an invariant');
    this.name = 'TrendsInvariantError';
    this.reason = reason;
  }
}

const broken = (reason: string): never => {
  throw new TrendsInvariantError(reason);
};

type Raw = Readonly<Record<string, unknown>>;

/** What the backend knows of the dates of an answer before it reads it: they all follow from the last month asked for, its length and the profiling window of the group. */
export interface TrendsExpected {
  /** The last month of the period (`YYYY-MM`). */
  readonly to: string;
  /** The first month of the period. */
  readonly periodFrom: string;
  /** The profiling window: from the day after the same day `months` months earlier, to the last day of `to`. */
  readonly window: { readonly from: string; readonly to: string; readonly months: number };
}

const pad = (value: number, size: number): string => String(value).padStart(size, '0');
const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
const monthLabel = (index: number): string => `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`;

/**
 * The dates an answer must carry, computed from what was asked and never from the answer: the period is `months` months ending with `to`; the window ends on the last day of `to` and starts the day after the same day of the month `profilingMonths` months earlier
 * (clamped to the length of that month), as the statistics service computes it.
 *
 * @param to The last month asked for (`YYYY-MM`, already validated).
 * @param months The length of the period, in months.
 * @param profilingMonths The profiling window of the group, in months.
 */
export function expectedDatesOf(to: string, months: number, profilingMonths: number): TrendsExpected {
  const year = Number(to.slice(0, 4));
  const month = Number(to.slice(5, 7));
  const index = year * 12 + (month - 1);
  const earlier = index - profilingMonths;
  const earlierYear = Math.floor(earlier / 12);
  const earlierMonth = (earlier % 12) + 1;
  const day = Math.min(daysInMonth(year, month), daysInMonth(earlierYear, earlierMonth));
  return {
    to,
    periodFrom: monthLabel(index - (months - 1)),
    window: { from: new Date(Date.UTC(earlierYear, earlierMonth - 1, day + 1)).toISOString().slice(0, 10), to: `${to}-${pad(daysInMonth(year, month), 2)}`, months: profilingMonths },
  };
}

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A member that is an object. */
const objectAt = (value: unknown, reason: string): Raw => (isRecord(value) ? value : broken(reason));

/** A member that is a list of at most `max` entries. */
const listAt = (value: unknown, reason: string, max: number): readonly unknown[] => (Array.isArray(value) && value.length <= max ? (value as unknown[]) : broken(reason));

const flagAt = (value: unknown, reason: string): boolean => (typeof value === 'boolean' ? value : broken(reason));

const textAt = (value: unknown, pattern: RegExp, reason: string): string => (typeof value === 'string' && pattern.test(value) ? value : broken(reason));

/** A member that is one of a closed list. */
const oneOf = <const T extends readonly (string | number)[]>(value: unknown, allowed: T, reason: string): T[number] => (allowed.includes(value as never) ? (value as T[number]) : broken(reason));

/** A member that must be exactly the given text (a fixed row of a fixed list). */
const exactly = (value: unknown, expected: string | undefined, reason: string): string => (typeof expected === 'string' && value === expected ? expected : broken(reason));

/** A count: a whole number, never negative. */
const countAt = (value: unknown, reason: string): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : broken(reason));

/** A count that is hidden (`null`) or published: a published count is nothing or at least {@link TRENDS_MIN_CUSTOMERS}. */
const publishedCount = (value: unknown, reason: string): number | null => {
  if (value === null) {
    return null;
  }
  const count = countAt(value, reason);
  return count === 0 || count >= TRENDS_MIN_CUSTOMERS ? count : broken(reason);
};

/** A share or a rate: between 0 and 1, with at most `places` decimals. */
const fractionAt = (value: unknown, places: number, reason: string): number | null => {
  if (value === null) {
    return null;
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 && Number(value.toFixed(places)) === value ? value : broken(reason);
};

/** An amount: a whole multiple of {@link TRENDS_AMOUNT_STEP}, never negative, or `null`. */
const amountAt = (value: unknown, reason: string): number | null => {
  if (value === null) {
    return null;
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value % TRENDS_AMOUNT_STEP === 0 ? value : broken(reason);
};

/** A slice of a partition as it is published. Every figure is `null` when the slice is hidden. */
export interface TrendCell {
  readonly customers: number | null;
  readonly customerShare: number | null;
  readonly revenue: number | null;
  readonly revenueShare: number | null;
  readonly suppressed: boolean;
}

/**
 * Reads one slice. A hidden slice has nothing in it; a published one has a count that is nothing or at least {@link TRENDS_MIN_CUSTOMERS}, shares of at most three decimals, an amount that is a multiple of {@link TRENDS_AMOUNT_STEP} and no share of the amount without the amount.
 *
 * @param raw The slice of the answer.
 * @param withRevenue Whether the slices of the partition carry an amount (a partition of birthdays has none).
 * @param reason The code of the invariant, for the log.
 */
function cellAt(raw: unknown, withRevenue: boolean, reason: string): TrendCell {
  const cell = objectAt(raw, reason);
  const suppressed = flagAt(cell['suppressed'], reason);
  const customers = publishedCount(cell['customers'], reason);
  const customerShare = fractionAt(cell['customerShare'], 3, reason);
  const revenue = withRevenue ? amountAt(cell['revenue'], reason) : null;
  const revenueShare = withRevenue ? fractionAt(cell['revenueShare'], 3, reason) : null;
  if (suppressed ? customers !== null || customerShare !== null || revenue !== null || revenueShare !== null : customers === null || (revenueShare !== null && revenue === null)) {
    return broken(reason);
  }
  return { customers, customerShare, revenue, revenueShare, suppressed };
}

/** A slice that carries only counts: the amounts of the customers are published by one partition alone. */
export interface TrendCountCell {
  readonly customers: number | null;
  readonly customerShare: number | null;
  readonly suppressed: boolean;
}

/**
 * Reads a slice of counts: as {@link cellAt} without amounts, and no amount and no share of an amount may be there at all (not even a `null` is required, but a figure is a broken invariant): the amounts of `new` and `returning` would give back, by difference
 * with the frequency (the same customers), an amount that the frequency hides.
 *
 * @param raw The slice of the answer.
 * @param reason The code of the invariant, for the log.
 */
function countCellAt(raw: unknown, reason: string): TrendCountCell {
  const cell = objectAt(raw, reason);
  if ((cell['revenue'] ?? null) !== null || (cell['revenueShare'] ?? null) !== null) {
    return broken(reason);
  }
  const { customers, customerShare, suppressed } = cellAt(cell, false, reason);
  return { customers, customerShare, suppressed };
}

/**
 * Checks what a partition makes of its hidden slices: when some are hidden and the total is published, at least two are hidden and what is left of the total once the published ones are taken away is at least {@link TRENDS_MIN_CUSTOMERS}, so the hidden part can never be read
 * back as a single customer; when the whole is hidden (`total` is `null`), every slice is hidden if `whole` says the total stands for the partition (a partition whose total is not published may still show slices).
 *
 * @param cells The slices.
 * @param total Customers of the whole partition, `null` when it is not published.
 * @param whole Whether a `null` total means that the whole partition is hidden.
 * @param reason The code of the invariant, for the log.
 */
function checkPartition(cells: readonly (TrendCell | TrendCountCell)[], total: number | null, whole: boolean, reason: string): void {
  const hidden = cells.filter((cell) => cell.suppressed).length;
  if (total === null) {
    if (whole && hidden !== cells.length) {
      broken(reason);
    }
    return;
  }
  const shown = cells.reduce((sum, cell) => sum + (cell.customers ?? 0), 0);
  if (shown > total || (hidden > 0 && (hidden < 2 || total - shown < TRENDS_MIN_CUSTOMERS))) {
    broken(reason);
  }
}

/**
 * Checks the amounts of a partition: all or nothing. When a slice that is shown has no amount (one customer holds most of it), no slice of the partition shows an amount or a share of one: two partitions of the same customers would otherwise give the missing amount back by
 * difference. Whether a customer holds most of a slice, of the hidden slices taken together or of a group of the concentration is known to the statistics service alone, which then withholds the amounts: nothing here can tell it, so the backend checks the form and the service is
 * trusted for the content (declared in the security model).
 *
 * @param cells The slices.
 * @param reason The code of the invariant, for the log.
 */
function checkAmounts(cells: readonly TrendCell[], reason: string): void {
  if (cells.some((cell) => !cell.suppressed && cell.revenue === null) && cells.some((cell) => cell.revenue !== null || cell.revenueShare !== null)) {
    broken(reason);
  }
}

/** The status of a section: figures there, or too few customers to publish any. */
const statusAt = (value: unknown, reason: string): 'ok' | 'insufficient' => oneOf(value, ['ok', 'insufficient'] as const, reason);

/** The meta of an answer: the period and the window as months and days, the places as ids, the two constants of the protection. */
export interface TrendsMeta {
  readonly period: { readonly from: string; readonly to: string };
  readonly window: { readonly from: string; readonly to: string; readonly months: number };
  readonly horizon: 'window' | 'history';
  readonly historyFrom: string | null;
  readonly dataSince: string | null;
  readonly places: readonly string[];
  readonly minCustomers: number;
  readonly amountsRoundedTo: number;
}

/**
 * Reads the meta: every date and month is compared with the one the backend computes from the request ({@link expectedDatesOf}), the history floor is the constant of the contract, the data start is a month not after the last one asked for, the places are ids only (the caller\n * checks them against the perimeter) and the constants of the protection must be the ones this backend expects. Anything else is a broken invariant, so no day or month of the answer is a value the service chose.
 *
 * @param raw The `meta` of the answer.
 * @param expected The dates computed from the request.
 */
export function metaAt(raw: unknown, expected: TrendsExpected): TrendsMeta {
  const meta = objectAt(raw, 'meta');
  const period = objectAt(meta['period'], 'meta.period');
  const window = objectAt(meta['window'], 'meta.window');
  const months = countAt(window['months'], 'meta.window');
  const horizon = oneOf(meta['horizon'], ['window', 'history'] as const, 'meta.horizon');
  // The floor of a read of the whole history is a constant of the contract: a day of the answer is never a day of a customer.
  const historyFrom = meta['historyFrom'] === (horizon === 'history' ? TRENDS_HISTORY_FLOOR : null) ? (meta['historyFrom'] as string | null) : broken('meta.historyFrom');
  // The month the data starts from: a month, never after the last one asked for (the day is not said, so it cannot be a day of birth).
  const dataSince = meta['dataSince'] === null ? null : textAt(meta['dataSince'], MONTH, 'meta.dataSince');
  // the first sale is not before the floor of the history (a month of birth would be a value the service chose) and not after the last month asked for
  if (dataSince !== null && (dataSince > expected.to || dataSince < TRENDS_HISTORY_FLOOR.slice(0, 7))) {
    broken('meta.dataSince');
  }
  const places = listAt(meta['places'], 'meta.places', MAX_PLACES).map((id) => textAt(id, ID, 'meta.places'));
  if (new Set(places).size !== places.length) {
    broken('meta.places');
  }
  if (meta['minCustomers'] !== TRENDS_MIN_CUSTOMERS || meta['amountsRoundedTo'] !== TRENDS_AMOUNT_STEP) {
    broken('meta.protection');
  }
  if (period['from'] !== expected.periodFrom || period['to'] !== expected.to) {
    broken('meta.period');
  }
  if (months !== expected.window.months || window['from'] !== expected.window.from || window['to'] !== expected.window.to) {
    broken('meta.window');
  }
  return {
    period: { from: expected.periodFrom, to: expected.to },
    window: { ...expected.window },
    horizon,
    historyFrom,
    dataSince,
    places,
    minCustomers: TRENDS_MIN_CUSTOMERS,
    amountsRoundedTo: TRENDS_AMOUNT_STEP,
  };
}

/** The overview: new, returning and dormant customers, how often they come and how concentrated the amount is. */
export interface OverviewResult {
  readonly status: 'ok' | 'insufficient';
  readonly activeCustomers: number | null;
  readonly new: TrendCountCell;
  readonly returning: TrendCountCell;
  readonly dormant: { readonly customers: number | null; readonly suppressed: boolean; readonly asOf: string };
  readonly frequency: ReadonlyArray<TrendCell & { readonly bucket: string }>;
  readonly concentration: { readonly top10Share: number | null; readonly top10PercentShare: number | null };
}

function overviewAt(raw: unknown, expected: TrendsExpected): OverviewResult {
  const result = objectAt(raw, 'overview');
  const status = statusAt(result['status'], 'overview.status');
  const active = result['activeCustomers'] === null ? null : countAt(result['activeCustomers'], 'overview.activeCustomers');
  const novelty = countCellAt(result['new'], 'overview.new');
  const returning = countCellAt(result['returning'], 'overview.returning');
  const rows = listAt(result['frequency'], 'overview.frequency', FREQUENCY.length);
  if (rows.length !== FREQUENCY.length) {
    broken('overview.frequency');
  }
  const frequency = rows.map((row, at) => {
    const entry = objectAt(row, 'overview.frequency');
    return { bucket: exactly(entry['bucket'], FREQUENCY[at], 'overview.frequency'), ...cellAt(entry, true, 'overview.frequency') };
  });
  const dormantRaw = objectAt(result['dormant'], 'overview.dormant');
  const dormantHidden = flagAt(dormantRaw['suppressed'], 'overview.dormant');
  const dormantCustomers = publishedCount(dormantRaw['customers'], 'overview.dormant');
  if (dormantHidden !== (dormantCustomers === null)) {
    broken('overview.dormant');
  }
  const concentrationRaw = objectAt(result['concentration'], 'overview.concentration');
  const top10Share = fractionAt(concentrationRaw['top10Share'], 3, 'overview.concentration');
  const top10PercentShare = fractionAt(concentrationRaw['top10PercentShare'], 3, 'overview.concentration');
  // The shares of the best customers say a person's amount unless the group and the rest are large: the best ten need twenty customers, the best tenth needs a tenth and a rest of at least the minimum, and a tenth that is the best ten (91 to 100
  // customers) or at least twenty: with both shares out, the difference of a tenth of 11 to 19 against the best ten would be the amount of 1 to 9 customers.
  const tenth = active === null ? 0 : Math.ceil(active / 10);
  const tenthAlone = tenth === TRENDS_TOP_GROUP || tenth >= TRENDS_TOP_GROUP + TRENDS_MIN_CUSTOMERS;
  if ((top10Share !== null && (active === null || active < TRENDS_TOP_GROUP + TRENDS_MIN_CUSTOMERS)) || (top10PercentShare !== null && (active === null || !tenthAlone || active - tenth < TRENDS_MIN_CUSTOMERS))) {
    broken('overview.concentration');
  }
  if (status === 'insufficient' && (active !== null || ![novelty, returning, ...frequency].every((cell) => cell.suppressed) || !dormantHidden || top10Share !== null || top10PercentShare !== null)) {
    broken('overview.status');
  }
  checkPartition([novelty, returning], active, true, 'overview.new');
  checkPartition(frequency, active, false, 'overview.frequency');
  checkAmounts(frequency, 'overview.frequency');
  return { status, activeCustomers: active, new: novelty, returning, dormant: { customers: dormantCustomers, suppressed: dormantHidden, asOf: dormantRaw['asOf'] === expected.window.to ? expected.window.to : broken('overview.dormant') }, frequency, concentration: { top10Share, top10PercentShare } };
}

/** One cohort: the customers whose first purchase was in a month of the window. */
export interface CohortResult {
  readonly month: string;
  readonly customers: number | null;
  readonly suppressed: boolean;
  readonly returns: ReadonlyArray<{ readonly months: number; readonly rate: number | null; readonly complete: boolean }>;
}

function cohortsAt(raw: unknown, expected: TrendsExpected): { readonly status: 'ok' | 'insufficient'; readonly cohorts: readonly CohortResult[] } {
  const result = objectAt(raw, 'cohorts');
  const status = statusAt(result['status'], 'cohorts.status');
  const cohorts = listAt(result['cohorts'], 'cohorts.cohorts', MAX_COHORTS).map((row): CohortResult => {
    const cohort = objectAt(row, 'cohorts.cohort');
    const suppressed = flagAt(cohort['suppressed'], 'cohorts.cohort');
    const customers = publishedCount(cohort['customers'], 'cohorts.cohort');
    const returns = listAt(cohort['returns'], 'cohorts.returns', RETURN_MONTHS.length).map((one) => {
      const back = objectAt(one, 'cohorts.returns');
      const rate = fractionAt(back['rate'], 2, 'cohorts.returns');
      // A rate over a small cohort says who came back: it needs a cohort of at least the larger of the minimum and twenty.
      if (rate !== null && (customers === null || customers < TRENDS_MIN_RATE_COHORT)) {
        broken('cohorts.rate');
      }
      return { months: oneOf(back['months'], RETURN_MONTHS as readonly number[], 'cohorts.returns'), rate, complete: flagAt(back['complete'], 'cohorts.returns') };
    });
    // A hidden cohort has no count and no return; a published one has at least the minimum.
    if (suppressed ? customers !== null || returns.length > 0 : customers === null || customers < TRENDS_MIN_CUSTOMERS) {
      broken('cohorts.cohort');
    }
    // A cohort is a month of the profiling window: between its first month and the last one of the period.
    const month = textAt(cohort['month'], MONTH, 'cohorts.cohort');
    if (month < expected.window.from.slice(0, 7) || month > expected.to) {
      broken('cohorts.cohort');
    }
    return { month, customers, suppressed, returns };
  });
  // one row per month, in strictly increasing order: a repeated or shuffled month would be a channel
  if (cohorts.some((cohort, at) => at > 0 && cohort.month <= (cohorts[at - 1] as CohortResult).month)) {
    broken('cohorts.cohort');
  }
  if (status === 'insufficient' && cohorts.length > 0) {
    broken('cohorts.status');
  }
  return { status, cohorts };
}

/** The RFM segments. */
export interface RfmResult {
  readonly status: 'ok' | 'insufficient';
  readonly method: 'quintiles' | 'terciles';
  readonly customers: number | null;
  readonly discriminating: { readonly recency: boolean; readonly frequency: boolean; readonly monetary: boolean };
  readonly segments: ReadonlyArray<TrendCell & { readonly segment: string }>;
}

function rfmAt(raw: unknown, _expected: TrendsExpected): RfmResult {
  const result = objectAt(raw, 'rfm');
  const status = statusAt(result['status'], 'rfm.status');
  const customers = result['customers'] === null ? null : publishedCount(result['customers'], 'rfm.customers');
  const discriminating = objectAt(result['discriminating'], 'rfm.discriminating');
  const rows = listAt(result['segments'], 'rfm.segments', CATALOG_RFM_SEGMENTS.length);
  if (rows.length !== CATALOG_RFM_SEGMENTS.length) {
    broken('rfm.segments');
  }
  const segments = rows.map((row, at) => {
    const entry = objectAt(row, 'rfm.segments');
    return { segment: exactly(entry['segment'], CATALOG_RFM_SEGMENTS[at], 'rfm.segments'), ...cellAt(entry, true, 'rfm.segments') };
  });
  if (status === 'insufficient' && (customers !== null || !segments.every((cell) => cell.suppressed))) {
    broken('rfm.status');
  }
  checkPartition(segments, customers, true, 'rfm.segments');
  checkAmounts(segments, 'rfm.segments');
  return {
    status,
    method: oneOf(result['method'], ['quintiles', 'terciles'] as const, 'rfm.method'),
    customers,
    discriminating: { recency: flagAt(discriminating['recency'], 'rfm.discriminating'), frequency: flagAt(discriminating['frequency'], 'rfm.discriminating'), monetary: flagAt(discriminating['monetary'], 'rfm.discriminating') },
    segments,
  };
}

/** The adult customers born in each month: the month only. */
export interface BirthdaysResult {
  readonly status: 'ok' | 'insufficient' | 'unavailable';
  readonly withBirthDate: number | null;
  readonly months: ReadonlyArray<{ readonly month: number; readonly customers: number | null; readonly customerShare: number | null; readonly suppressed: boolean }>;
}

function birthdaysAt(raw: unknown, _expected: TrendsExpected): BirthdaysResult {
  const result = objectAt(raw, 'birthdays');
  const status = oneOf(result['status'], ['ok', 'insufficient', 'unavailable'] as const, 'birthdays.status');
  const withBirthDate = result['withBirthDate'] === null ? null : publishedCount(result['withBirthDate'], 'birthdays.withBirthDate');
  const rows = listAt(result['months'], 'birthdays.months', 12);
  if (rows.length !== 12) {
    broken('birthdays.months');
  }
  const unavailable = status === 'unavailable';
  const cells = rows.map((row, at) => {
    const entry = objectAt(row, 'birthdays.months');
    const month = oneOf(entry['month'], [at + 1] as const, 'birthdays.months');
    if (unavailable) {
      // The caller has no contact data: there is nothing to count, and nothing is hidden for a reason: the month and no figure at all.
      return entry['customers'] === null && entry['customerShare'] === null && entry['suppressed'] === false ? { month, customers: null, customerShare: null, suppressed: false } : broken('birthdays.months');
    }
    const cell = cellAt(entry, false, 'birthdays.months');
    return { month, customers: cell.customers, customerShare: cell.customerShare, suppressed: cell.suppressed };
  });
  if (unavailable) {
    if (withBirthDate !== null) {
      broken('birthdays.status');
    }
  } else {
    if (status === 'insufficient' && (withBirthDate !== null || !cells.every((cell) => cell.suppressed))) {
      broken('birthdays.status');
    }
    checkPartition(cells.map((cell) => ({ ...cell, revenue: null, revenueShare: null })), withBirthDate, true, 'birthdays.months');
  }
  return { status, withBirthDate, months: cells };
}

/**
 * The state of a tag or of a segment in the answer: `ok` (counted, or hidden because it is too small), `stale` (its definition cannot be evaluated any more) or `unavailable` (it needs data the caller may not use, or its definition is not valid).
 */
export type SetState = 'ok' | 'stale' | 'unavailable';

/** What the backend knows of a tag or a segment that goes in the answer: only what comes from the library constants, the closed catalog and the kind of the definition, never free text. */
export interface SelectedSet {
  readonly id: string;
  /** The name of a library tag or segment still called as in the library (the text comes from the constants of the code); `null` for every other one. */
  readonly label: string | null;
  readonly labelSource: 'library' | 'hidden';
  /** Tags only. */
  readonly kind?: 'manual' | 'automatic';
  readonly mode?: 'dynamic' | 'earned' | null;
  /** The rule as the closed catalog checked it, `null` for a manual tag and for a definition that did not pass the check. */
  readonly rule: CrmFilter | null;
  /** Whether the definition was sent to the statistics service: one that was not is `unavailable`. */
  readonly sent: boolean;
}

/** A counted tag or segment as the answer says it. */
export interface SetItemResult {
  readonly id: string;
  readonly label: string | null;
  readonly labelSource: 'library' | 'hidden';
  readonly kind?: 'manual' | 'automatic';
  readonly mode?: 'dynamic' | 'earned' | null;
  readonly rule: Raw | null;
  readonly state: SetState;
  readonly customers: number | null;
  readonly share: number | null;
  readonly suppressed: boolean;
}

/** The tags, or the segments, counted. */
export interface SetsResult {
  readonly status: 'ok' | 'insufficient';
  readonly population: number | null;
  /** There are more definitions than the ones counted (the answer holds at most 20 tags and 10 segments). */
  readonly more: boolean;
  readonly items: readonly SetItemResult[];
}

/** The rule of a definition copied member by member (the catalog already checked every value): never an object of the database as it is. */
function ruleOf(filter: CrmFilter | null): Raw | null {
  if (filter === null) {
    return null;
  }
  return {
    match: filter.match,
    groups: filter.groups.map((group) => ({
      match: group.match,
      conditions: group.conditions.map((condition) => ({
        measure: condition.measure,
        operator: condition.operator,
        ...(condition.value === undefined ? {} : { value: Array.isArray(condition.value) ? [...(condition.value as readonly string[])] : condition.value }),
        ...(condition.valueTo === undefined ? {} : { valueTo: condition.valueTo }),
        ...(condition.window === undefined ? {} : { window: condition.window }),
        ...(condition.param === undefined ? {} : { param: condition.param }),
      })),
    })),
  };
}

/** The item of a definition that was counted by nobody. */
const uncounted = (selected: SelectedSet, state: SetState): SetItemResult => ({
  id: selected.id,
  label: selected.label,
  labelSource: selected.labelSource,
  ...(selected.kind === undefined ? {} : { kind: selected.kind, mode: selected.mode ?? null }),
  rule: ruleOf(selected.rule),
  state,
  customers: null,
  share: null,
  suppressed: false,
});

/**
 * Builds the answer of the tags or of the segments: the counts of the service, one per definition that was sent, with what the backend knows of each. The service must have counted exactly the definitions that were sent, each once. A count is published only if the set and the rest of the
 * population are both at least {@link TRENDS_MIN_CUSTOMERS}; a hidden or uncounted one has no figure.
 *
 * @param raw The `result` of the answer, `null` when nothing was sent (no definition to count).
 * @param selected The definitions chosen for the answer, in the order they go out.
 * @param more Whether there are more definitions than the ones chosen.
 */
export function setsAt(raw: unknown, selected: readonly SelectedSet[], more: boolean): SetsResult {
  if (raw === null) {
    return { status: 'ok', population: null, more, items: selected.map((one) => uncounted(one, 'unavailable')) };
  }
  const result = objectAt(raw, 'sets');
  const status = statusAt(result['status'], 'sets.status');
  const population = result['population'] === null ? null : countAt(result['population'], 'sets.population');
  if (population !== null && population < TRENDS_MIN_CUSTOMERS) {
    broken('sets.population');
  }
  const sentIds = selected.filter((one) => one.sent).map((one) => one.id);
  const rows = listAt(result['items'], 'sets.items', sentIds.length);
  const counted = new Map<string, Raw>();
  for (const row of rows) {
    const entry = objectAt(row, 'sets.items');
    const id = textAt(entry['id'], ID, 'sets.items');
    if (!sentIds.includes(id) || counted.has(id)) {
      broken('sets.items');
    }
    counted.set(id, entry);
  }
  if (counted.size !== sentIds.length || (status === 'insufficient' && population !== null)) {
    broken('sets.items');
  }
  const items = selected.map((one): SetItemResult => {
    if (!one.sent) {
      return uncounted(one, 'unavailable');
    }
    const entry = counted.get(one.id) as Raw;
    const state = oneOf(entry['state'], ['ok', 'stale', 'unavailable'] as const, 'sets.items');
    const suppressed = flagAt(entry['suppressed'], 'sets.items');
    const customers = entry['customers'] === null ? null : countAt(entry['customers'], 'sets.items');
    const share = fractionAt(entry['share'], 3, 'sets.items');
    if (state !== 'ok' ? suppressed || customers !== null || share !== null : suppressed ? customers !== null || share !== null : customers === null || share === null || population === null || customers < TRENDS_MIN_CUSTOMERS || population - customers < TRENDS_MIN_CUSTOMERS) {
      broken('sets.items');
    }
    return { ...uncounted(one, state), customers, share, suppressed };
  });
  return { status, population, more, items };
}

/** The sections that are not about the tags and the segments, read from the `result` of the answer. */
export const RESULT_READERS = Object.freeze({ overview: overviewAt, cohorts: cohortsAt, rfm: rfmAt, birthdays: birthdaysAt });
