import type { JsonSchema } from '../catalog/json-schemas.ts';
import type { Bilingual } from '../catalog/texts.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import type { ErrorDetail } from '../http/errors.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import type { ProgressListener, QueryMeta, QueryResult } from '../semantic/execute.ts';
import type { RequestFilters } from '../semantic/query.schema.ts';
import type { ReferenceName } from '../semantic/reference-period.ts';
import type { PlaceCalendar } from '../semantic/scope.ts';

/** The validated parameters of a view: names from closed lists only (never an id, never free text). */
export type ViewParams = Readonly<Record<string, string>>;

/** How a view reads and describes its parameters. */
export interface ViewParamsSpec {
  /**
   * Validates the `params` of a request by allowlist and fills the defaults.
   *
   * @param raw The `params` of the body (`undefined` when absent).
   * @param issues Where the problems are reported, under `params.`.
   * @returns The normalized parameters (meaningful only when no issue was added).
   */
  parse(raw: unknown, issues: ErrorDetail[]): ViewParams;
  /** The JSON Schema of `params`, published in the catalog. */
  readonly jsonSchema: JsonSchema;
}

/** The body of one query of a view, validated by the generic query schema like the body of any client. */
export type ViewQuery = Readonly<Record<string, unknown>>;

/** What every view declares, whatever its sides. */
interface ViewBase {
  /** The name a request asks for. */
  readonly id: string;
  readonly params: ViewParamsSpec;
  /**
   * The filters of the view: `fixed` are set by the server on every side (the client cannot change them), `allowed` are the ones a client may send on
   * each side of a view with two free sides (never `customers`).
   */
  readonly filters: { readonly fixed?: RequestFilters; readonly allowed: readonly 'operators'[] };
  /**
   * Whether the request may ask for the raw results of the queries of the page beside the view (`tables`, `/v1` only): `queries(params, true)` then returns the
   * queries of the page the view replaces.
   */
  readonly tables: boolean;
  /**
   * The queries the view reads, fixed by the server: the client never gives queries, dimensions or measures.
   *
   * @param params The validated parameters.
   * @param tables Whether the raw results are asked for as well.
   * @returns The bodies of the queries.
   */
  queries(params: ViewParams, tables: boolean): readonly ViewQuery[];
  /** The most entries any list of the result of the view holds. */
  readonly maxLines: number;
  /** The most cells (lines by periods) a series of the result holds, for the views that answer a dense matrix. */
  readonly maxCells?: number;
  /** The guides (ids of `GET /internal/v1/guides`) that explain the view. */
  readonly guides: readonly string[];
  readonly title: Bilingual;
  readonly description: Bilingual;
}

/** What a view knows about the side it derives: the accounting days the server read (the `meta.period` of that side), never computed from instants. */
export interface DeriveContext {
  readonly period: { readonly from: string; readonly to: string };
}

/**
 * A read of a view that depends on the ones before it: its queries, and what it is narrowed to, are taken from the results already read (never from the client).
 * The executor validates what it is given: the queries like any query (a `limit` above the cap of a client's query is allowed, up to `FOLLOW_UP_MAX_LIMIT` of `constants.ts`),
 * the products as values of the product filter, the places as ids of the perimeter; a result that comes back cut is a refusal (`503 STATS_TOO_HEAVY`), never a
 * cell silently missing.
 */
export interface FollowUp {
  /**
   * The products the lines are narrowed to (ids, or `code:<code>` for a product with no id), taken from the results read so far; absent: no narrowing.
   *
   * @param read The result of each query read so far, by id.
   * @param params The validated parameters.
   */
  products?(read: Readonly<Record<string, QueryResult>>, params: ViewParams): readonly string[];
  /**
   * The places (ids of the perimeter) the read is narrowed to, taken from the results read so far; absent: the whole perimeter.
   *
   * @param read The result of each query read so far, by id.
   * @param params The validated parameters.
   */
  places?(read: Readonly<Record<string, QueryResult>>, params: ViewParams): readonly string[];
  /**
   * The queries of the read, in the shape of the queries of {@link ViewBase.queries}.
   *
   * @param read The result of each query read so far, by id.
   * @param params The validated parameters.
   */
  queries(read: Readonly<Record<string, QueryResult>>, params: ViewParams): readonly ViewQuery[];
}

/** A view of one period. A view whose `reference` is `optional` may also be asked for the reference period: it is then derived twice, from each side of the comparison. */
export interface OnePeriodView extends ViewBase {
  readonly sides: 'one';
  /** Never set: a view with its own executor is a {@link ComputedView}. */
  readonly compute?: undefined;
  /** Whether the request may carry a `reference` (`optional`) or not (`none`). */
  readonly reference: 'none' | 'optional';
  /**
   * The reads that depend on the first one, done one after the other (only for a view with no `reference`): `derive` gets the results of all of them together.
   * The queries of {@link ViewBase.queries} are the first read; the ids of every query of the view are distinct. Such a view has no `tables`.
   */
  readonly followUps?: readonly FollowUp[];
  /**
   * Derives the result of the view from the results of its queries.
   *
   * @param results The result of each query by its id.
   * @param params The validated parameters.
   * @param context The days the side was read for.
   * @returns The result, `null` when there is nothing to show.
   */
  derive(results: Readonly<Record<string, QueryResult>>, params: ViewParams, context: DeriveContext): unknown;
}

/** The days of the period right before the chosen one (the reference `previous`, read whole) and the places' calendars for them. */
export interface PreviousPeriod {
  /** The accounting days of the period before, as the meta of a read of it says them. */
  readonly days: { readonly from: string; readonly to: string };
  /** The places of the perimeter with the instants of the period before. */
  readonly calendars: readonly PlaceCalendar[];
}

