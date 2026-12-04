import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import type { RequestedDays } from '../semantic/scope.ts';
import { readBirthdays } from './birthdays.ts';
import type { Birthdays } from './birthdays.ts';
import { loadEligibleContacts } from './contacts.ts';
import type { ContactFacts } from './contacts.ts';
import { arrange, candidatesOf } from './directory.ts';
import type { Candidate, DirectoryPage, DirectoryQuery, DirectoryTotals } from './directory.ts';
import { readIdentification } from './identification.ts';
import type { Identification } from './identification.ts';
import { readLoyalty } from './loyalty.ts';
import type { Loyalty } from './loyalty.ts';
import { cohorts, concentration, frequency, newness, rfmBlock } from './overview.ts';
import type { Cohort, Concentration, Frequency, Newness, RfmBlock } from './overview.ts';
import { profileOf } from './profile.ts';
import type { Profile } from './profile.ts';
import { scoreRfm } from './rfm.ts';
import type { RfmResult } from './rfm.ts';
import { scanCustomers } from './scan.ts';
import type { Scan, ScanMeta } from './scan.ts';
import { TagRun, passesTagFilter } from './tag-run.ts';
import type { StaleEntry, EarnedAnswer, TagOnCustomer, TagPlan } from './tag-run.ts';

/** What every CRM read needs. */
export interface CrmEnvironment {
  readonly databases: StatsDatabases;
  /** The token context of a `crm` request. */
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly pool?: ProcessBudget | undefined;
  /** Told how far a phase of the read is (`phase` says which one). */
  readonly onProgress?: ((phase: string, progress: Parameters<ProgressListener>[0]) => void) | undefined;
  /** Tests: accounting days of every slice. */
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxCustomers?: number | undefined;
  readonly maxSliceRows?: number | undefined;
  /** Tests: customers per pass of a fact scan of the tags. */
  readonly factsChunk?: number | undefined;
  /** Tests: most customer ids of the earned candidates of one answer. */
  readonly earnedCap?: number | undefined;
}

/** The days and places of a request. */
export type CrmDays = RequestedDays & { readonly places?: readonly string[] | undefined };

/** The customers of a scan that may be profiled, with what is known of their contacts. */
export interface Eligible {
  readonly scan: Scan;
  /** The contact facts by customer id, `null` when the caller has no contact data. */
  readonly contacts: ReadonlyMap<string, ContactFacts> | null;
  /** The states of the customers that may be profiled. */
  readonly states: ReadonlyArray<Scan['states'] extends Map<string, infer S> ? S : never>;
}

/** The fields every read of the CRM takes from the environment. */
function limits(env: CrmEnvironment): Pick<CrmEnvironment, 'databases' | 'context' | 'maxTimeMs' | 'signal' | 'now' | 'requestId' | 'sliceDays' | 'clock'> {
  return { databases: env.databases, context: env.context, maxTimeMs: env.maxTimeMs, signal: env.signal, now: env.now, requestId: env.requestId, sliceDays: env.sliceDays, clock: env.clock };
}

/** Tells the progress of one phase of a read. */
function listener(env: CrmEnvironment, phase: string): ProgressListener | undefined {
  return env.onProgress === undefined ? undefined : (progress) => env.onProgress?.(phase, progress);
}

/**
 * Reads the customers and keeps the ones that may be profiled: the contact exists, is not in the trash, not deleted and has not opted out.
 *
 * @param env Databases, context and limits.
 * @param days The days and places.
 * @param mode `window` reads the profiling window, `history` the whole history.
 * @param adultsOn Only for the protected aggregates: the contacts born after this instant (minors) are left out of the customers, and the month of birth is kept only for the others (see `contactProjection`).
 * @returns The scan and the contacts that may be profiled.
 */
export async function eligible(env: CrmEnvironment, days: CrmDays, mode: 'window' | 'history', adultsOn?: Date): Promise<Eligible> {
  const { context } = env;
  const scan = await scanCustomers({ ...limits(env), request: days, mode, margin: context.crm.margin, collectRows: false, onProgress: listener(env, 'customers'), pool: env.pool, maxCustomers: env.maxCustomers, maxSliceRows: env.maxSliceRows });
  let found: Awaited<ReturnType<typeof loadEligibleContacts>>;
  try {
    found = await loadEligibleContacts(env.databases.group(context.groupId, context.cluster), [...scan.states.keys()], context.crm.contactData, { maxTimeMs: env.maxTimeMs, signal: env.signal }, adultsOn);
  } catch (error) {
    scan.release();
    throw error;
  }
  // with an instant (the protected aggregates) the minors at that instant are not customers of the read at all, in any section: the same population everywhere, so their number never comes out by difference between two sections
  return { scan, contacts: context.crm.contactData ? found : null, states: [...scan.states.values()].filter((state) => found.has(state.id) && found.get(state.id)?.minor !== true) };
}

