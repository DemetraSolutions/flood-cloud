/**
 * The trends of the customers (step ST23b): the CRM figures an AI client may read, in a form that cannot lead back to a person. The route that serves them is the only one of the CRM a token with
 * `customerData: 'aggregate'` reaches.
 *
 * What makes the answer safe (see `anonymity.ts` for the arithmetic):
 * - the answer is made of counts, shares and rounded amounts; there is no identifier, no name and no contact value anywhere, and a name of a tag or of a segment is never read nor written (the backend names them);
 * - the perimeter is the whole group the token reaches, one company or one place, never a free list; the period is the last months that are over, in four fixed lengths;
 * - customers under 18 at the end of the period (worked out in the database) are not customers of the read: they are in no section (overview, cohorts, RFM, birthdays, tags, segments), so the same population stands behind every figure and their number never comes out by a difference;
 * - the amounts of the overview are published by one partition only (the frequency): new and returning are counts, and a partition shows no amount when the customers it hides, taken together, are held by one of them;
 * - nothing is written, and the read is limited like every other read of the CRM (customers, memory, time).
 *
 * @module
 */
import { HttpError } from '../http/errors.ts';
import { ZERO, add, compare } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { loadPlaces } from '../semantic/scope.ts';
import { HIDDEN_CELL, MIN_CUSTOMERS, ROUND_AMOUNTS_TO, cohortRate, concentrationShares, countsOf, protectPartition, publishableSet, shareOf } from './anonymity.ts';
import type { Cell, CountCell, Part } from './anonymity.ts';
import { adultCutoff, monthIndex, monthLabel } from './dates.ts';
import type { ContactFacts } from './contacts.ts';
import { FREQUENCY_BUCKETS, cohorts } from './overview.ts';
import type { Profile } from './profile.ts';
import { RFM_SEGMENTS } from './rfm.ts';
import type { RfmScore, RfmSegment } from './rfm.ts';
import { HISTORY_FLOOR, resolveScope } from './scan.ts';
import type { Scan } from './scan.ts';
import { eligible, profiled } from './service.ts';
import type { CrmDays, CrmEnvironment, Eligible } from './service.ts';
import { TagRun, planTags } from './tag-run.ts';
import type { TagPlan, TagRunOptions } from './tag-run.ts';
import type { SegmentDefinition, TagDefinition } from './tagging.ts';
import type { TrendsRequest, TrendsSection } from './trends-schema.ts';

/** Where the issues of the tags and segments of a trends read are reported (never a preview). */
const TRENDS_TAGS: TagRunOptions = { preview: null, segmentPath: 'segments', tagFilterPath: 'tagging' };

/** What the answer says about the read: no name, no id of a customer, only the period, the window and the rules the figures follow. */
export interface TrendsMeta {
  /** The months the period covers, `YYYY-MM`. */
  readonly period: { readonly from: string; readonly to: string };
  /** The profiling window that ends with the period. */
  readonly window: { readonly from: string; readonly to: string; readonly months: number };
  /** `history`: the whole history of the sales of the customers counts (new, returning, dormant, cohorts). `window`: only the profiling window. */
  readonly horizon: 'window' | 'history';
  readonly historyFrom: string | null;
  /** The month of the first sale of a customer found by the read. */
  readonly dataSince: string | null;
  /** The places the figures cover (ids), never their names. */
  readonly places: readonly string[];
  /** Fewest customers (and documents) of a published figure. */
  readonly minCustomers: number;
  /** The amounts are multiples of this many euros. */
  readonly amountsRoundedTo: number;
}

/** A published slice with the name of the slice it counts. */
export type NamedCell<K extends string, V extends string | number> = Cell & { readonly [P in K]: V };

/** `ok`: the figures are there (some may be hidden). `insufficient`: too few customers, or no way to publish them safely: every figure is hidden. */
export type TrendsStatus = 'ok' | 'insufficient';

