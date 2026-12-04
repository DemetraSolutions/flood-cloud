import type { JsonSchema } from '../catalog/json-schemas.ts';
import type { Bilingual } from '../catalog/texts.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import type { ErrorDetail } from '../http/errors.ts';
import type { QueryMeta, QueryResult } from '../semantic/execute.ts';
import type { RequestFilters } from '../semantic/query.schema.ts';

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

/** A view of one period. A view whose `reference` is `optional` may also be asked for the reference period: it is then derived twice, from each side of the comparison. */
export interface OnePeriodView extends ViewBase {
  readonly sides: 'one';
  /** Whether the request may carry a `reference` (`optional`) or not (`none`). */
  readonly reference: 'none' | 'optional';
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

/** What one fixed read of a view of the day in progress asks for: the days it reads (weeks back, whole or cut) and its queries. */
export interface TodayRead {
  /** The id of the read inside the view. */
  readonly id: string;
  /** How many weeks before today the day read is (1 to 4). */
  readonly weeksBack: number;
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

/** Everything a view of the day in progress derives from: today, and each fixed read of the same weekday weeks before (the first is the most recent). */
export interface TodayResults {
  /** The day in progress, read up to now. */
  readonly today: TodayReadResult;
  /** The same weekday 1, 2, 3 and 4 weeks back, read up to the hour of today, by `weeksBack`. */
  readonly cut: readonly TodayReadResult[];
  /** The same days read whole, in the same order. */
  readonly whole: readonly TodayReadResult[];
}

/**
 * A view whose days the server fixes (the day in progress and the same weekdays of the weeks before): the client gives only `places` and `params`, never a period,
 * hours or a reference. The queries of {@link ViewBase.queries} are the ones of today; `reads` are the others.
 */
export interface TodayView extends ViewBase {
  readonly sides: 'today';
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
export type ViewDefinition = OnePeriodView | ComparedView | TodayView;
