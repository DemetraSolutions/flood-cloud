import { ObjectId } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { divide, roundHalfAwayFromZero, toNumber } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { ELEMENT_UNITS, KEY_UNITS, MAX_GROUPS, chargeElements, createBudget, releaseBudget } from '../semantic/merge.ts';
import type { GroupBudget, ProcessBudget } from '../semantic/merge.ts';
import type { ReadOptions, RequestedDays } from '../semantic/scope.ts';
import { CATALOG_LIMITS } from './catalog.ts';
import type { CatalogWindow } from './catalog.ts';
import type { ConditionFilter } from './conditions.ts';
import type { ContactFacts } from './contacts.ts';
import { daysBetween } from './dates.ts';
import type { Candidate } from './directory.ts';
import { matchesFilter } from './evaluator.ts';
import type { ConditionContact, EvalFacts, WindowTotals } from './evaluator.ts';
import { money } from './profile.ts';
import { scanFacts } from './rule-facts.ts';
import type { CustomerFacts } from './rule-facts.ts';
import { loadStoredTags } from './tag-store.ts';
import type { StoredTags } from './tag-store.ts';
import { placeSetKey } from './tagging.ts';
import type { SegmentDefinition, TagDefinition, TaggingRequest } from './tagging.ts';

/** What a tag run needs from the environment of a CRM read. */
export interface TagRunEnvironment {
  readonly databases: StatsDatabases;
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly pool?: ProcessBudget | undefined;
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxSliceRows?: number | undefined;
  /** Tests: customers per pass over the sales. */
  readonly factsChunk?: number | undefined;
  /** Tests: most customer ids of the earned candidates of one answer ({@link CATALOG_LIMITS.earnedIds} by default). */
  readonly earnedCap?: number | undefined;
}

/** How a customer has a tag. */
export type TagOrigin = 'manual' | 'earned' | 'dynamic';

/** A tag on a customer. */
export interface TagOnCustomer {
  readonly id: string;
  readonly origin: TagOrigin;
}

/** A tag or a segment whose definition cannot be evaluated any more, and why. */
export interface StaleEntry {
  readonly kind: 'tag' | 'segment';
  /** The segment id is `null` when the backend did not send one. */
  readonly id: string | null;
  /** `place`: a place of the rule is in the trash; `product`: a product is gone or in the trash; `tag`: a tag the segment cites is not there; `window`: the window is longer than the profiling window. */
  readonly reason: 'place' | 'product' | 'tag' | 'window';
}

/** The earned tags found true now and not stored yet. */
export interface EarnedAnswer {
  readonly candidates: ReadonlyArray<{ readonly tagId: string; readonly revision: number; readonly customerIds: readonly string[] }>;
  /** More customers matched than the answer may carry: the rest is picked up by a later read. */
  readonly truncated: boolean;
}

/** What the answers of a read carry about tags. */
export interface TaggingAnswer {
  readonly stale: readonly StaleEntry[];
  readonly earned: EarnedAnswer;
}

/** The facts of the contacts by customer id, `null` when the caller has no contact data. */
export type ContactMap = ReadonlyMap<string, ContactFacts> | null;

/** A set of places the rules look at, with what the rules on it need. */
interface PlaceSet {
  readonly placeIds: readonly string[];
  readonly tags: TagDefinition[];
  readonly windows: Set<CatalogWindow>;
  readonly products: Set<string>;
  /** The facts of the customers already read. */
  readonly facts: Map<string, CustomerFacts>;
  /** The customers already read (also those with no facts). */
  readonly known: Set<string>;
  asOf: string;
}

/** The segment and what a read needs for it. */
export interface PlannedSegment {
  readonly definition: SegmentDefinition;
  readonly stale: StaleEntry['reason'] | null;
}

/** Where the `unavailable` and the preview issues are reported. */
export interface TagRunOptions {
  /** A preview refuses (`422`) what a read would report as stale: for the tag (`tag`) or the segment (`segment`) that is previewed. */
  readonly preview: 'tag' | 'segment' | null;
  /** Path of the segment in the body, for the issues. */
  readonly segmentPath: string;
  /** Path of the tags filter in the body, for the issues. */
  readonly tagFilterPath: string;
}