/** The overview: new, returning and dormant customers, how often they come and how concentrated the amount is. */
export interface OverviewTrends {
  readonly status: TrendsStatus;
  /** Customers with a visit in the period; `null` when the partition below cannot be published. */
  readonly activeCustomers: number | null;
  /** Counts only: the amounts of the customers are published by `frequency` alone, so that no partition of the same customers can be taken away from another. */
  readonly new: CountCell;
  readonly returning: CountCell;
  /** A visit before the period and none inside it, counted at the end of the period: a count only. */
  readonly dormant: { readonly customers: number | null; readonly suppressed: boolean; readonly asOf: string };
  readonly frequency: ReadonlyArray<NamedCell<'bucket', string>>;
  /** Shares only, never an amount. */
  readonly concentration: { readonly top10Share: number | null; readonly top10PercentShare: number | null };
}

/** One cohort: the customers whose first purchase ever was in a month of the window. */
export interface CohortTrend {
  readonly month: string;
  readonly customers: number | null;
  readonly suppressed: boolean;
  /** Empty for a hidden cohort; `rate` is `null` for a cohort too small to show it. */
  readonly returns: ReadonlyArray<{ readonly months: number; readonly rate: number | null; readonly complete: boolean }>;
}

/** The cohorts. */
export interface CohortsTrends {
  readonly status: TrendsStatus;
  readonly cohorts: readonly CohortTrend[];
}

/** The RFM segments. */
export interface RfmTrends {
  readonly status: TrendsStatus;
  readonly method: 'quintiles' | 'terciles';
  /** Customers scored; `null` when the segments are hidden. */
  readonly customers: number | null;
  readonly discriminating: { readonly recency: boolean; readonly frequency: boolean; readonly monetary: boolean };
  /** Always the eleven segments, in the fixed order. */
  readonly segments: ReadonlyArray<NamedCell<'segment', RfmSegment>>;
}

/** The customers born in each month: adults only, the month and never the day or the year. */
export interface BirthdaysTrends {
  /** `unavailable`: the caller has no contact data. */
  readonly status: TrendsStatus | 'unavailable';
  /** Customers of the window with a month of birth (after the minors are left out); `null` when hidden. */
  readonly withBirthDate: number | null;
  /** Always the twelve months. */
  readonly months: ReadonlyArray<{ readonly month: number; readonly customers: number | null; readonly customerShare: number | null; readonly suppressed: boolean }>;
}

/** How many customers a tag or a segment holds. */
export interface SetTrend {
  readonly id: string;
  /** `ok`: counted. `stale`: the definition cannot be evaluated any more. `unavailable`: it needs data the caller may not use. */
  readonly state: 'ok' | 'stale' | 'unavailable';
  /** Customers of the set; `null` when hidden or not counted. */
  readonly customers: number | null;
  /** Customers of the set over the customers of the population (0.1%). */
  readonly share: number | null;
  readonly suppressed: boolean;
}

/** The tags, or the segments, counted. */
export interface SetsTrends {
  readonly status: TrendsStatus;
  /** Customers of the population the sets are counted in (a visit in the window); `null` when too few. */
  readonly population: number | null;
  readonly items: readonly SetTrend[];
}

/** What each section answers. */
export interface TrendsResults {
  readonly overview: OverviewTrends;
  readonly cohorts: CohortsTrends;
  readonly rfm: RfmTrends;
  readonly birthdays: BirthdaysTrends;
  readonly tags: SetsTrends;
  readonly segments: SetsTrends;
}

/** The answer of the trends route. */
export interface TrendsAnswer<S extends TrendsSection = TrendsSection> {
  readonly section: S;
  readonly meta: TrendsMeta;
  readonly result: TrendsResults[S];
}

/** What a read decided before it starts: the request, the period in days and the places. */
export interface TrendsPlan {
  readonly request: TrendsRequest;
  /** The first and the last day of the period. */
  readonly days: { readonly from: string; readonly to: string };
  /** The places of the perimeter; `undefined` for every place the token reaches. */
  readonly places: readonly string[] | undefined;
}

