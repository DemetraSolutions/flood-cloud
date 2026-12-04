import { prepareCompare } from '../compare/compare.execute.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import { prepareQuery } from '../semantic/execute.ts';
import type { ExecuteInput, ProgressListener, QueryMeta } from '../semantic/execute.ts';
import type { ViewParams } from './registry-types.ts';
import type { ViewRequest } from './schema.ts';

/** What the answer of a view says about how it was computed: the meta of the query, without the modality of the token. */
export type ViewMeta = Omit<QueryMeta, 'um'>;

/** The data of the answer of a view. */
export interface ViewResponse {
  /** The id of the view. */
  readonly view: string;
  /** The parameters, normalized (the defaults filled in). */
  readonly params: ViewParams;
  /** The meta of the period, or of each side of a view of two sides. */
  readonly meta: ViewMeta | { readonly a: ViewMeta; readonly b: ViewMeta };
  /** The result of the view, `null` when there is nothing to show. */
  readonly result: unknown;
  /** The comparison of every query of the view, only when `tables` was asked for. */
  readonly tables?: Readonly<Record<string, CompareResult>>;
}

/** What {@link prepareView} needs: what a plain query needs, with the validated view in place of the request. */
export type ViewInput = Omit<ExecuteInput, 'request' | 'reference'> & { readonly request: ViewRequest };

/** A view whose perimeter is resolved: no slice has been read yet. */
export interface PreparedView {
  /**
   * Reads the queries of the view (both sides for a view of two sides) and derives its result.
   *
   * @param onProgress Told before the first slice and after every slice.
   * @returns The answer of the view.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` as a plain query.
   */
  run(onProgress?: ProgressListener): Promise<ViewResponse>;
}

/** The meta of a query without the modality of the token: a view never tells it. */
function viewMeta(meta: QueryMeta): ViewMeta {
  const { um, ...rest } = meta;
  void um;
  return rest;
}

/**
 * Prepares a view: the perimeter (both perimeters for a view of two sides, whose places are all checked against the scope of the token) is resolved with the
 * executor of the queries, so every refusal that can be a plain error (`404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND`) happens here, before any slice is read.
 * The view is derived once its queries are read: the same numbers as the queries give, never a second read.
 *
 * @param input Databases, token context, the validated view, time limit, cancellation and clock.
 * @returns The prepared view.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function prepareView(input: ViewInput): Promise<PreparedView> {
  const { request: viewRequest, ...shared } = input;
  if (viewRequest.sides === 'one') {
    const { view, params } = viewRequest;
    const prepared = await prepareQuery({ ...shared, request: viewRequest.request });
    return {
      run: async (onProgress) => {
        const response = await prepared.run(onProgress);
        return { view: view.id, params, meta: viewMeta(response.meta), result: view.derive(response.results, params) };
      },
    };
  }
  const { view, params, tables } = viewRequest;
  const prepared = await prepareCompare({ ...shared, request: viewRequest.request });
  return {
    run: async (onProgress) => {
      const response = await prepared.run(onProgress);
      return {
        view: view.id,
        params,
        meta: { a: viewMeta(response.meta.a), b: viewMeta(response.meta.b) },
        result: view.derive(response.results, params),
        ...(tables ? { tables: response.results } : {}),
      };
    },
  };
}
