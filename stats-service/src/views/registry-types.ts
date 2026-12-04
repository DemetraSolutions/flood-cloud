import type { JsonSchema } from '../catalog/json-schemas.ts';
import type { Bilingual } from '../catalog/texts.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import type { ErrorDetail } from '../http/errors.ts';
import type { QueryResult } from '../semantic/execute.ts';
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

/** A view of the registry. */
export type ViewDefinition = OnePeriodView | ComparedView;