/**
 * Decides the perimeter and the period of a trends read, before anything is counted: one company means its places the token reaches (`404 PLACE_NOT_FOUND` when there is none), one place is checked against the
 * token, and the period must end with the last month that is over (the accounting day of the first place decides which month that is), whatever the client says.
 *
 * @param env Databases, context and limits.
 * @param request The validated request.
 * @returns The plan.
 * @throws {HttpError} `404 PLACE_NOT_FOUND`, `404 GROUP_NOT_FOUND`, `422 VALIDATION_ERROR` when `to` is not the last month that is over.
 */
export async function planTrends(env: CrmEnvironment, request: TrendsRequest): Promise<TrendsPlan> {
  const { context } = env;
  const options = { maxTimeMs: env.maxTimeMs, signal: env.signal };
  let places: string[] | undefined = request.placeId === undefined ? undefined : [request.placeId];
  if (request.companyId !== undefined) {
    const reached = await loadPlaces(env.databases.group(context.groupId, context.cluster), context.places, undefined, context.lang, options, true);
    places = reached.filter((place) => place.companyId === request.companyId).map((place) => place.id);
    if (places.length === 0) {
      throw new HttpError(404, 'PLACE_NOT_FOUND', 'Place not found');
    }
  }
  const scope = await resolveScope(env.databases, context, { period: 'previousMonth', ...(places === undefined ? {} : { places }) }, options, env.now());
  if (request.to !== scope.days.to.slice(0, 7)) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: 'to', issue: 'notLastClosedMonth' }]);
  }
  return { request, days: { from: `${monthLabel(monthIndex(scope.days.to) - request.months + 1)}-01`, to: scope.days.to }, places };
}

const count = (value: number): Decimal => ({ m: BigInt(value), e: 0 });

/** A slice being added up. */
interface Accumulator {
  customers: number;
  documents: number;
  revenue: Decimal;
  top: Decimal;
}

const accumulator = (): Accumulator => ({ customers: 0, documents: 0, revenue: ZERO, top: ZERO });

/** Adds one customer to a slice. */
function put(slice: Accumulator, documents: number, revenue: Decimal): void {
  slice.customers += 1;
  slice.documents += documents;
  slice.revenue = add(slice.revenue, revenue);
  slice.top = compare(revenue, slice.top) > 0 ? revenue : slice.top;
}

/** The profile of a customer of the window, with no name, as the evaluation of a segment reads it. */
type Candidate = Parameters<TagRun['matchSegment']>[0][number];

/** A candidate of the evaluation of the tags and segments: the facts, never the name. */
function candidateOf(profile: Profile, scores: ReadonlyMap<string, RfmScore>, contacts: ReadonlyMap<string, ContactFacts> | null): Candidate {
  return {
    row: {
      id: profile.id,
      name: null,
      status: profile.status,
      segment: (scores.get(profile.id) as RfmScore).segment,
      visits: profile.visits,
      visitsInPeriod: profile.visitsInPeriod,
      sales: profile.sales,
      revenue: profile.revenue,
      revenueInPeriod: profile.revenueInPeriod,
      averageTicket: profile.averageTicket,
      averagePerVisit: profile.averagePerVisit,
      firstVisit: profile.firstVisit,
      lastVisit: profile.lastVisit,
      daysSinceLastVisit: profile.daysSinceLastVisit,
      ...(profile.margin === null ? {} : { margin: profile.margin }),
    },
    profile: { ...profile, name: null },
    normalizedName: '',
    contact: contacts === null ? null : (contacts.get(profile.id) as ContactFacts),
  };
}

/** What a read tells of itself. */
function metaOf(plan: TrendsPlan, scan: Scan, horizon: TrendsMeta['horizon']): TrendsMeta {
  return {
    period: { from: plan.days.from.slice(0, 7), to: plan.request.to },
    window: scan.meta.window,
    horizon,
    historyFrom: horizon === 'history' ? HISTORY_FLOOR : null,
    dataSince: scan.meta.dataSince === null ? null : scan.meta.dataSince.slice(0, 7),
    places: scan.meta.places.map((place) => place.id),
    minCustomers: MIN_CUSTOMERS,
    amountsRoundedTo: ROUND_AMOUNTS_TO,
  };
}