/** What {@link planTags} decided: the definitions that are shown and evaluated, the segment, and what cannot be evaluated. Nothing is held: a plan is made before the read starts. */
export interface TagPlan {
  /** What the read carries about tags. */
  readonly request: TaggingRequest;
  /** The tags that are shown and evaluated, in the order the backend sent them. */
  readonly tags: readonly TagDefinition[];
  readonly segment: PlannedSegment | null;
  readonly stale: ReadonlyMap<string, StaleEntry['reason']>;
}

/** The days and places a read looks at. */
export type TagDays = RequestedDays & { readonly places?: readonly string[] | undefined };

/** The facts a window with no visit holds. */
const EMPTY_TOTALS: WindowTotals = { visits: 0, sales: 0, revenue: 0, averageTicket: null };

/** The totals of a window as the conditions read them. */
function totalsOf(window: { readonly visits: number; readonly sales: number; readonly revenue: Decimal } | undefined): WindowTotals {
  return window === undefined ? EMPTY_TOTALS : { visits: window.visits, sales: window.sales, revenue: money(window.revenue), averageTicket: money(divide(window.revenue, { m: BigInt(window.sales), e: 0 })) };
}

/** The contact facts a condition may read. */
function conditionContact(contact: ContactFacts | null): ConditionContact | null {
  return contact === null ? null : { cards: contact.cards, hasEmail: contact.hasEmail, hasPhone: contact.hasPhone, points: contact.points, birthMonth: contact.birthMonth };
}

/** The quantity of each product by window, as numbers of three decimals. */
function quantities(facts: CustomerFacts): Map<string, Partial<Record<CatalogWindow, number>>> {
  return new Map([...facts.products].map(([id, byWindow]) => [id, Object.fromEntries(Object.entries(byWindow).map(([window, quantity]) => [window, toNumber(roundHalfAwayFromZero(quantity, 3))]))] as const));
}

/** The facts of a customer from the scan over a set of places. Here `window` is always present: a customer with facts has a visit in the profiling window. */
function scannedFacts(facts: CustomerFacts, asOf: string, windows: ReadonlySet<CatalogWindow>, extra: Pick<EvalFacts, 'status' | 'rfmSegment' | 'margin' | 'contact' | 'tags'> & Partial<Pick<EvalFacts, 'daysSinceLastVisit' | 'daysSinceFirstVisit'>>): EvalFacts {
  return {
    windows: Object.fromEntries([...windows].map((window) => [window, totalsOf(facts.windows[window])])),
    products: quantities(facts),
    daysSinceLastVisit: extra.daysSinceLastVisit ?? Math.max(0, daysBetween(facts.last, asOf)),
    daysSinceFirstVisit: extra.daysSinceFirstVisit ?? Math.max(0, daysBetween(facts.first, asOf)),
    status: extra.status,
    rfmSegment: extra.rfmSegment,
    margin: extra.margin,
    contact: extra.contact,
    tags: extra.tags,
  };
}

/** The status of a customer in a rule: relative to the last 30 accounting days of the set (there is no period). */
function ruleStatus(facts: CustomerFacts): string {
  const recent = facts.windows['30d']?.visits ?? 0;
  return recent === 0 ? 'dormant' : (facts.windows.window as { visits: number }).visits > recent ? 'returning' : 'new';
}

/** Reads which of some ids are in a collection of the group and whether each is in the trash. */
async function loadTrashFlags(db: ReturnType<StatsDatabases['group']>, collection: string, ids: readonly string[], options: ReadOptions): Promise<Map<string, boolean>> {
  const flags = new Map<string, boolean>();
  if (ids.length === 0) {
    return flags;
  }
  const found = await db.collection(collection).find({ _id: { $in: ids.map((id) => ObjectId.createFromHexString(id)) } }, { projection: { trash: 1 }, limit: ids.length, maxTimeMS: options.maxTimeMs, signal: options.signal }).toArray();
  for (const document of found) {
    flags.set((document['_id'] as ObjectId).toHexString(), document['trash'] === true);
  }
  return flags;
}

/** Refuses the request with `422` and the issues. */
function unprocessable(issues: ErrorDetail[]): never {
  throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
}

/**
 * The tags of one read: the definitions the backend sent, checked against the group, and the evaluation of the rules and of the segment for the customers of the reader's population.
 *
 * A run is the trust boundary for the places of the rules: the perimeter of the READER is the scope of the token (never widened); the places a rule names travel in the signed body, are checked here
 * against the places of the group (gone for good or in the trash: the rule is `stale`) and only give the facts that decide whether a customer of the reader's population HAS a tag. The visible metrics of
 * every row always stay on the reader's perimeter, and a customer that the reader's population does not hold is never read nor named. Everything is interpreted in memory from the closed catalog.
 */
