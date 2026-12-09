import { MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import type { StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { DEFAULT_TIME_ZONE, resolveDayStart } from './accounting-day.ts';
import type { DayStartSource } from './accounting-day.ts';
import { OBJECT_ID_PATTERN } from '../db/names.ts';
import { CATEGORY_DIMENSIONS, dimensionOf, extraFieldsOf, measureOf } from './catalog.ts';
import type { DimensionContext, MeasureName } from './catalog.ts';
import { OTHERS, accumulatorsOf, compileDocumentPipeline, compileLogPipeline, compilePipeline, compileWinPipeline } from './compile.ts';
import type { CompiledQuery } from './compile.ts';
import { MAX_DISTINCT_ELEMENTS, MAX_GROUPS, ProcessBudget, QueryMerge, admit, createBudget, deriveGroups, releaseBudget } from './merge.ts';
import type { QueryRequest } from './query.schema.ts';
import { NO_LINE_REFERENCE } from './normalize.ts';
import type { LineReference } from './normalize.ts';
import { MAX_EMBEDDED_IDS, cleanLabel, loadBundleCosts, loadCategories, loadCompanyNames, loadProductLabels, loadUsers } from './reference.ts';
import type { BundleCosts, CategoryReference, UserReference } from './reference.ts';
import { buildCalendars, loadGroupSettings, loadPlaces, resolveDays } from './scope.ts';
import type { GroupStatsSettings, PlaceCalendar, PlaceRecord, ReferenceRequest } from './scope.ts';
import type { ReferenceName } from './reference-period.ts';
import { INITIAL_SLICE_DAYS, nextSliceDays, periodDays, sliceCalendars } from './slices.ts';
import type { ActiveCalendar, DayRange } from './slices.ts';

/** The rows of one query with their totals. */
export interface QueryResult {
  /** One object per group: the dimension values, `<dimension>Label` where a name is known and the measures. The last row may be `__others__`. */
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** Every measure over all the groups (the rows beyond the limit included). */
  readonly totals: Readonly<Record<string, number>>;
  /** Whether more groups than the limit existed (the rest is in the `__others__` row). */
  readonly truncated: boolean;
}

/** The filters of the request as the report shows them: names, never client text. */
export interface MetaFilters {
  /** Name of each category asked for (the id when the catalog does not have it any more). */
  readonly categories?: readonly string[];
  /** Label of each operator asked for, `null` when the user does not exist in the group. */
  readonly operators?: ReadonlyArray<string | null>;
  /** Label of each sender asked for, `null` when the user does not exist in the group. */
  readonly sentBy?: ReadonlyArray<string | null>;
  /** How many customers the request filters on (never their ids or names). */
  readonly customers?: number;
  readonly freeProduct?: 'only' | 'exclude';
  /** Only the lines of tobacco, games and monopoly: it narrows the line queries of the request; the win queries (TGM by nature) are unaffected. */
  readonly tgm?: true;
}

/**
 * The filters of the request as the answer shows them. A user is named only when the rows of THIS answer name him (the users read are exactly those), so a
 * filter never reveals the name of someone the answer does not contain; anyone else is `null`.
 */
function filtersMeta(requested: NonNullable<QueryRequest['filters']>, categories: readonly string[] | undefined, users: UserReference): MetaFilters {
  const label = (id: string): string | null => users.names.get(id) ?? null;
  return {
    ...(categories === undefined ? {} : { categories }),
    ...(requested.operators === undefined ? {} : { operators: requested.operators.map(label) }),
    ...(requested.sentBy === undefined ? {} : { sentBy: requested.sentBy.map(label) }),
    ...(requested.customers === undefined ? {} : { customers: requested.customers.length }),
    ...(requested.freeProduct === undefined ? {} : { freeProduct: requested.freeProduct }),
    ...(requested.tgm === undefined ? {} : { tgm: true as const }),
  };
}

/** What the answer says about how it was computed. */
export interface QueryMeta {
  /** Where the numbers come from: the raw sales (the precomputed summaries of step ST14 will say `summary`). */
  readonly source: 'raw';
  /** Time zone of the first place: the one days and hours are read in when places differ. */
  readonly timezone: string;
  readonly places: ReadonlyArray<{ readonly id: string; /** Name of the place, `null` when it has none. */ readonly name: string | null; readonly timezone: string; readonly dayStart: string; readonly dayStartSource: DayStartSource }>;
  /** The accounting days the request covers, resolved for the first place (for a relative period each place may be on a different day): the days given when there are any. */
  readonly period: { readonly from: string; readonly to: string };
  /** Side A of a comparison by reference: what its period refers to (`previous`, `previousYear`). */
  readonly reference?: ReferenceName;
  /** Side A of a comparison by reference while the last day of side B is still in progress in the first place: the instant (ISO) the last day of A is read up to. */
  readonly cut?: string;
  /** The earliest start and the latest end of the instants read, `null` when nothing is read. */
  readonly range: { readonly start: string; readonly end: string } | null;
  /** Modality UM. */
  readonly um: boolean;
  /** The filters of the request with their names; absent when the request has none. */
  readonly filters?: MetaFilters;
}

/** The data of the answer. */
export interface QueryResponse {
  readonly meta: QueryMeta;
  /** The result of each query by its id. */
  readonly results: Readonly<Record<string, QueryResult>>;
}

/** What {@link executeQuery} needs. */
export interface ExecuteInput {
  readonly databases: StatsDatabases;
  /** The validated context of the token: group, cluster, scope of places, modality UM, language. */
  readonly context: StatsRequestContext;
  readonly request: QueryRequest;
  /**
   * Side A of a comparison by reference: what the days of `request` refer to and the request of side B they derive from (then the request has no `from`, `to` or `period`).
   * Only the comparison sets it.
   */
  readonly reference?: ReferenceRequest;
  /** `maxTimeMS` of every read. */
  readonly maxTimeMs: number;
  /** Aborts the reads when the client leaves. */
  readonly signal: AbortSignal;
  /** Current time in milliseconds (the clock a relative period is resolved with). */
  readonly now: () => number;
  /** Accounting days of EVERY slice: a fixed size (tests). When absent the size is adaptive: it starts at {@link INITIAL_SLICE_DAYS} and follows the time of each slice. A slice that is too heavy is halved down to one day either way. */
  readonly sliceDays?: number;
  /** Monotonic milliseconds, to time the slices (`performance.now` by default). */
  readonly clock?: () => number;
  /** Most distinct group keys the queries may hold together ({@link MAX_GROUPS} by default). */
  readonly maxGroups?: number;
  /** Most elements the distinct sets (customers) may hold together ({@link MAX_DISTINCT_ELEMENTS} by default). */
  readonly maxElements?: number;
  /** The memory of the merged groups of the whole process: every running request takes its units from it (a private one when absent). */
  readonly pool?: ProcessBudget;
  /**
   * Groups to add to the merges of the (not derived) queries instead of reading anything: `query id -> groups` as {@link PreparedQuery.runCollecting} gives them. The map is read when the
   * run starts, so a caller can fill it after preparing. The advanced report uses it to add up, exactly, the levels it read place by place.
   */
  readonly inject?: ReadonlyMap<string, readonly Document[]>;
  /**
   * What the requests of one report share, read once: the settings of the group, the places, the catalog of categories, the costs of the bundles. The first request that needs
   * one reads it and keeps it here; the others take it. Only requests of the same group and language, whose places are among the ones the cache holds, may share one.
   */
  readonly cache?: PrepareCache;
  /** Id of the HTTP request, sent as the `comment` of every aggregation so an operator can find it in `currentOp` and the profiler. */
  readonly requestId?: string;
}

/** How far a run is: slices read and slices planned (the plan grows when a slice is halved). */
export interface Progress {
  readonly done: number;
  readonly total: number;
}

/** Called before the first slice (with `done: 0`) and after every slice. */
export type ProgressListener = (progress: Progress) => void;

/** MongoDB error code of an operation that passed `maxTimeMS` (`MaxTimeMSExpired`). */
const MAX_TIME_EXPIRED = 50;

const NO_CATEGORIES: CategoryReference = { names: new Map(), foodIds: [], beverageIds: [], tgmIds: {}, feeIds: [], fees: [] };

/** A result with no rows: every total is `0`. */
function emptyResult(query: CompiledQuery): QueryResult {
  return { rows: [], totals: Object.fromEntries(query.measures.map((measure) => [measure, 0])), truncated: false };
}

/** The numbers of a document without a negative zero (a float residue that rounds to `-0`). */
function cleanNumbers(document: Document, measures: readonly string[]): Record<string, unknown> {
  const clean: Record<string, unknown> = { ...document };
  for (const measure of measures) {
    if (clean[measure] === 0) {
      clean[measure] = 0;
    }
  }
  return clean;
}

/** MongoDB codes of a read whose answer is too big to hold: the `$facet` passed its output limit (`4031700`) or the 16 MB of a document (`BSONObjectTooLarge`). */
const TOO_BIG_CODES: readonly number[] = [4031700, 10334];

/** Whether a failure of a read says that a SMALLER read could succeed: it passed its time limit or its answer was too big. */
export function isTooHeavy(error: unknown): boolean {
  return error instanceof MongoServerError && (error.code === MAX_TIME_EXPIRED || TOO_BIG_CODES.includes(error.code as number));
}

/** The one aggregation of a slice on a collection of the group: its single output document. */
async function aggregate(db: ReturnType<StatsDatabases['group']>, collection: string, pipeline: Document[], maxTimeMs: number, signal: AbortSignal, comment: string): Promise<Document> {
  const [facet] = await db.collection(collection).aggregate(pipeline, { maxTimeMS: maxTimeMs, allowDiskUse: true, signal, comment }).toArray();
  return facet as Document;
}

/** The reference data a report reads once and its requests share (see {@link ExecuteInput.cache}). */
export interface PrepareCache {
  settings?: GroupStatsSettings;
  /** The places of the first request that read them; a later request takes the ones it asks for. */
  places?: readonly PlaceRecord[];
  categories?: CategoryReference;
  bundleCosts?: BundleCosts;
}

/** The value of a field of the cache, read (and kept) by `load` when it is not there yet. */
async function cached<K extends keyof PrepareCache>(cache: PrepareCache | undefined, key: K, load: () => Promise<NonNullable<PrepareCache[K]>>): Promise<NonNullable<PrepareCache[K]>> {
  const held = cache?.[key];
  if (held !== undefined) {
    return held as NonNullable<PrepareCache[K]>;
  }
  const value = await load();
  if (cache !== undefined) {
    cache[key] = value;
  }
  return value;
}

/** A place of the perimeter as the reports that group by company need it. */
export interface ScopePlace {
  readonly id: string;
  /** Name of the place, `null` when it has none. */
  readonly name: string | null;
  /** The company id (hex text), `null` when the place has none. */
  readonly companyId: string | null;
}

/** A request whose perimeter is resolved and whose names are loaded: the slices have not been read yet. */
export interface PreparedQuery {
  /** What the answer will say about how it was computed (known before the slices run). */
  readonly meta: QueryMeta;
  /** The places of the perimeter with their company (the order of `meta.places`). */
  readonly places: readonly ScopePlace[];
  /** The places of the perimeter with their calendar: the accounting days and the instants the request reads in each (`interval` is `null` where the times leave nothing). */
  readonly calendars: readonly PlaceCalendar[];
  /** The names of the companies of the places (loaded only when a query has the `company` dimension). */
  readonly companies: ReadonlyMap<string, string>;
  /**
   * Like `run`, and also gives the merged groups of some queries (after the derived ones are built, before they are finalized) as {@link QueryMerge.groups} writes them.
   *
   * @param ids The ids of the queries whose groups are wanted.
   * @param onProgress Told before the first slice and after every slice.
   * @returns The answer and the groups of each query asked for.
   */
  runCollecting(ids: readonly string[], onProgress?: ProgressListener): Promise<{ response: QueryResponse; groups: ReadonlyMap<string, Document[]> }>;
  /**
   * Reads the slices of the period one after the other and merges them.
   *
   * @param onProgress Told before the first slice and after every slice.
   * @returns The meta and the results by query id.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` when a single accounting day cannot be read within the time limit or the queries hold too many rows.
   */
  run(onProgress?: ProgressListener): Promise<QueryResponse>;
}

/**
 * Prepares the queries of a request. The perimeter (places and the settings of the group) is read first and always computed by the server; a relative
 * period is resolved there, for each place with its time zone and the start of its accounting day; the names the rows are shown with are loaded.
 * Everything that can say `404` happens here, before any slice is read, so a caller can still answer with a plain error.
 *
 * The period is read in SLICES of accounting days (`sliceDays`, 31 by default; the cut is the same for every place, each on its own day grid).
 * Each slice is one aggregation on the sales for the queries of the sale and line levels, one on the documents for those of the document level and one
 * on the winnings of the games (`pos_gameswin`) for those of the win level (in parallel) that returns the raw additive sums of every group; the slices are added up exactly by {@link QueryMerge}, which finalizes
 * the answer, so a long period gives the same numbers as a single pass. A slice that passes its `maxTimeMS` (or whose answer is too big for MongoDB) is
 * halved and read again, down to one day; the slices that follow keep the smaller size.
 *
 * @param input Databases, token context, validated request, time limit, cancellation and clock.
 * @returns The prepared request.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function prepareQuery(input: ExecuteInput): Promise<PreparedQuery> {
  const { databases, context, request, maxTimeMs, signal } = input;
  const options = { maxTimeMs, signal };
  const groupDb = databases.group(context.groupId, context.cluster);
  const settings = await cached(input.cache, 'settings', () => loadGroupSettings(databases.common(), context.groupId, options));
  const known = await cached(input.cache, 'places', () => loadPlaces(groupDb, context.places, request.places, context.lang, options));
  const places = request.places === undefined ? known : known.filter((place) => (request.places as readonly string[]).includes(place.id));
  const calendars = buildCalendars(places, settings, request, input.now(), input.reference);
  const scopePlaces: ScopePlace[] = calendars.map(({ id, name, companyId }) => ({ id, name, companyId }));
  const active = calendars.filter((calendar): calendar is ActiveCalendar => calendar.interval !== null);
  const starts = active.map((calendar) => calendar.interval.start.getTime());
  const ends = active.map((calendar) => calendar.interval.end.getTime());
  // Without places the period is resolved in the default time zone, from the opening of the group.
  const requested = request.filters;
  // the names of the categories asked for (the catalog of the group); the users are named when the answer is known (see `finalize`)
  const filterCategories =
    requested?.categories === undefined ? undefined : await cached(input.cache, 'categories', () => loadCategories(groupDb, context.lang, options)).then((catalog) => (requested.categories as readonly string[]).map((id) => catalog.names.get(id) ?? id));
  const days = calendars[0]?.days ?? resolveDays(request, resolveDayStart(undefined, settings.openingTime).minutes, DEFAULT_TIME_ZONE, input.now(), input.reference);
  const meta: QueryMeta = {
    source: 'raw',
    timezone: calendars[0]?.timezone ?? DEFAULT_TIME_ZONE,
    places: calendars.map(({ id, name, timezone, dayStart, dayStartSource }) => ({ id, name, timezone, dayStart, dayStartSource })),
    period: { from: days.from, to: days.to },
    range: active.length === 0 ? null : { start: new Date(Math.min(...starts)).toISOString(), end: new Date(Math.max(...ends)).toISOString() },
    um: context.um,
    ...(input.reference === undefined ? {} : { reference: input.reference.name }),
    ...(calendars[0]?.cut === undefined ? {} : { cut: calendars[0].cut.toISOString() }),
  };
  if (active.length === 0) {
    return {
      meta,
      places: scopePlaces,
      calendars,
      companies: new Map<string, string>(),
      runCollecting: async (_ids, onProgress) => {
        onProgress?.({ done: 0, total: 0 });
        return { response: { meta, results: Object.fromEntries(request.queries.map((query) => [query.id, emptyResult(query)])) }, groups: new Map() };
      },
      run: async (onProgress) => {
        onProgress?.({ done: 0, total: 0 });
        return { meta, results: Object.fromEntries(request.queries.map((query) => [query.id, emptyResult(query)])) };
      },
    };
  }

  const dimensions = new Set(request.queries.flatMap((query) => query.dimensions));
  // What the lines read of the catalog, only when a query needs it: the fees of the categories (commission) and the cost of the bundles (average cost and its margin).
  const accumulators = new Set(request.queries.flatMap((query) => accumulatorsOf(query)));
  // `filters.tgm` narrows the line queries only: a request with none (winnings alone) has nothing to read the categories for
  const tgmLines = requested?.tgm === true && request.queries.some((query) => measureOf(query.measures[0] as MeasureName).level === 'line');
  const categories = CATEGORY_DIMENSIONS.some((dimension) => dimensions.has(dimension)) || accumulators.has('commission') || tgmLines ? await cached(input.cache, 'categories', () => loadCategories(groupDb, context.lang, options)) : NO_CATEGORIES;
  const bundleCosts = accumulators.has('averageCost') || accumulators.has('netWithAverageCost') ? await cached(input.cache, 'bundleCosts', () => loadBundleCosts(groupDb, options)) : NO_LINE_REFERENCE.bundleCosts;
  if (categories.feeIds.length > MAX_EMBEDDED_IDS && accumulators.has('commission')) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many categories with a fee to apply');
  }
  // the ids of the categories are written into every slice's pipeline (the TGM filter, the kinds of the lines)
  if ((tgmLines || dimensions.has('tgmKind')) && Object.values(categories.tgmIds).flat().length > MAX_EMBEDDED_IDS) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many TGM categories to filter on');
  }
  if (dimensions.has('productKind') && categories.foodIds.length + categories.beverageIds.length > MAX_EMBEDDED_IDS) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many food and beverage categories to tell apart');
  }
  const reference: LineReference = { bundleCosts, categoryFees: { ids: categories.feeIds, fees: categories.fees } };
  const companyNames = dimensions.has('company')
    ? await loadCompanyNames(groupDb, calendars.flatMap((calendar) => (calendar.companyId === null ? [] : [calendar.companyId])), context.lang, options)
    : new Map<string, string>();
  // The current names of the payment types: an id keeps the name of the first place (in the order of the perimeter) that has it.
  const paymentTypeNames = new Map<string, string>();
  for (const type of calendars.flatMap((calendar) => calendar.paymentTypes)) {
    if (!paymentTypeNames.has(type.id)) {
      paymentTypeNames.set(type.id, type.name);
    }
  }
  // The current names of the POS terminals: an id keeps the first name found (places in the order of the perimeter, devices in the stored order).
  // With the place in the query the name of a terminal is the one its own place gives it (the same id may be two terminals in two places).
  const terminalNames = new Map<string, string>();
  const terminalNamesByPlace = new Map<string, string>();
  for (const place of places) {
    for (const terminal of place.terminals) {
      if (!terminalNames.has(terminal.id)) {
        terminalNames.set(terminal.id, terminal.name);
      }
      if (!terminalNamesByPlace.has(`${place.id}|${terminal.id}`)) {
        terminalNamesByPlace.set(`${place.id}|${terminal.id}`, terminal.name);
      }
    }
  }
  // The names of the rooms configured in the places: like the terminals, an id keeps the first name found, and with the place in the query the name its own place gives it.
  const roomNames = new Map<string, string>();
  const roomNamesByPlace = new Map<string, string>();
  for (const place of places) {
    for (const room of place.rooms) {
      if (!roomNames.has(room.id)) {
        roomNames.set(room.id, room.name);
      }
      if (!roomNamesByPlace.has(`${place.id}|${room.id}`)) {
        roomNamesByPlace.set(`${place.id}|${room.id}`, room.name);
      }
    }
  }
  const names = {
    place: new Map(calendars.flatMap((calendar) => (calendar.name === null ? [] : [[calendar.id, calendar.name] as const]))),
    company: companyNames,
    category: categories.names,
    paymentType: paymentTypeNames,
    posTerminal: terminalNames,
    room: roomNames,
    // the users and the games are read once the answer is known (only the ones it names)
    user: new Map<string, string>(),
    winProduct: new Map<string, string>(),
  };

  const dimensionContext: DimensionContext = { lang: context.lang, timeSlots: settings.timeSlots, categories };
  const levelOf = (query: CompiledQuery): string => measureOf(query.measures[0] as MeasureName).level;
  // A derived query is not read from the database: its groups come from the merged groups of another query once every slice is read.
  const read = request.queries.filter((query) => query.derivedFrom === undefined);
  const derived = request.queries.filter((query) => query.derivedFrom !== undefined);
  const documentQueries = read.filter((query) => levelOf(query) === 'document');
  const winQueries = read.filter((query) => levelOf(query) === 'win');
  const logQueries = read.filter((query) => levelOf(query) === 'log');
  const saleQueries = read.filter((query) => !documentQueries.includes(query) && !winQueries.includes(query) && !logQueries.includes(query));
  const companyOf = new Map(calendars.map((calendar) => [calendar.id, calendar.companyId] as const));
  const runCollecting = async (ids: readonly string[], onProgress?: ProgressListener): Promise<{ response: QueryResponse; groups: ReadonlyMap<string, Document[]> }> => {
    const budget = createBudget(input.maxGroups ?? MAX_GROUPS, input.pool, signal, input.maxElements ?? MAX_DISTINCT_ELEMENTS);
    // However the run ends (done, error, abort), what it took of the process memory goes back.
    try {
      admit(budget);
      return await slices(budget, ids, onProgress);
    } finally {
      releaseBudget(budget);
    }
  };

  const run = async (onProgress?: ProgressListener): Promise<QueryResponse> => (await runCollecting([], onProgress)).response;

  const slices = async (budget: ReturnType<typeof createBudget>, collect: readonly string[], onProgress?: ProgressListener): Promise<{ response: QueryResponse; groups: ReadonlyMap<string, Document[]> }> => {
    const comment = `stats-service ${input.requestId ?? 'no-request-id'}`;
    const clock = input.clock ?? (() => performance.now());
    const merges = new Map(request.queries.map((query) => [query.id, new QueryMerge(query, budget)]));
    // The slices follow one another from the first day. With `sliceDays` given the size is fixed; otherwise it starts small and follows the time each slice took.
    const fixed = input.sliceDays !== undefined;
    let size = input.sliceDays ?? INITIAL_SLICE_DAYS;
    const days = Math.max(...active.map(periodDays));
    let cursor = 0;
    let done = 0;
    // The estimate of the slices still to read is recomputed every time: it goes up when a slice is halved and down when slices are faster than expected.
    const report = (): void => onProgress?.({ done, total: done + Math.ceil((days - cursor) / size) });
    report();
    // Injected groups stand for the slices: nothing is read.
    for (const [id, groups] of input.inject ?? []) {
      await (merges.get(id) as QueryMerge).add(groups);
    }
    while (input.inject === undefined && cursor < days) {
      signal.throwIfAborted();
      const range: DayRange = { from: cursor, to: Math.min(cursor + size, days) };
      const length = range.to - range.from;
      const slice = sliceCalendars(active, range);
      // When one of the two reads fails the other is cancelled: its answer is not needed.
      const failed = new AbortController();
      const sliceSignal = AbortSignal.any([signal, failed.signal]);
      const startedAt = clock();
      try {
        const [saleFacet, documentFacet, winFacet, logFacet] = await Promise.all([
          saleQueries.length === 0 ? undefined : aggregate(groupDb, 'sales', compilePipeline({ calendars: slice, um: context.um, context: dimensionContext, queries: saleQueries, filters: request.filters, reference }), maxTimeMs, sliceSignal, comment),
          documentQueries.length === 0 ? undefined : aggregate(groupDb, 'documents', compileDocumentPipeline({ calendars: slice, queries: documentQueries }), maxTimeMs, sliceSignal, comment),
          winQueries.length === 0 ? undefined : aggregate(groupDb, 'pos_gameswin', compileWinPipeline({ calendars: slice, queries: winQueries }), maxTimeMs, sliceSignal, comment),
          logQueries.length === 0 ? undefined : aggregate(groupDb, 'logs_rooms', compileLogPipeline({ calendars: slice, queries: logQueries, operators: request.filters?.operators }), maxTimeMs, sliceSignal, comment),
        ]);
        for (const query of read) {
          const facet = (documentQueries.includes(query) ? documentFacet : winQueries.includes(query) ? winFacet : logQueries.includes(query) ? logFacet : saleFacet) as Document;
          await (merges.get(query.id) as QueryMerge).add(facet[query.id] as Document[]);
        }
      } catch (error) {
        failed.abort();
        if (!isTooHeavy(error)) {
          throw error;
        }
        if (length === 1) {
          throw new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places');
        }
        // The safety net: the slice passed its time limit (or its answer is too big): the same days again, in halves.
        size = Math.ceil(length / 2);
        report();
        continue;
      }
      cursor = range.to;
      done += 1;
      if (!fixed) {
        size = nextSliceDays(length, clock() - startedAt);
      }
      report();
    }
    for (const query of derived) {
      const { query: source, ...how } = query.derivedFrom as NonNullable<CompiledQuery['derivedFrom']>;
      await (merges.get(query.id) as QueryMerge).add(deriveGroups((merges.get(source) as QueryMerge).groups(), { query: source, ...how }, companyOf));
    }
    const groups = new Map(collect.map((id) => [id, (merges.get(id) as QueryMerge).groups()] as const));
    const { results, users } = await finalize(merges);
    return { response: { meta: requested === undefined ? meta : { ...meta, filters: filtersMeta(requested, filterCategories, users) }, results }, groups };
  };

  const finalize = async (merges: ReadonlyMap<string, QueryMerge>): Promise<{ results: Record<string, QueryResult>; users: UserReference }> => {
    const results: Record<string, QueryResult> = {};
    const branches = new Map<string, Awaited<ReturnType<QueryMerge['finish']>>>();
    for (const query of request.queries) {
      branches.set(query.id, await (merges.get(query.id) as QueryMerge).finish());
    }
    // The users the rows name, read ONCE and only inside the group of the token (the operators and the senders: their ids are the values of the rows).
    const userIds = new Set<string>();
    for (const query of request.queries) {
      for (const name of query.dimensions.filter((dimension) => dimensionOf(dimension).namedBy === 'user')) {
        for (const row of branches.get(query.id)?.rows ?? []) {
          const value = row[name];
          if (typeof value === 'string' && value !== OTHERS && OBJECT_ID_PATTERN.test(value)) {
            userIds.add(value);
          }
        }
      }
    }
    const users = await loadUsers(databases.common(), context.groupId, [...userIds], options, context.userLabels);
    names.user = users.names as Map<string, string>;
    // The games the winnings are for: the ids of the rows, named from the current catalog (a game that is gone has no label).
    const gameIds = request.queries.flatMap((query) => (query.dimensions.includes('winProduct') ? (branches.get(query.id)?.rows ?? []).map((row) => row['winProduct']) : [])).filter((value): value is string => typeof value === 'string');
    names.winProduct = await loadProductLabels(groupDb, gameIds, context.lang, options);
    for (const query of request.queries) {
      const branch = branches.get(query.id) ?? null;
      if (branch === null) {
        results[query.id] = emptyResult(query);
        continue;
      }
      const rows = branch.rows.map((row) => {
        const out = cleanNumbers(row, query.measures);
        for (const name of query.dimensions) {
          const { namedBy } = dimensionOf(name);
          const key = `${name}Label`;
          const value = row[name];
          const byPlace = (namedBy === 'posTerminal' || namedBy === 'room') && query.dimensions.includes('place');
          const source = byPlace ? (namedBy === 'room' ? roomNamesByPlace : terminalNamesByPlace) : namedBy === undefined ? undefined : names[namedBy];
          const lookup = byPlace ? `${String(row['place'])}|${String(value)}` : value;
          // a name copied in the sale is cleaned like any other label (control and bidi characters out, 80 characters)
          const copied = namedBy === undefined && typeof row[key] === 'string' ? cleanLabel(row[key]) : undefined;
          const label = namedBy === undefined ? copied : typeof lookup === 'string' && typeof value === 'string' ? source?.get(lookup) : undefined;
          if (label === undefined || label === null) {
            delete out[key];
          } else {
            out[key] = label;
          }
          if (namedBy === 'user' && typeof value === 'string' && users.hidden.has(value)) {
            out[`${name}Hidden`] = true;
          }
          // the texts copied from the lines (code, name) are cleaned like any other label
          for (const extra of extraFieldsOf(name)) {
            const clean = typeof out[extra] === 'string' ? cleanLabel(out[extra]) : null;
            if (clean === null) {
              delete out[extra];
            } else {
              out[extra] = clean;
            }
          }
        }
        return out;
      });
      results[query.id] = { rows, totals: cleanNumbers(branch.totals, query.measures) as Record<string, number>, truncated: branch.truncated };
    }
    return { results, users };
  };

  return { meta, places: scopePlaces, calendars, companies: companyNames, run, runCollecting };
}

/**
 * Runs the queries of a request: {@link prepareQuery} then the run of its slices.
 *
 * @param input Databases, token context, validated request, time limit, cancellation and clock.
 * @param onProgress Told before the first slice and after every slice.
 * @returns The meta and the results by query id.
 * @throws {HttpError} `404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND` and `503 STATS_TOO_HEAVY`.
 */
export async function executeQuery(input: ExecuteInput, onProgress?: ProgressListener): Promise<QueryResponse> {
  return (await prepareQuery(input)).run(onProgress);
}