/** The partition of a list of customers by a key: the slices, in the order of the keys. */
function partition<T>(items: readonly T[], keys: readonly string[], keyOf: (item: T) => string, documentsOf: (item: T) => number, revenueOf: (item: T) => Decimal): Part[] {
  const slices = new Map(keys.map((key) => [key, accumulator()] as const));
  for (const item of items) {
    put(slices.get(keyOf(item)) as Accumulator, documentsOf(item), revenueOf(item));
  }
  return keys.map((key) => slices.get(key) as Accumulator);
}

/** New and returning customers among the ones with a visit in the period: counts only (no amount, so it cannot be taken away from the amounts of the frequency, which partition the same customers). */
function noveltyOf(active: readonly Eligible['states'][number][]): ReturnType<typeof protectPartition> {
  return protectPartition(
    partition(active, ['new', 'returning'], (state) => (state.beforePeriod ? 'returning' : 'new'), (state) => state.salesPeriod, () => ZERO),
    false,
  );
}

/** The overview from the customers of the whole history. */
function overviewOf(base: Eligible): OverviewTrends {
  const asOf = base.scan.meta.period.to;
  const active = base.states.filter((state) => state.visitsPeriod > 0);
  const dormant = base.states.filter((state) => state.visitsPeriod === 0 && state.beforePeriod).length;
  const hidden: OverviewTrends = {
    status: 'insufficient',
    activeCustomers: null,
    new: countsOf(HIDDEN_CELL),
    returning: countsOf(HIDDEN_CELL),
    dormant: { customers: null, suppressed: true, asOf },
    frequency: FREQUENCY_BUCKETS.map((bucket) => ({ bucket: bucket.bucket, ...HIDDEN_CELL })),
    concentration: { top10Share: null, top10PercentShare: null },
  };
  if (active.length + dormant < MIN_CUSTOMERS) {
    return hidden;
  }
  const novelty = noveltyOf(active);
  const frequency = protectPartition(
    partition(active, FREQUENCY_BUCKETS.map((bucket) => bucket.bucket), (state) => (FREQUENCY_BUCKETS.find((bucket) => state.visitsPeriod >= bucket.min && (bucket.max === null || state.visitsPeriod <= bucket.max)) as (typeof FREQUENCY_BUCKETS)[number]).bucket, (state) => state.salesPeriod, (state) => state.revenuePeriod),
    true,
  );
  const ranked = active.map((state) => state.revenuePeriod).sort((a, b) => compare(b, a));
  return {
    status: 'ok',
    activeCustomers: novelty.total,
    new: countsOf(novelty.cells[0] as Cell),
    returning: countsOf(novelty.cells[1] as Cell),
    dormant: dormant === 0 || dormant >= MIN_CUSTOMERS ? { customers: dormant, suppressed: false, asOf } : { customers: null, suppressed: true, asOf },
    frequency: FREQUENCY_BUCKETS.map((bucket, at) => ({ bucket: bucket.bucket, ...(frequency.cells[at] as Cell) })),
    concentration: concentrationShares(ranked),
  };
}

