import type { Document } from 'mongodb';
import type { StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { addDays, countDays } from '../semantic/accounting-day.ts';
import { prepareQuery } from '../semantic/execute.ts';
import type { PrepareCache, PreparedQuery, Progress, ProgressListener, QueryMeta, ScopePlace } from '../semantic/execute.ts';
import { MAX_GROUPS, TOO_MANY_GROUPS } from '../semantic/merge.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import type { QueryRequest } from '../semantic/query.schema.ts';
import { buildAnswer, buildDays, tableItems } from './blocks.ts';
import { labelsOf } from './labels.ts';
import type { AdvancedAnswer, DayBlock, PlaceTables } from './blocks.ts';
import { planPasses, planQueries } from './plan.ts';
import type { PlanOptions } from './plan.ts';
import type { AdvancedRequest } from './schema.ts';

/** Most accounting days the page asks the blocks of the days for: the files have no such limit. */
export const MAX_PAGE_DAYS = 62;

/** Most place-days (a place and an accounting day) the page asks the blocks of the days for: 62 days of 50 places. A file has no such limit. */
export const MAX_PAGE_PLACE_DAYS = 62 * 50;

/** Progress units of one pass (a place, or a part of its period): the passes are counted, the slices inside a pass fill its unit. */
const PASS_UNITS = 1000;

/** What {@link prepareAdvanced} needs. */
export interface AdvancedInput {
  readonly databases: StatsDatabases;
  /** The validated context of the token. */
  readonly context: StatsRequestContext;
  readonly request: AdvancedRequest;
  /** `maxTimeMS` of every read. */
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  /** Current time in milliseconds. */
  readonly now: () => number;
  readonly requestId?: string | undefined;
  /** The memory of the merged groups of the whole process. */
  readonly pool?: ProcessBudget | undefined;
  /** Accounting days of every slice (tests). */
  readonly sliceDays?: number | undefined;
  /** Most keys one pass may hold (tests). */
  readonly maxGroups?: number | undefined;
  /** Most groups the passes may hold together for the final merge, and most rows of the tables of the places ({@link MAX_GROUPS} by default). */
  readonly maxInjected?: number | undefined;
}

/** Receives the blocks of the days of a place as soon as its pass is done. */
export type DaySink = (blocks: readonly DayBlock[]) => void | Promise<void>;

/** The report ready to run: the perimeter is resolved and everything that can say `404` is known. */
export interface PreparedAdvanced {
  readonly meta: QueryMeta;
  /** The query the report runs (the period, the places and the filters, with the fixed queries): the header of a file is written from it. */
  readonly query: QueryRequest;
  readonly options: PlanOptions;
  /** The places of the perimeter with their company. */
  readonly places: readonly ScopePlace[];
  /** The names of the companies of the places. */
  readonly companies: ReadonlyMap<string, string>;
  /** The name of a company in the language of the token, "unknown" for a place without company or a company without a name (a file never shows an id). */
  companyLabel(companyId: string | null): string;
  /** The name of a place in the language of the token, "unknown" for a place without a name. */
  placeLabel(place: ScopePlace): string;
  /**
   * Reads the period and builds the answer. Without the days one pass reads every place. With the days the places are read ONE AT A TIME, so the keys budget is that of one place
   * (a place whose period still passes it is read in parts of its period): the blocks of the days of each place go to `onDays` (or into the answer when it is absent) and the
   * place, company and grand total levels are added up exactly from the groups of every pass.
   *
   * @param onProgress Told before the first pass and as the slices of the passes are read (the numbers are in units, only their ratio means something).
   * @param onDays Receives the day blocks of each place and keeps them out of the answer.
   * @returns The answer.
   * @throws {HttpError} `503 STATS_TOO_HEAVY` when a single day of a place cannot be read within the time limit or holds too many rows.
   */
  run(onProgress?: ProgressListener, onDays?: DaySink): Promise<AdvancedAnswer>;
}

/** Whether a failure is the refusal of a request that holds too many keys (a smaller read can succeed). */
function isTooManyKeys(error: unknown): boolean {
  return error instanceof HttpError && error.code === 'STATS_TOO_HEAVY' && error.message === TOO_MANY_GROUPS;
}

/**
 * Prepares the advanced report: its fixed queries (see {@link planQueries}) are run by the same executor as every other statistics query (the perimeter
 * from the token, the period read in slices, exact sums, the keys budget), and the answer is arranged in blocks. The fiscal documents (credit notes, deferred invoices)
 * are left out when the request filters on operators or customers (a document has neither).
 *
 * @param input Databases, token context, validated request and limits.
 * @returns The prepared report.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function prepareAdvanced(input: AdvancedInput): Promise<PreparedAdvanced> {
  const { request } = input;
  const filters = request.query.filters;
  const options: PlanOptions = { days: request.days, categories: request.categories, products: request.products, logs: request.logs, documents: filters?.operators === undefined && filters?.customers === undefined };
  const passes = planPasses(options);
  const unknown = labelsOf(input.context.lang).unknown;
  /** The injected groups of the final merge, filled by the passes (the final merge reads them when it runs). */
  const inject = new Map<string, Document[]>();
  /** What the passes share, read once. */
  const cache: PrepareCache = {};
  const base = {
    databases: input.databases,
    context: input.context,
    maxTimeMs: input.maxTimeMs,
    signal: input.signal,
    now: input.now,
    cache,
    ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
    ...(input.pool === undefined ? {} : { pool: input.pool }),
    ...(input.sliceDays === undefined ? {} : { sliceDays: input.sliceDays }),
  };
  // the keys budget is the one of a pass (the final merge holds the levels of every place, a few keys each)
  const passBudget = input.maxGroups === undefined ? {} : { maxGroups: input.maxGroups };
  const maxInjected = input.maxInjected ?? MAX_GROUPS;
  // Without the days one query set reads every place; with them this prepares the final merge of the levels, which reads nothing itself.
  const query: QueryRequest = { ...request.query, queries: options.days ? passes.final : planQueries(options) };
  const prepared = await prepareQuery({ ...base, request: query, ...(options.days ? { inject } : {}) });
  const finish = (response: Awaited<ReturnType<PreparedQuery['run']>>, days?: readonly DayBlock[], tables?: ReadonlyMap<string, PlaceTables>): AdvancedAnswer => buildAnswer(response, prepared.places, options, input.now(), days, tables);
  return {
    meta: prepared.meta,
    query,
    options,
    places: prepared.places,
    companies: prepared.companies,
    companyLabel: (companyId) => prepared.companies.get(companyId as string) ?? unknown,
    placeLabel: (place) => place.name ?? unknown,
    run: async (onProgress, onDays) => {
      if (!options.days) {
        return finish(await prepared.run(onProgress));
      }
      const kept: DayBlock[] = [];
      const tables = new Map<string, PlaceTables>();
      /** Groups held for the final merge, and rows of the tables kept: together bounded by `maxInjected`, refused as soon as they pass it. */
      let held = 0;
      const hold = (count: number): void => {
        held += count;
        if (held > maxInjected) {
          throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_GROUPS);
        }
      };
      let done = 0;
      let total = prepared.places.length;
      const report = (inside: Progress | null): void => onProgress?.({ done: done * PASS_UNITS + (inside === null || inside.total === 0 ? 0 : Math.floor((PASS_UNITS * inside.done) / inside.total)), total: total * PASS_UNITS });
      report(null);
      /** One pass: a place and a window of its period; the groups of its tables are added to `own`. */
      const pass = async (place: string, window: Partial<QueryRequest>, own: Map<string, Document[]>): Promise<void> => {
        const pending = await prepareQuery({ ...base, ...passBudget, request: { ...request.query, ...window, places: [place], queries: passes.pass } });
        let result: Awaited<ReturnType<PreparedQuery['runCollecting']>>;
        try {
          result = await pending.runCollecting([...passes.collect, ...passes.tables.map((table) => table.id)], report);
        } catch (error) {
          const { from, to } = pending.meta.period;
          const length = countDays(from, to);
          if (!isTooManyKeys(error) || length < 2) {
            throw error;
          }
          // The place passes the keys budget alone: its period is read in two parts (the hours that narrow the first and the last day stay with them).
          const middle = addDays(from, Math.floor((length - 1) / 2));
          total += 1;
          await pass(place, { period: undefined, from, to: middle, fromTime: request.query.fromTime, toTime: undefined }, own);
          await pass(place, { period: undefined, from: addDays(middle, 1), to, fromTime: undefined, toTime: request.query.toTime }, own);
          return;
        }
        for (const [id, groups] of result.groups) {
          const target = passes.collect.includes(id) ? inject : own;
          if (target === inject) {
            hold(groups.length);
          }
          target.set(id, [...(target.get(id) ?? []), ...groups]);
        }
        const blocks = buildDays(result.response, [place], options);
        if (onDays === undefined) {
          for (const block of blocks) {
            kept.push(block);
          }
        } else {
          await onDays(blocks);
        }
        done += 1;
        report(null);
      };
      for (const place of prepared.places) {
        input.signal.throwIfAborted();
        const own = new Map<string, Document[]>();
        await pass(place.id, {}, own);
        if (passes.tables.length > 0) {
          // The tables of the place: finalized now, from its own groups only (the parts of its period added up exactly), then kept as small items.
          const merge = await prepareQuery({ ...base, request: { ...request.query, places: [place.id], queries: passes.tables }, inject: own });
          const items = tableItems(await merge.run(), place.id, options);
          hold((items.categories?.rows.length ?? 0) + (items.products?.rows.length ?? 0));
          tables.set(place.id, items);
        }
      }
      return finish(await prepared.run(), onDays === undefined ? kept : undefined, passes.tables.length > 0 ? tables : undefined);
    },
  };
}
