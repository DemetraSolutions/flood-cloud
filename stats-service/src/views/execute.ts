import { prepareCompare } from '../compare/compare.execute.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import { prepareQuery } from '../semantic/execute.ts';
import type { ExecuteInput, ProgressListener, QueryMeta, QueryResult } from '../semantic/execute.ts';
import type { TodayReadResult, ViewParams } from './registry-types.ts';
import type { TodayViewRequest, ViewRequest } from './schema.ts';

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
  /** Only a view of one period asked with a `reference`: the same result derived from the reference period (`null` when there is nothing to show). */
  readonly referenceResult?: unknown;
  /**
   * The raw results of the queries of the page, only when `tables` was asked for: the plain result of each query for a view of one period, the comparison of
   * each query for a view of two sides or of one period with a reference.
   */
  readonly tables?: Readonly<Record<string, QueryResult | CompareResult>>;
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
 * Prepares a view whose days the server fixes: today and every fixed read of the same weekday weeks before (cut at the hour of today, or whole) are prepared
 * together, so every plain refusal happens before any slice is read, and read one after the other (one answer in memory at a time). The places and the settings of
 * the group are read once and shared.
 */
async function prepareToday(shared: Omit<ViewInput, 'request'>, viewRequest: TodayViewRequest): Promise<PreparedView> {
  const { view, params, request } = viewRequest;
  const cache = shared.cache ?? {};
  const today = await prepareQuery({ ...shared, cache, request });
  const reads = await Promise.all(viewRequest.reads.map(async (read) => ({ read, prepared: await prepareQuery({ ...shared, cache, request: read.request, reference: { name: read.reference, base: request, weeksBack: read.weeksBack, whole: read.whole } }) })));
  return {
    run: async (onProgress) => {
      // the progress counts the slices of every read: the reads to come are assumed as long as the one running
      let done = 0;
      let remaining = reads.length + 1;
      const step = async (prepared: Awaited<ReturnType<typeof prepareQuery>>): Promise<TodayReadResult> => {
        const before = done;
        remaining -= 1;
        const response = await prepared.run(
          onProgress === undefined
            ? undefined
            : (progress) => {
                done = before + progress.done;
                onProgress({ done, total: before + progress.total * (1 + remaining) });
              },
        );
        return { meta: response.meta, results: response.results };
      };
      const first = await step(today);
      const cut: TodayReadResult[] = [];
      const whole: TodayReadResult[] = [];
      for (const { read, prepared } of reads) {
        (read.whole ? whole : cut).push(await step(prepared));
      }
      return { view: view.id, params, meta: viewMeta(first.meta), result: view.derive({ today: first, cut, whole }, params) };
    },
  };
}

/**
 * Prepares a view: the perimeter (both perimeters for a view of two sides, whose places are all checked against the scope of the token) is resolved with the
 * executor of the queries, so every refusal that can be a plain error (`404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND`) happens here, before any slice is read.
 * The view is derived once its queries are read: the same numbers as the queries give, never a second read. A view of one period asked with a reference reads
 * the two sides once and derives each from its plain results; the answer is built field by field (`view`, `params`, `meta`, `result`, `referenceResult`, `tables`).
 *
 * @param input Databases, token context, the validated view, time limit, cancellation and clock.
 * @returns The prepared view.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function prepareView(input: ViewInput): Promise<PreparedView> {
  const { request: viewRequest, ...shared } = input;
  if (viewRequest.sides === 'today') {
    return prepareToday(shared, viewRequest);
  }
  if (viewRequest.sides === 'one' && !viewRequest.compared) {
    const { view, params, tables } = viewRequest;
    const prepared = await prepareQuery({ ...shared, request: viewRequest.request });
    return {
      run: async (onProgress) => {
        const response = await prepared.run(onProgress);
        return {
          view: view.id,
          params,
          meta: viewMeta(response.meta),
          result: view.derive(response.results, params, { period: response.meta.period }),
          ...(tables ? { tables: response.results } : {}),
        };
      },
    };
  }
  const prepared = await prepareCompare({ ...shared, request: viewRequest.request });
  if (viewRequest.sides === 'one') {
    // a view of one period with a reference: each side is derived from its own plain results, never from the comparison (the answer is built field by field)
    const { view, params, tables } = viewRequest;
    return {
      run: async (onProgress) => {
        const response = await prepared.runSides(onProgress);
        return {
          view: view.id,
          params,
          meta: { a: viewMeta(response.meta.a), b: viewMeta(response.meta.b) },
          result: view.derive(response.sides.b, params, { period: response.meta.b.period }),
          referenceResult: view.derive(response.sides.a, params, { period: response.meta.a.period }),
          ...(tables ? { tables: response.results } : {}),
        };
      },
    };
  }
  const { view, params, tables } = viewRequest;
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