/** The cohorts of the window: a cohort is published when it has enough customers and documents; its rates only when they cannot be read as a person. */
function cohortsOf(base: Eligible): CohortsTrends {
  const members = base.states.filter((state) => state.visitsWindow > 0);
  if (members.length < MIN_CUSTOMERS) {
    return { status: 'insufficient', cohorts: [] };
  }
  const documents = new Map<string, number>();
  for (const state of members) {
    if (!state.beforeWindow) {
      const month = monthLabel(monthIndex(state.firstWindow as string));
      documents.set(month, (documents.get(month) ?? 0) + state.salesWindow);
    }
  }
  // The cohorts of the months of the period are the customers that are new in the period. When the overview hides one of new and returning (and, with it, the other), they would give it back: the overview publishes the
  // total of the active customers, so returning is the total less new. They are hidden then, whatever the length of the period.
  const periodFrom = base.scan.meta.period.from.slice(0, 7);
  const novelty = noveltyOf(base.states.filter((state) => state.visitsPeriod > 0));
  const coversNew = novelty.cells.some((cell) => cell.suppressed);
  return {
    status: 'ok',
    cohorts: cohorts(base.states, base.scan.maskBase, base.scan.meta.period.to).map((cohort): CohortTrend => {
      if (cohort.customers < MIN_CUSTOMERS || (documents.get(cohort.month) as number) < MIN_CUSTOMERS || (coversNew && cohort.month >= periodFrom)) {
        return { month: cohort.month, customers: null, suppressed: true, returns: [] };
      }
      return { month: cohort.month, customers: cohort.customers, suppressed: false, returns: cohort.returns.map((back) => ({ months: back.months, rate: cohortRate(cohort.customers, back.customers), complete: back.complete })) };
    }),
  };
}

/** The RFM segments of the customers of the window. */
function rfmOf(base: Eligible): RfmTrends {
  const { profiles, rfm } = profiled(base, false);
  const discriminating = { recency: rfm.recency.discriminating, frequency: rfm.frequency.discriminating, monetary: rfm.monetary.discriminating };
  const shut = (): RfmTrends => ({ status: 'insufficient', method: rfm.method, customers: null, discriminating, segments: RFM_SEGMENTS.map((segment) => ({ segment, ...HIDDEN_CELL })) });
  if (profiles.length < MIN_CUSTOMERS) {
    return shut();
  }
  const slices = protectPartition(
    partition(profiles, RFM_SEGMENTS, (profile) => (rfm.scores.get(profile.id) as RfmScore).segment, (profile) => profile.sales, (profile) => profile.revenueExact),
    true,
  );
  // with 10 customers or more (each with a sale) the partition is never hidden as a whole
  return { status: 'ok', method: rfm.method, customers: slices.total as number, discriminating, segments: RFM_SEGMENTS.map((segment, at) => ({ segment, ...(slices.cells[at] as Cell) })) };
}

/** The months of birth of the adult customers of the window. */
function birthdaysOf(base: Eligible): BirthdaysTrends {
  const months = Array.from({ length: 12 }, (_, at) => at + 1);
  const unpublished = (status: BirthdaysTrends['status'], suppressed: boolean): BirthdaysTrends => ({ status, withBirthDate: null, months: months.map((month) => ({ month, customers: null, customerShare: null, suppressed })) });
  if (base.contacts === null) {
    return unpublished('unavailable', false);
  }
  const contacts = base.contacts;
  const born = profiled(base, false).profiles.filter((profile) => (contacts.get(profile.id) as ContactFacts).birthMonth !== null);
  if (born.length < MIN_CUSTOMERS) {
    return unpublished('insufficient', true);
  }
  const slices = protectPartition(
    partition(born, months.map(String), (profile) => String((contacts.get(profile.id) as ContactFacts).birthMonth), (profile) => profile.sales, () => ZERO),
    false,
  );
  // with 10 customers or more (each with a sale) the partition is never hidden as a whole
  return { status: 'ok', withBirthDate: slices.total as number, months: months.map((month, at) => ({ month, customers: (slices.cells[at] as Cell).customers, customerShare: (slices.cells[at] as Cell).customerShare, suppressed: (slices.cells[at] as Cell).suppressed })) };
}

/** The count of a set among the customers of the window: published only when the set and the rest of the population are large enough. */
function setOf(id: string, members: readonly Candidate[], population: number): SetTrend {
  const documents = members.reduce((sum, member) => sum + member.profile.sales, 0);
  return publishableSet(members.length, population, documents)
    ? { id, state: 'ok', customers: members.length, share: shareOf(count(members.length), count(population)), suppressed: false }
    : { id, state: 'ok', customers: null, share: null, suppressed: true };
}

/** A set of a population too small to count anything. */
const tooFew = (id: string): SetTrend => ({ id, state: 'ok', customers: null, share: null, suppressed: true });

