import { prepareCompare } from '../compare/compare.execute.ts';
import type { CompareResult } from '../compare/compare.merge.ts';
import { HttpError } from '../http/errors.ts';
import { isProductFilterValue } from '../semantic/compile.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import { TOO_MANY_GROUPS } from '../semantic/merge.ts';
import { prepareQuery } from '../semantic/execute.ts';
import { parseQueryRequest } from '../semantic/query.schema.ts';
import type { QueryRequest } from '../semantic/query.schema.ts';
import type { ExecuteInput, ProgressListener, QueryMeta, QueryResponse, QueryResult } from '../semantic/execute.ts';
import { FOLLOW_UP_MAX_LIMIT, FOLLOW_UP_MAX_PRODUCTS } from './constants.ts';
import type { ComputedView, FollowUp, OnePeriodView, TodayReadResult, ViewParams } from './registry-types.ts';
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
 * Prepares a view with its own executor: the perimeter of the period (and, for a view that asks for it, of the period right before, read whole) is resolved with the
 * executor of the queries, so every plain refusal happens here; the view then reads the sales itself with the same perimeter, accounting days and limits.
 */
async function prepareComputed(shared: Omit<ViewInput, 'request'>, view: ComputedView, params: ViewParams, request: QueryRequest): Promise<PreparedView> {
  const cache = shared.cache ?? {};
  const prepared = await prepareQuery({ ...shared, cache, request });
  // the period right before has no days of its own: it derives them from the ones of the request in each place
  const before = view.previous ? await prepareQuery({ ...shared, cache, request: { ...request, from: undefined, to: undefined, period: undefined }, reference: { name: 'previous', base: request, whole: true } }) : undefined;
  return {
    run: async (onProgress) => {
      const { databases, context } = shared;
      const result = await view.compute(
        {
          groupDb: databases.group(context.groupId, context.cluster),
          lang: context.lang,
          um: context.um,
          calendars: prepared.calendars,
          previous: before === undefined ? undefined : { days: before.meta.period, calendars: before.calendars },
          maxTimeMs: shared.maxTimeMs,
          signal: shared.signal,
          requestId: shared.requestId,
          sliceDays: shared.sliceDays,
          clock: shared.clock,
          maxGroups: shared.maxGroups,
          pool: shared.pool,
        },
        onProgress,
      );
      return { view: view.id, params, meta: viewMeta(prepared.meta), result };
    },
  };
}

/**
 * The queries of a read that depends on another, validated like any query (the generic schema, with the filters the view fixes) and given their own `limit`, which
 * may pass the cap of a client's query. A query the schema refuses is a defect of the view, never of the client.
 */
function followUpQueries(view: OnePeriodView, follow: FollowUp, read: Readonly<Record<string, QueryResult>>, params: ViewParams): readonly CompiledQuery[] {
  const asked = follow.queries(read, params);
  try {
    const parsed = parseQueryRequest({ period: 'today', ...(view.filters.fixed === undefined ? {} : { filters: view.filters.fixed }), queries: asked.map(({ limit, ...rest }) => rest) });
    return parsed.queries.map((query, position) => {
      const limit = (asked[position] as Record<string, unknown>)['limit'] ?? query.limit;
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > FOLLOW_UP_MAX_LIMIT) {
        throw new Error(`The view ${view.id} reads a query with an invalid limit (${query.id})`);
      }
      return { ...query, limit };
    });
  } catch (error) {
    // the generic schema only ever refuses with `422`; the view is what is wrong
    throw new Error(`The view ${view.id} reads an invalid query`, { cause: error });
  }
}

/**
 * Reads the dependent reads of a view of one period after the first, each narrowed to what the results already read name (the products, the places), and gives the
 * results of all the reads together. What a read is narrowed to is checked here: a product that is not a value of the product filter is a defect of the view.
 */
async function runFollowUps(view: OnePeriodView, follows: readonly FollowUp[], base: QueryRequest, shared: Omit<ViewInput, 'request'>, params: ViewParams, first: QueryResponse, firstTotal: number, onProgress: ProgressListener | undefined): Promise<Readonly<Record<string, QueryResult>>> {
  let read: Readonly<Record<string, QueryResult>> = first.results;
  let done = firstTotal;
  for (const [position, follow] of follows.entries()) {
    const queries = followUpQueries(view, follow, read, params);
    const products = follow.products?.(read, params);
    if (products !== undefined && !products.every(isProductFilterValue)) {
      throw new Error(`The view ${view.id} narrows a read to a value that is not a product`);
    }
    if (products !== undefined && products.length > FOLLOW_UP_MAX_PRODUCTS) {
      throw new Error(`The view ${view.id} narrows a read to more than ${String(FOLLOW_UP_MAX_PRODUCTS)} products`);
    }
    const places = follow.places?.(read, params);
    const request: QueryRequest = { ...base, queries, filters: { ...base.filters, ...(products === undefined ? {} : { products }) }, ...(places === undefined ? {} : { places }) };
    const prepared = await prepareQuery({ ...shared, request });
    const before = done;
    let last = 0;
    const response = await prepared.run(
      onProgress === undefined
        ? undefined
        : (progress) => {
            last = progress.total;
            onProgress({ done: before + progress.done, total: before + progress.total * (follows.length - position) });
          },
    );
    done += last;
    if (queries.some((query) => (response.results[query.id] as QueryResult).truncated)) {
      throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_GROUPS);
    }
    read = { ...read, ...response.results };
  }
  return read;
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
    if (view.compute !== undefined) {
      return prepareComputed(shared, view, params, viewRequest.request);
    }
    const cache = shared.cache ?? {};
    const prepared = await prepareQuery({ ...shared, cache, request: viewRequest.request });
    return {
      run: async (onProgress) => {
        if (view.followUps === undefined) {
          const response = await prepared.run(onProgress);
          return { view: view.id, params, meta: viewMeta(response.meta), result: view.derive(response.results, params, { period: response.meta.period }), ...(tables ? { tables: response.results } : {}) };
        }
        // the progress counts the slices of every read: the reads to come are assumed as long as the one running
        let firstTotal = 0;
        const reads = view.followUps.length + 1;
        const response = await prepared.run(
          onProgress === undefined
            ? undefined
            : (progress) => {
                firstTotal = progress.total;
                onProgress({ done: progress.done, total: progress.total * reads });
              },
        );
        const results = await runFollowUps(view, view.followUps, viewRequest.request, { ...shared, cache }, params, response, firstTotal, onProgress);
        return {
          view: view.id,
          params,
          meta: viewMeta(response.meta),
          result: view.derive(results, params, { period: response.meta.period }),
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