/** The profiles of the customers with a visit in the window, with their RFM scores. */
export function profiled(base: Eligible, margin: boolean): { readonly profiles: Profile[]; readonly rfm: RfmResult } {
  const asOf = base.scan.meta.period.to;
  const profiles = base.states.filter((state) => state.visitsWindow > 0).map((state) => profileOf(state, asOf, margin));
  return { profiles, rfm: scoreRfm(profiles.map((profile) => ({ id: profile.id, recency: profile.daysSinceLastVisit, frequency: profile.visits, monetary: profile.revenueExact }))) };
}

/** The answer of the directory: a page, its totals and how the segments were scored. */
export interface CustomersAnswer {
  readonly meta: ScanMeta;
  /** The rows; with tag definitions in the request each one also has its `tags`. */
  readonly items: ReadonlyArray<DirectoryPage['items'][number] & { readonly tags?: readonly TagOnCustomer[] }>;
  readonly page: { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
  readonly totals: DirectoryTotals;
  readonly rfm: { readonly method: RfmResult['method']; readonly customers: number; readonly discriminating: { readonly recency: boolean; readonly frequency: boolean; readonly monetary: boolean } };
  /** Tags and segments that cannot be evaluated (only when the request carries tag definitions or a segment). */
  readonly stale?: readonly StaleEntry[];
  /** Earned tags found true now and not stored yet (same condition): the backend stores them. */
  readonly earned?: EarnedAnswer;
}

/** What a directory read gives: the answer and the whole filtered list (the export writes it). */
export interface CustomersRead {
  readonly answer: CustomersAnswer;
  readonly kept: readonly Candidate[];
  /** Gives back the memory the read holds (the states, the candidates). The caller calls it when the answer or the file is built. */
  readonly release: () => void;
}

/**
 * The directory of the customers: the customers with a sale in the profiling window, within the perimeter, that may be profiled; with filters, sort and the cursor page.
 *
 * @param env Databases, context and limits.
 * @param days The days and places.
 * @param query The validated query.
 * @param plan The tags of the request (see `planTags`), `null` when it carries none: the rows then have no `tags`, and the tags filter and the segment narrow the list BEFORE it is sorted and cut.
 * @param options `rowTags: false` leaves the tags of the rows out (the exports have no column for them).
 * @returns The answer and the filtered list.
 * @throws {HttpError} `404`, `422`, `503 STATS_TOO_HEAVY`, `503 BUSY`.
 */
export async function readCustomers(env: CrmEnvironment, days: CrmDays, query: DirectoryQuery, plan: TagPlan | null = null, options: { readonly rowTags: boolean } = { rowTags: true }): Promise<CustomersRead> {
  // the run registers its memory budget first: it is older than the scan of the perimeter and never waits for it
  const run = plan === null ? null : new TagRun(env, days, plan);
  let base: Eligible;
  try {
    base = await eligible(env, days, 'window');
  } catch (error) {
    run?.release();
    throw error;
  }
  const release = (): void => {
    base.scan.release();
    run?.release();
  };
  try {
    const { profiles, rfm } = profiled(base, env.context.crm.margin);
    const candidates = candidatesOf(profiles, rfm.scores, base.contacts);
    const narrowed = run === null ? candidates : await narrow(run, candidates, base.contacts, base.scan.meta.period.to);
    const { kept, totals, page } = arrange(narrowed, query);
    const items = run !== null && options.rowTags && run.request.tagging !== undefined ? await withTags(run, page.items, base.contacts) : page.items;
    return result(base, release, kept, totals, { ...page, items }, rfm, run);
  } catch (error) {
    release();
    throw error;
  }
}

/** Keeps the customers that pass the tags filter and the segment of the request. */
async function narrow(run: TagRun, candidates: readonly Candidate[], contacts: Eligible['contacts'], asOf: string): Promise<Candidate[]> {
  const { tagFilter, segment } = run.request;
  if (tagFilter === undefined && segment === undefined) {
    return [...candidates];
  }
  const has = await run.evaluate(
    candidates.map((candidate) => candidate.row.id),
    contacts,
    new Set([...(tagFilter?.ids ?? []), ...run.citedBySegment]),
  );
  const tagged = tagFilter === undefined ? [...candidates] : candidates.filter((candidate) => passesTagFilter(tagFilter, has.get(candidate.row.id)));
  if (segment === undefined) {
    return tagged;
  }
  const matching = await run.matchSegment(tagged, has, asOf);
  return tagged.filter((candidate) => matching.has(candidate.row.id));
}

/** The rows of a page with their tags. */
async function withTags(run: TagRun, items: DirectoryPage['items'], contacts: Eligible['contacts']): Promise<CustomersAnswer['items']> {
  const has = await run.evaluate(
    items.map((row) => row.id),
    contacts,
  );
  return items.map((row) => ({ ...row, tags: run.rowTags(has.get(row.id)) }));
}

/** The answer of the directory from what was arranged. */
function result(base: Eligible, release: () => void, kept: readonly Candidate[], totals: DirectoryTotals, page: Omit<DirectoryPage, 'items'> & { readonly items: CustomersAnswer['items'] }, rfm: RfmResult, run: TagRun | null): CustomersRead {
  return {
    release,
    kept,
    answer: {
      meta: base.scan.meta,
      items: page.items,
      page: { limit: page.limit, hasMore: page.hasMore, nextCursor: page.nextCursor },
      totals,
      rfm: { method: rfm.method, customers: rfm.customers, discriminating: { recency: rfm.recency.discriminating, frequency: rfm.frequency.discriminating, monetary: rfm.monetary.discriminating } },
      ...(run === null ? {} : run.answer()),
    },
  };
}

/** The answer of the overview. */
export interface OverviewAnswer {
  readonly meta: ScanMeta;
  /** New, returning and dormant customers: the whole history. */
  readonly customers: Newness;
  /** Visits of the period: counts from the whole history. */
  readonly frequency: Frequency;
  readonly concentration: Concentration;
  /** Cohorts: customers whose first purchase ever is in the window, followed in the window. */
  readonly cohorts: readonly Cohort[];
  /** RFM segments: the window. */
  readonly rfm: RfmBlock;
  /** Sales with an identified customer, by month of the period. */
  readonly identification: Identification;
  /** The loyalty cards; `null` without contact data. */
  readonly loyalty: Loyalty | null;
  /** Birthdays in the next days (count only); `null` without contact data. */
  readonly birthdays: { readonly days: number; readonly count: number } | null;
}

/**
 * The overview of the CRM: the counts of new, returning and dormant customers, the frequency and the concentration (whole history of the customers' sales), the cohorts and the RFM segments
 * (profiling window), the share of identified sales by month (all the sales of the period), and, with contact data, the loyalty block and the count of the upcoming birthdays.
 *
 * @param env Databases, context and limits.
 * @param days The days and places.
 * @param birthdayDays Days ahead of the count of the birthdays.
 * @param whole Whether the caller sees the whole group (token scope `all` and no places named), which gives the loyalty block its group balances.
 * @returns The answer.
 */
export async function readOverview(env: CrmEnvironment, days: CrmDays, birthdayDays: number, whole: boolean): Promise<OverviewAnswer> {
  const { context } = env;
  const base = await eligible(env, days, 'history');
  try {
    return await overviewOf(env, base, days, birthdayDays, whole);
  } finally {
    base.scan.release();
  }
}

/** The overview from the customers already read. */
async function overviewOf(env: CrmEnvironment, base: Eligible, days: CrmDays, birthdayDays: number, whole: boolean): Promise<OverviewAnswer> {
  const { context } = env;
  const { profiles, rfm } = profiled(base, false);
  const identification = await readIdentification({ ...limits(env), request: days, onProgress: listener(env, 'sales') });
  const { meta, calendars } = base.scan;
  const contactData = context.crm.contactData && calendars.length > 0;
  const loyalty = contactData ? await readLoyalty(env.databases.group(context.groupId, context.cluster), calendars, whole, { maxTimeMs: env.maxTimeMs, signal: env.signal }) : null;
  let birthdays: Birthdays | null = null;
  if (contactData) {
    birthdays = await readBirthdays({ databases: env.databases, context, places: days.places, days: birthdayDays, capped: false, maxTimeMs: env.maxTimeMs, signal: env.signal, now: env.now, requestId: env.requestId });
  }
  return {
    meta,
    customers: newness(base.states, meta.period.to),
    frequency: frequency(base.states),
    concentration: concentration(base.states),
    cohorts: cohorts(base.states, base.scan.maskBase, meta.period.to),
    rfm: rfmBlock(profiles, rfm),
    identification,
    loyalty,
    birthdays: birthdays === null ? null : { days: birthdayDays, count: birthdays.items.length },
  };
}