/** A set that is not counted, and why. */
const notCounted = (id: string, state: 'stale' | 'unavailable'): SetTrend => ({ id, state, customers: null, share: null, suppressed: false });

/** The customers of the window as candidates (the minors are not among the customers of a trends read: see `eligible`). */
function windowCandidates(base: Eligible, margin: boolean): Candidate[] {
  const { profiles, rfm } = profiled(base, margin);
  return profiles.map((profile) => candidateOf(profile, rfm.scores, base.contacts));
}

/** Whether a segment needs something the caller may not use (contact data, the margin, a tag that depends on contact data). */
function segmentUnavailable(segment: SegmentDefinition, tags: readonly TagDefinition[], context: CrmEnvironment['context']): boolean {
  const { crm } = context;
  const hidden = segment.traits.tagIds.some((id) => !crm.contactData && tags.some((tag) => tag.id === id && tag.tainted));
  return (segment.usesContactData && !crm.contactData) || (segment.usesMargin && !crm.margin) || hidden;
}

/** The tags of the request counted among the customers of the window. */
async function tagsOf(env: CrmEnvironment, plan: TrendsPlan, days: CrmDays, adultsOn: Date): Promise<TrendsAnswer<'tags'>> {
  const tagging = plan.request.tagging as NonNullable<TrendsRequest['tagging']>;
  const tagPlan = (await planTags(env, { tagging }, TRENDS_TAGS)) as TagPlan;
  // the run registers its memory budget first: it is older than the scan of the perimeter and never waits for it
  const run = new TagRun(env, days, tagPlan);
  let base: Eligible;
  try {
    base = await eligible(env, days, 'window', adultsOn);
  } catch (error) {
    run.release();
    throw error;
  }
  try {
    const candidates = windowCandidates(base, false);
    const result = await countTags(run, tagPlan, tagging.tags, candidates, base);
    return { section: 'tags', meta: metaOf(plan, base.scan, 'window'), result };
  } finally {
    base.scan.release();
    run.release();
  }
}

/** Counts the tags among the candidates. */
async function countTags(run: TagRun, tagPlan: TagPlan, asked: readonly TagDefinition[], candidates: readonly Candidate[], base: Eligible): Promise<SetsTrends> {
  const population = candidates.length;
  const seen = new Set(tagPlan.tags.map((tag) => tag.id));
  const stale = new Set(run.stale.map((entry) => entry.id));
  const enough = population >= MIN_CUSTOMERS;
  const has = enough
    ? await run.evaluate(
        candidates.map((candidate) => candidate.row.id),
        base.contacts,
      )
    : new Map<string, Map<string, never>>();
  const item = (tag: TagDefinition): SetTrend => {
    if (!seen.has(tag.id)) {
      return notCounted(tag.id, 'unavailable');
    }
    if (stale.has(tag.id)) {
      return notCounted(tag.id, 'stale');
    }
    return enough ? setOf(tag.id, candidates.filter((candidate) => (has.get(candidate.row.id) as Map<string, unknown>).has(tag.id)), population) : tooFew(tag.id);
  };
  return { status: enough ? 'ok' : 'insufficient', population: enough ? population : null, items: asked.map(item) };
}

/** One segment of the request, planned. */
interface SegmentEntry {
  readonly definition: SegmentDefinition;
  /** `null` when the segment is not counted; the run of its evaluation otherwise. */
  readonly run: TagRun | null;
  readonly state: 'ok' | 'stale' | 'unavailable';
}