export class TagRun {
  readonly #env: TagRunEnvironment;
  readonly #days: TagDays;
  /** What the read carries about tags (the filters). */
  readonly request: TaggingRequest;
  /** The tags that are shown and evaluated, in the order the backend sent them. */
  readonly tags: readonly TagDefinition[];
  readonly #sets = new Map<string, PlaceSet>();
  readonly #stale: Map<string, StaleEntry['reason']>;
  readonly #segment: PlannedSegment | null;
  readonly #earned = new Map<string, Set<string>>();
  /** What the run holds of the memory of the process. It is registered when the run is made (BEFORE the scan of the perimeter), so it is older than the scan and never waits for it. */
  readonly #budget: GroupBudget;
  #perimeter: { asOf: string; readonly customers: Map<string, CustomerFacts>; readonly known: Set<string> } | null = null;

  /**
   * @param env The environment of the read (the signal and the progress of THIS read).
   * @param days The days and places of the read.
   * @param plan What the plan decided.
   */
  constructor(env: TagRunEnvironment, days: TagDays, plan: TagPlan) {
    this.#env = env;
    this.#days = days;
    this.#budget = createBudget(MAX_GROUPS, env.pool, env.signal, Number.MAX_SAFE_INTEGER);
    this.request = plan.request;
    this.tags = plan.tags;
    this.#segment = plan.segment;
    this.#stale = new Map(plan.stale);
    for (const tag of plan.tags) {
      if (tag.kind === 'automatic' && !this.#stale.has(tag.id)) {
        const key = placeSetKey(tag.placeIds);
        const set: PlaceSet = this.#sets.get(key) ?? { placeIds: tag.placeIds, tags: [], windows: new Set<CatalogWindow>(), products: new Set<string>(), facts: new Map(), known: new Set(), asOf: '' };
        const traits = (tag.traits as NonNullable<TagDefinition['traits']>);
        set.tags.push(tag);
        traits.windows.forEach((window) => set.windows.add(window));
        traits.productIds.forEach((id) => set.products.add(id));
        if (traits.usesStatus) {
          set.windows.add('30d');
        }
        this.#sets.set(key, set);
      }
    }
  }

