import type { ExecuteInput, PreparedQuery, Progress, ProgressListener, QueryMeta, QueryResult } from '../semantic/execute.ts';
import { prepareQuery } from '../semantic/execute.ts';
import { compareResults } from './compare.merge.ts';
import type { CompareResult } from './compare.merge.ts';
import type { CompareRequest } from './compare.schema.ts';

/** What the comparison says about how it was computed: the meta of each side. */
export interface CompareMeta {
  readonly a: QueryMeta;
  readonly b: QueryMeta;
}

/** The data of the answer of a comparison. */
export interface CompareResponse {
  readonly meta: CompareMeta;
  /** The comparison of each query by its id. */
  readonly results: Readonly<Record<string, CompareResult>>;
}

/** What {@link prepareCompare} needs: what a plain query needs, with the two sides in place of the one request. */
export type CompareInput = Omit<ExecuteInput, 'request'> & { readonly request: CompareRequest };

/** A comparison whose two perimeters are resolved: no slice has been read yet. */
export interface PreparedCompare {
  readonly meta: CompareMeta;
  /**
   * Runs side A and then side B with the chunked executor and compares the results.
   *
   * The progress covers both sides in one count: while A runs `total` is twice the slices of A (B is assumed as long as A); once A is done it is the slices of A
   * plus the slices B plans, and `done` keeps counting from where A ended.
   *
   * @param onProgress Told before the first slice and after every slice of either side.
   * @returns The meta of the two sides and the comparison of each query.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` as a plain query.
   */
  run(onProgress?: ProgressListener): Promise<CompareResponse>;
}

/**
 * Prepares a comparison: the perimeter of each side is resolved and every refusal that can be a plain error (`404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND`: the
 * places of BOTH sides are checked against the scope of the token) happens here, before any slice is read.
 *
 * @param input Databases, token context, the validated comparison, time limit, cancellation and clock.
 * @returns The prepared comparison.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function prepareCompare(input: CompareInput): Promise<PreparedCompare> {
  const { request, ...shared } = input;
  // side A by reference derives its days, in each place, from the days of side B
  const a: PreparedQuery = await prepareQuery({ ...shared, request: request.a, ...(request.a.reference === undefined ? {} : { reference: { name: request.a.reference, base: request.b } }) });
  const b: PreparedQuery = await prepareQuery({ ...shared, request: request.b });
  const meta: CompareMeta = { a: a.meta, b: b.meta };
  return {
    meta,
    run: async (onProgress) => {
      let ended: Progress = { done: 0, total: 0 };
      const first = await a.run(
        onProgress === undefined
          ? undefined
          : (progress) => {
              ended = progress;
              onProgress({ done: progress.done, total: 2 * progress.total });
            },
      );
      const base = ended.done;
      const second = await b.run(onProgress === undefined ? undefined : (progress) => onProgress({ done: base + progress.done, total: base + progress.total }));
      // the meta of the answers (with the names of the filters) replace the prepared ones
      return {
        meta: { a: first.meta, b: second.meta },
        results: Object.fromEntries(
          request.queries.map((query) => [
            query.id,
            compareResults(query, first.results[query.id] as QueryResult, second.results[query.id] as QueryResult, first.meta, second.meta),
          ]),
        ),
      };
    },
  };
}

/**
 * Runs a comparison: {@link prepareCompare} then the run of both sides.
 *
 * @param input Databases, token context, the validated comparison, time limit, cancellation and clock.
 * @param onProgress Told before the first slice and after every slice.
 * @returns The meta of the two sides and the comparison of each query.
 * @throws {HttpError} `404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND` and `503 STATS_TOO_HEAVY`.
 */
export async function executeCompare(input: CompareInput, onProgress?: ProgressListener): Promise<CompareResponse> {
  return (await prepareCompare(input)).run(onProgress);
}