/** The segments of the request counted among the customers of the window. */
async function segmentsOf(env: CrmEnvironment, plan: TrendsPlan, days: CrmDays, adultsOn: Date): Promise<TrendsAnswer<'segments'>> {
  const { tagging, segments } = plan.request as TrendsRequest & { readonly segments: readonly SegmentDefinition[] };
  const planned: SegmentEntry[] = [];
  const release = (): void => planned.forEach((entry) => entry.run?.release());
  try {
    for (const definition of segments) {
      if (segmentUnavailable(definition, tagging?.tags ?? [], env.context)) {
        planned.push({ definition, run: null, state: 'unavailable' });
        continue;
      }
      const segmentPlan = (await planTags(env, { tagging, segment: definition }, TRENDS_TAGS)) as TagPlan;
      // a run per segment: the facts of a run are read for the windows and products of ONE segment
      planned.push((segmentPlan.segment as { readonly stale: unknown }).stale === null ? { definition, run: new TagRun(env, days, segmentPlan), state: 'ok' } : { definition, run: null, state: 'stale' });
    }
    const base = await eligible(env, days, 'window', adultsOn);
    try {
      const candidates = windowCandidates(base, env.context.crm.margin);
      const population = candidates.length;
      const asOf = base.scan.meta.period.to;
      const items: SetTrend[] = [];
      for (const entry of planned) {
        const id = entry.definition.id as string;
        if (entry.run === null) {
          items.push(notCounted(id, entry.state as 'stale' | 'unavailable'));
        } else if (population < MIN_CUSTOMERS) {
          items.push(tooFew(id));
        } else {
          const has = await entry.run.evaluate(
            candidates.map((candidate) => candidate.row.id),
            base.contacts,
            new Set(entry.run.citedBySegment),
          );
          const matching = await entry.run.matchSegment(candidates, has, asOf);
          items.push(setOf(id, candidates.filter((candidate) => matching.has(candidate.row.id)), population));
        }
      }
      return { section: 'segments', meta: metaOf(plan, base.scan, 'window'), result: { status: population < MIN_CUSTOMERS ? 'insufficient' : 'ok', population: population < MIN_CUSTOMERS ? null : population, items } };
    } finally {
      base.scan.release();
    }
  } finally {
    release();
  }
}

/**
 * Reads one section of the trends. Whatever the section, the customers are the ones that may be profiled (their contact exists, is not in the trash, not deleted and has not opted out), the figures are the
 * protected ones of `anonymity.ts` and nothing in the answer names or identifies a customer.
 *
 * - `overview`, `cohorts`: the whole history of the sales of the customers (the period for new, returning, dormant and the frequency; the profiling window for the cohorts).
 * - `rfm`, `birthdays`, `tags`, `segments`: the profiling window that ends with the period.
 *
 * @param env Databases, context and limits.
 * @param plan The plan of {@link planTrends}.
 * @returns The answer.
 * @throws {HttpError} `404`, `503 STATS_TOO_HEAVY`, `503 BUSY`.
 */
export async function readTrends(env: CrmEnvironment, plan: TrendsPlan): Promise<TrendsAnswer> {
  const { section } = plan.request;
  const days: CrmDays = { from: plan.days.from, to: plan.days.to, ...(plan.places === undefined ? {} : { places: plan.places }) };
  // minors are left out at the END of the period: the same answer whatever day the question is asked
  const adultsOn = adultCutoff(plan.days.to);
  // the margin is read only for the segments that use it, and only if the token allows it
  const reading: CrmEnvironment = { ...env, context: { ...env.context, crm: { ...env.context.crm, margin: env.context.crm.margin && section === 'segments' && (plan.request.segments as readonly SegmentDefinition[]).some((segment) => segment.usesMargin) } } };
  if (section === 'tags') {
    return tagsOf(reading, plan, days, adultsOn);
  }
  if (section === 'segments') {
    return segmentsOf(reading, plan, days, adultsOn);
  }
  const history = section === 'overview' || section === 'cohorts';
  const base = await eligible(reading, days, history ? 'history' : 'window', adultsOn);
  try {
    const meta = metaOf(plan, base.scan, history ? 'history' : 'window');
    switch (section) {
      case 'overview':
        return { section, meta, result: overviewOf(base) };
      case 'cohorts':
        return { section, meta, result: cohortsOf(base) };
      case 'rfm':
        return { section, meta, result: rfmOf(base) };
      default:
        return { section, meta, result: birthdaysOf(base) };
    }
  } finally {
    base.scan.release();
  }
}