  /** The tags and the segment that cannot be evaluated, with the reason. */
  get stale(): StaleEntry[] {
    const entries: StaleEntry[] = this.tags.filter((tag) => this.#stale.has(tag.id)).map((tag) => ({ kind: 'tag', id: tag.id, reason: this.#stale.get(tag.id) as StaleEntry['reason'] }));
    if (this.#segment !== null && this.#segment.stale !== null) {
      entries.push({ kind: 'segment', id: this.#segment.definition.id, reason: this.#segment.stale as StaleEntry['reason'] });
    }
    return entries;
  }

  /** The tags the segment cites. */
  get citedBySegment(): readonly string[] {
    return this.#segment === null ? [] : this.#segment.definition.traits.tagIds;
  }

  /** Gives back the memory the run took. Safe to call again. */
  release(): void {
    releaseBudget(this.#budget);
  }

  /** Charges units to the process budget (waits for them, or `503 STATS_TOO_HEAVY` when the request alone cannot have them). */
  async #charge(units: number): Promise<void> {
    await chargeElements(this.#budget, Math.ceil(units / ELEMENT_UNITS));
  }

  /** Reads the facts of the customers a set has not seen yet. The memory is charged BEFORE the read. */
  async #ensure(set: PlaceSet, ids: readonly string[]): Promise<void> {
    const missing = ids.filter((id) => !set.known.has(id));
    if (missing.length === 0) {
      return;
    }
    await this.#charge(missing.length * this.#factUnits(set.windows, set.products));
    const result = await scanFacts({
      databases: this.#env.databases,
      // the places of a rule are not the reader's: the scope is the whole group, narrowed by the places the rule names (already checked against the group)
      context: { ...this.#env.context, places: 'all' as const },
      request: { period: 'today', ...(set.placeIds.length === 0 ? {} : { places: set.placeIds }) },
      customers: missing,
      windows: [...set.windows],
      products: [...set.products],
      maxTimeMs: this.#env.maxTimeMs,
      signal: this.#env.signal,
      now: this.#env.now,
      requestId: this.#env.requestId,
      sliceDays: this.#env.sliceDays,
      clock: this.#env.clock,
      maxSliceRows: this.#env.maxSliceRows,
      chunk: this.#env.factsChunk,
    });
    set.asOf = result.asOf;
    result.customers.forEach((facts, id) => set.facts.set(id, facts));
    missing.forEach((id) => set.known.add(id));
  }

  /** Units a customer holds in a fact scan: the key, the totals of each window and the quantity of each product by window. */
  #factUnits(windows: ReadonlySet<CatalogWindow>, products: ReadonlySet<string>): number {
    return KEY_UNITS + 4 * (windows.size + 1) + 2 * products.size * (windows.size + 1);
  }

  /** Whether a rule matches a customer: false when the customer has no visit in the places of the rule. */
  #ruleMatches(set: PlaceSet, tag: TagDefinition, id: string, contacts: ContactMap): boolean {
    const facts = set.facts.get(id);
    if (facts === undefined) {
      return false;
    }
    const eval_ = scannedFacts(facts, set.asOf, set.windows, { status: ruleStatus(facts), rfmSegment: null, margin: null, contact: conditionContact(contacts?.get(id) ?? null), tags: null });
    return matchesFilter(tag.filter as ConditionFilter, eval_);
  }

  /**
   * The tags of some customers: the manual ones and the earned ones stored for them, the earned ones a rule finds true now (shown as earned, and kept as candidates to be stored) and the dynamic ones
   * a rule finds true now. Only the given customers are read, nothing else.
   *
   * @param ids The customers (hex ids), all of the reader's population.
   * @param contacts The contact facts of the population, `null` without contact data.
   * @param only The tags to work out (all of them when absent).
   * @returns The tags by customer id, in the order the backend sent the definitions.
   */
  async evaluate(ids: readonly string[], contacts: ContactMap, only?: ReadonlySet<string>): Promise<Map<string, Map<string, TagOrigin>>> {
    const wanted = this.tags.filter((tag) => only === undefined || only.has(tag.id));
    const storedIds = wanted.filter((tag) => tag.kind === 'manual' || tag.mode === 'earned').map((tag) => tag.id);
    const stored: StoredTags = await loadStoredTags(this.#env.databases.group(this.#env.context.groupId, this.#env.context.cluster), storedIds, ids, { maxTimeMs: this.#env.maxTimeMs, signal: this.#env.signal }, (rows) => this.#charge(rows * 3));
    const live = new Set(wanted.filter((tag) => tag.kind === 'automatic' && !this.#stale.has(tag.id)).map((tag) => tag.id));
    for (const set of this.#sets.values()) {
      if (set.tags.some((tag) => live.has(tag.id))) {
        await this.#ensure(set, ids);
      }
    }
    const result = new Map<string, Map<string, TagOrigin>>();
    for (const id of ids) {
      const has = new Map<string, TagOrigin>();
      for (const tag of wanted) {
        const origin = stored.get(id)?.get(tag.id);
        if (tag.kind === 'manual') {
          if (origin === 'manual') {
            has.set(tag.id, 'manual');
          }
        } else if (tag.mode === 'earned' && origin === 'earned') {
          has.set(tag.id, 'earned');
        } else if (live.has(tag.id) && this.#ruleMatches(this.#sets.get(placeSetKey(tag.placeIds)) as PlaceSet, tag, id, contacts)) {
          has.set(tag.id, tag.mode === 'earned' ? 'earned' : 'dynamic');
          if (tag.mode === 'earned') {
            const found = this.#earned.get(tag.id) ?? new Set<string>();
            found.add(id);
            this.#earned.set(tag.id, found);
          }
        }
      }
      result.set(id, has);
    }
    return result;
  }

  /** The tags of a customer as the rows show them: in the order of the definitions. */
  rowTags(has: ReadonlyMap<string, TagOrigin> | undefined): TagOnCustomer[] {
    return this.tags.filter((tag) => has?.has(tag.id) === true).map((tag) => ({ id: tag.id, origin: (has as ReadonlyMap<string, TagOrigin>).get(tag.id) as TagOrigin }));
  }

  /** The earned tags found true and not stored yet, capped at {@link CATALOG_LIMITS.earnedIds} ids in all. */
  earned(): EarnedAnswer {
    const candidates: Array<{ tagId: string; revision: number; customerIds: string[] }> = [];
    let left = this.#env.earnedCap ?? CATALOG_LIMITS.earnedIds;
    let truncated = false;
    for (const tag of this.tags) {
      const found = this.#earned.get(tag.id);
      if (found === undefined) {
        continue;
      }
      const ids = [...found].sort();
      if (ids.length > left) {
        truncated = true;
      }
      const taken = ids.slice(0, left);
      left -= taken.length;
      if (taken.length > 0) {
        candidates.push({ tagId: tag.id, revision: tag.revision, customerIds: taken });
      }
    }
    return { candidates, truncated };
  }

  /** What a read answers about tags besides the rows. */
  answer(): TaggingAnswer {
    return { stale: this.stale, earned: this.earned() };
  }

  /**
   * The customers of a population that match the segment, evaluated on the perimeter of the READER (the same places as the directory, the period of the request): the window totals, the status,
   * the RFM segment, the margin (only when the caller may see it), the contact facts (only with contact data) and the tags the segment cites.
   *
   * @param population The customers that may be profiled, with their facts.
   * @param tagsOf The tags of the customers (the ones the segment cites), by customer id.
   * @param asOf The last day of the period.
   * @returns The ids that match; empty when the segment is stale.
   */
  async matchSegment(population: readonly Candidate[], tagsOf: ReadonlyMap<string, ReadonlyMap<string, TagOrigin>>, asOf: string): Promise<Set<string>> {
    const matching = new Set<string>();
    if (this.#segment === null || this.#segment.stale !== null) {
      return matching;
    }
    const { definition } = this.#segment;
    const { traits } = definition;
    const own = traits.windows.some((window) => window !== 'window') || traits.productIds.length > 0;
    const scanned = own ? await this.#perimeterFacts(population.map((candidate) => candidate.row.id), traits.windows, traits.productIds) : null;
    const windows = new Set(traits.windows);
    for (const candidate of population) {
      const { row, profile, contact } = candidate;
      const extra = {
        status: row.status,
        rfmSegment: row.segment,
        margin: profile.margin === null ? null : profile.margin.amount,
        contact: conditionContact(contact),
        tags: new Set((tagsOf.get(row.id) as ReadonlyMap<string, TagOrigin>).keys()),
        daysSinceLastVisit: row.daysSinceLastVisit,
        daysSinceFirstVisit: Math.max(0, daysBetween(row.firstVisit, asOf)),
      };
      const raw = scanned?.customers.get(row.id);
      const facts: EvalFacts =
        raw === undefined
          ? { windows: { window: totalsOf({ visits: profile.visits, sales: profile.sales, revenue: profile.revenueExact }) }, products: new Map(), ...extra }
          : scannedFacts(raw, (scanned as { asOf: string }).asOf, windows, extra);
      if (matchesFilter(definition.filter, facts)) {
        matching.add(row.id);
      }
    }
    return matching;
  }

  /** Reads the facts of the reader's population for the windows and products of the segment that the main scan does not have. */
  async #perimeterFacts(ids: readonly string[], windows: readonly CatalogWindow[], products: readonly string[]): Promise<{ readonly asOf: string; readonly customers: Map<string, CustomerFacts> }> {
    const held = (this.#perimeter ??= { asOf: '', customers: new Map(), known: new Set() });
    const missing = ids.filter((id) => !held.known.has(id));
    if (missing.length > 0) {
      await this.#charge(missing.length * this.#factUnits(new Set(windows), new Set(products)));
      const result = await scanFacts({
        databases: this.#env.databases,
        context: this.#env.context,
        request: this.#days,
        customers: missing,
        windows,
        products,
        maxTimeMs: this.#env.maxTimeMs,
        signal: this.#env.signal,
        now: this.#env.now,
        requestId: this.#env.requestId,
        sliceDays: this.#env.sliceDays,
        clock: this.#env.clock,
        maxSliceRows: this.#env.maxSliceRows,
        chunk: this.#env.factsChunk,
      });
      result.customers.forEach((facts, id) => held.customers.set(id, facts));
      missing.forEach((id) => held.known.add(id));
      held.asOf = result.asOf;
    }
    return held;
  }
}

/** The tags a tags filter holds for a customer. */
export function passesTagFilter(filter: { readonly match: 'all' | 'any'; readonly ids: readonly string[] }, has: ReadonlyMap<string, TagOrigin> | undefined): boolean {
  return filter.match === 'all' ? filter.ids.every((id) => has?.has(id) === true) : filter.ids.some((id) => has?.has(id) === true);
}

/**
 * Plans the tags of a read: refuses what the caller may not use, checks the places and the products the definitions name against the group, and decides which tags and segment are stale.
 *
 * - `422 VALIDATION_ERROR` with the issue `unavailable` when a tags filter names a tag that is not among the tags the caller may see, or a segment uses the margin without `stats:read`, contact data (or a tag
 *   that depends on it) without `contacts:read`.
 * - A place that is gone from the group or in the trash, a product that is gone or in the trash, a window longer than the profiling window, a tag the segment cites that is not there: the tag or segment is `stale`.
 *   A preview refuses these with `422` instead (saving would).
 * - Without contact data the tags that depend on it are neither evaluated nor shown (their stored rows are never read).
 *
 * @param env The environment of the read.
 * @param request The tags the read carries.
 * @param options Preview, and the paths of the issues.
 * @returns The plan, or `null` when the read carries nothing about tags.
 * @throws {HttpError} `422 VALIDATION_ERROR`.
 */
export async function planTags(env: TagRunEnvironment, request: TaggingRequest, options: TagRunOptions): Promise<TagPlan | null> {
  const { tagging, tagFilter, segment } = request;
  if (tagging === undefined && tagFilter === undefined && segment === undefined) {
    return null;
  }
  const { crm } = env.context;
  const all = tagging?.tags ?? [];
  const tags = all.filter((tag) => crm.contactData || !tag.tainted);
  const visible = new Set(tags.map((tag) => tag.id));
  const issues: ErrorDetail[] = [];
  if (options.preview === 'tag' && all.some((tag) => !visible.has(tag.id))) {
    issues.push({ field: 'tag', issue: 'unavailable' });
  }
  tagFilter?.ids.forEach((id, position) => {
    if (!visible.has(id)) {
      issues.push({ field: `${options.tagFilterPath}.ids.${String(position)}`, issue: 'unavailable' });
    }
  });
  if (segment !== undefined) {
    const hidden = segment.traits.tagIds.some((id) => !crm.contactData && all.some((tag) => tag.id === id && tag.tainted));
    if ((segment.usesContactData && !crm.contactData) || (segment.usesMargin && !crm.margin) || hidden) {
      issues.push({ field: options.segmentPath, issue: 'unavailable' });
    }
  }
  const automatic = tags.filter((tag) => tag.kind === 'automatic');
  const db = env.databases.group(env.context.groupId, env.context.cluster);
  const read = { maxTimeMs: env.maxTimeMs, signal: env.signal };
  const places = await loadTrashFlags(db, 'places', [...new Set(automatic.flatMap((tag) => tag.placeIds))], read);
  if (issues.length > 0) {
    unprocessable(issues);
  }
  const products = await loadTrashFlags(db, 'products', [...new Set([...automatic.flatMap((tag) => (tag.traits as NonNullable<TagDefinition['traits']>).productIds), ...(segment?.traits.productIds ?? [])])], read);
  const live = (id: string): boolean => products.get(id) === false;
  const stale = new Map<string, StaleEntry['reason']>();
  for (const tag of automatic) {
    const traits = tag.traits as NonNullable<TagDefinition['traits']>;
    if (tag.placeIds.some((id) => places.get(id) !== false)) {
      stale.set(tag.id, 'place');
    } else if (!traits.productIds.every(live)) {
      stale.set(tag.id, 'product');
    } else if (traits.minMonths > crm.profilingMonths) {
      stale.set(tag.id, 'window');
    }
  }
  let planned: PlannedSegment | null = null;
  if (segment !== undefined) {
    const reason = !segment.traits.productIds.every(live) ? 'product' : !segment.traits.tagIds.every((id) => visible.has(id)) ? 'tag' : segment.traits.minMonths > crm.profilingMonths ? 'window' : null;
    planned = { definition: segment, stale: reason };
  }
  if (options.preview === 'tag') {
    for (const reason of stale.values()) {
      issues.push({ field: 'tag', issue: reason });
    }
  } else if (options.preview === 'segment' && planned !== null && planned.stale !== null) {
    issues.push({ field: options.segmentPath, issue: planned.stale as string });
  }
  if (issues.length > 0) {
    unprocessable(issues);
  }
  return { request, tags, segment: planned, stale };
}