/** What a {@link ComputedView} is given: the perimeter already resolved (places and days of the token's scope) and the limits of the service. */
export interface ComputeInput {
  /** The database of the group of the token. */
  readonly groupDb: ReturnType<StatsDatabases['group']>;
  /** Two-letter language of the names. */
  readonly lang: string;
  /** Whether the non-fiscal sales are read as well (the token's modality; never told to a client). */
  readonly um: boolean;
  /** The places of the perimeter with the days and instants of the chosen period. */
  readonly calendars: readonly PlaceCalendar[];
  /** The period right before, only for a view that asks for it ({@link ComputedView.previous}). */
  readonly previous: PreviousPeriod | undefined;
  /** `maxTimeMS` of every read. */
  readonly maxTimeMs: number;
  /** Aborts the reads when the client leaves. */
  readonly signal: AbortSignal;
  /** Id of the HTTP request, sent as the `comment` of every aggregation. */
  readonly requestId: string | undefined;
  /** Accounting days of EVERY slice (tests); absent: adaptive, like the queries. */
  readonly sliceDays: number | undefined;
  /** Monotonic milliseconds to time the slices (`performance.now` by default). */
  readonly clock: (() => number) | undefined;
  /** Most distinct keys the view may hold in memory (the limit of the queries by default). */
  readonly maxGroups: number | undefined;
  /** The memory of the whole process, shared with the other requests (a private one when absent). */
  readonly pool: ProcessBudget | undefined;
}

/**
 * A view of one period that is not made of queries: it looks at the lines inside each sale, which the query language (one row per group of a dimension) cannot do, so it
 * has its own executor over the same normalized sales, the same perimeter, the same accounting days and the same limits. It is published exactly like a view of one
 * period with no reference, no parameters of the client and no raw results; its body is validated by the same schema (the only query it names is never read: it only
 * resolves the perimeter).
 */
export interface ComputedView extends ViewBase {
  readonly sides: 'one';
  readonly reference: 'none';
  /** Whether the view also reads the period right before the chosen one, of the same length (`reference: previous`, whole). */
  readonly previous: boolean;
  /**
   * Reads the sales and derives the result.
   *
   * @param input The perimeter and the limits.
   * @param onProgress Told before the first slice and after every slice of every read.
   * @returns The result, `null` when there is nothing to show.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` and `503 BUSY` as a plain query.
   */
  compute(input: ComputeInput, onProgress?: ProgressListener): Promise<unknown>;
}

/** A view of two sides: the period and its reference (`reference`), or two free perimeters (`two`). */
export interface ComparedView extends ViewBase {
  readonly sides: 'reference' | 'two';
  /**
   * Derives the result of the view from the comparison of its queries.
   *
   * @param results The comparison of each query by its id.
   * @param params The validated parameters.
   * @returns The result, `null` when there is nothing to show.
   */
  derive(results: Readonly<Record<string, CompareResult>>, params: ViewParams): unknown;
}

/** What one fixed read of a view of the day in progress asks for: the days it reads (weeks or a year back, whole or cut) and its queries. */
export interface TodayRead {
  /** The id of the read inside the view. */
  readonly id: string;
  /** How many weeks before today the day read is (1 to 4). */
  readonly weeksBack: number;
  /** What the days of the read refer to: the same days weeks before (`previous`, moved back by `weeksBack`) or a year before (`previousYear`). */
  readonly reference: ReferenceName;
  /** Whether the day is read whole (`true`) or only up to the hour of today (`false`, the `cut`). */
  readonly whole: boolean;
  /** The queries of the read. */
  readonly queries: readonly ViewQuery[];
}

/** One executed read of a view of the day in progress: its meta (period and cut) and the result of each of its queries. */
export interface TodayReadResult {
  readonly meta: QueryMeta;
  readonly results: Readonly<Record<string, QueryResult>>;
}

/** Everything a view of the day in progress derives from: the days of the view, and each fixed read of the days before (the first is the most recent). */
export interface TodayResults {
  /** The days of the view (today, or the period the view fixes), read up to now. */
  readonly today: TodayReadResult;
  /** The reads cut at the hour of today (the same weekday 1, 2, 3 and 4 weeks back, or the same days a year before), in the order of `reads`. */
  readonly cut: readonly TodayReadResult[];
  /** The reads of whole days, in the order of `reads`. */
  readonly whole: readonly TodayReadResult[];
}

/** The period a view whose days the server fixes reads: the day in progress, or the last twelve months (the month in progress and the eleven before it). */
export type TodayPeriod = 'today' | 'last12Months';

/**
 * A view whose days the server fixes (the day in progress and the same weekdays of the weeks before, or the last twelve months and the same days a year before):
 * the client gives only `places` and `params`, never a period, hours or a reference. The queries of {@link ViewBase.queries} are the ones of the period of the
 * view; `reads` are the others.
 */
export interface TodayView extends ViewBase {
  readonly sides: 'today';
  /** The days of the view, which each store resolves on its own accounting day. */
  readonly period: TodayPeriod;
  /**
   * The reads of the days before today, fixed by the server.
   *
   * @param params The validated parameters.
   * @returns The reads, the most recent weekday first.
   */
  reads(params: ViewParams): readonly TodayRead[];
  /**
   * Derives the result of the view from today and from the reads.
   *
   * @param results Today and every read, in the order of `reads`.
   * @param params The validated parameters.
   * @returns The result, `null` when there is nothing to show.
   */
  derive(results: TodayResults, params: ViewParams): unknown;
}

/** A view of the registry. */
export type ViewDefinition = OnePeriodView | ComparedView | TodayView | ComputedView;
