import type { Document } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { addDays } from '../semantic/accounting-day.ts';
import type { DimensionContext } from '../semantic/catalog.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { ZERO, add, fromValue } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { finite } from '../semantic/expressions.ts';
import { NO_LINE_REFERENCE, normalizationStages, sourceStages } from '../semantic/normalize.ts';
import type { RequestedDays } from '../semantic/scope.ts';
import type { ActiveCalendar } from '../semantic/slices.ts';
import type { CatalogWindow } from './catalog.ts';
import { windowStart } from './dates.ts';
import { MAX_SLICE_ROWS, SliceTooBigError, absorbBatch, readInSlices, resolveScope, scanPipeline, windowCalendars } from './scan.ts';

/** Customers read per pass over the sales: the ids of a pass go in one `$in` of the sales' index. */
export const FACTS_CUSTOMER_CHUNK = 2000;

/** Accounting days of the `30d` and `90d` windows. */
const WINDOW_DAYS = { '30d': 30, '90d': 90 } as const;

/** What one window holds of a customer. */
export interface RawWindow {
  visits: number;
  sales: number;
  revenue: Decimal;
}

/** The facts of a customer over a set of places, for the windows that were asked for. */
export interface CustomerFacts {
  readonly windows: Partial<Record<CatalogWindow, RawWindow>>;
  /** First and last accounting day with a visit inside the profiling window. */
  first: string;
  last: string;
  /** Quantity bought by product and window. */
  readonly products: Map<string, Partial<Record<CatalogWindow, Decimal>>>;
}

/** What {@link scanFacts} gives back. */
export interface FactsResult {
  /** The last accounting day of the period (the first place's): the days since a visit are counted up to it. */
  readonly asOf: string;
  /** The facts of the customers that have at least one visit in the profiling window of the set. */
  readonly customers: Map<string, CustomerFacts>;
}

/** What {@link scanFacts} needs. */
export interface FactsInput {
  readonly databases: StatsDatabases;
  /** Gives the scope of places: the places of the request are looked up inside the places of this context. */
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  /** The days (or the relative period) the windows end with and the places of the set (all of the scope when absent). */
  readonly request: RequestedDays & { readonly places?: readonly string[] | undefined };
  /** The customers to read the facts of (hex ids): nothing else is read. */
  readonly customers: readonly string[];
  /** The windows to count (`window` is always counted: it gives the first and the last visit). */
  readonly windows: readonly CatalogWindow[];
  /** The products (hex ids) to count the quantity of. */
  readonly products: readonly string[];
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly onProgress?: ProgressListener | undefined;
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxSliceRows?: number | undefined;
  /** Customers per pass (tests). */
  readonly chunk?: number | undefined;
}

/** The exact quantity of a line of a sale. */
const quantity = (): Document => ({ $convert: { input: finite('$_lines.qty'), to: 'decimal', onError: 0, onNull: 0 } });

/** The pipeline of the products: the lines of the products asked for, by customer, place, accounting day and product. */
function productPipeline(calendars: readonly ActiveCalendar[], customers: readonly string[], products: readonly string[]): Document[] {
  const places = calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
  const perimeter = (perimeterMatch(calendars, false, undefined, customers) as { $match: Document }).$match;
  return [
    ...sourceStages({ $and: [perimeter, { 'customer._id': { $exists: true } }, { 'customer._id': { $type: ['objectId', 'string'] } }] }),
    ...normalizationStages(places, NO_LINE_REFERENCE),
    { $match: { _normal: true, _cid: { $ne: null } } },
    { $unwind: '$_lines' },
    { $match: { '_lines.excl': false, '_lines.pid': { $in: [...products] } } },
    { $group: { _id: { c: '$_cid', p: '$_pid', d: '$_day', k: '$_lines.pid' }, q: { $sum: quantity() } } },
  ];
}

/**
 * Reads the facts of customers over a set of places, for the rules and segments that need windows of their own (`30d`, `90d`) or the quantity of a product: for each customer, the visits
 * (a place and an accounting day), the sales and the revenue of each window, the first and the last visit of the profiling window and the quantity of each product. Only the customers asked for
 * are read (in passes of {@link FACTS_CUSTOMER_CHUNK}), in slices of accounting days like every CRM read. The windows end on the last accounting day of each place's period; a visit is counted in the
 * window of its own place. The result holds only customers with a visit in the profiling window: a customer the set does not know is simply absent.
 *
 * @param input Databases, scope, customers, windows, products and limits.
 * @returns The last day of the period and the facts by customer id.
 * @throws {HttpError} `404 PLACE_NOT_FOUND`, `404 GROUP_NOT_FOUND`, `503 STATS_TOO_HEAVY`.
 */
export async function scanFacts(input: FactsInput): Promise<FactsResult> {
  const { context, signal } = input;
  const options = { maxTimeMs: input.maxTimeMs, signal };
  const { groupDb, settings, calendars, days } = await resolveScope(input.databases, context, input.request, options, input.now());
  const customers = new Map<string, CustomerFacts>();
  const result: FactsResult = { asOf: days.to, customers };
  const active = windowCalendars(calendars, context.crm.profilingMonths);
  const tracked = [...new Set<CatalogWindow>([...input.windows, 'window'])];
  const starts = new Map(
    active.map((calendar) => [calendar.id, Object.fromEntries(tracked.map((window) => [window, window === 'window' ? windowStart(calendar.days.to, context.crm.profilingMonths) : addDays(calendar.days.to, 1 - WINDOW_DAYS[window])])) as Record<CatalogWindow, string>] as const),
  );
  const dimensionContext: DimensionContext = { lang: context.lang, timeSlots: settings.timeSlots, categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  const maxSliceRows = input.maxSliceRows ?? MAX_SLICE_ROWS;
  const comment = `stats-service ${input.requestId}`;
  const size = input.chunk ?? FACTS_CUSTOMER_CHUNK;

  /** Reads the slices of one pass and adds each row with `absorb`. */
  const readPass = (pipelineOf: (slice: ActiveCalendar[]) => Document[], absorb: (row: Document) => void, onProgress?: ProgressListener): Promise<void> =>
    readInSlices({
      active,
      signal,
      sliceDays: input.sliceDays,
      clock: input.clock,
      onProgress,
      read: async (slice) => {
        const batch: Document[] = [];
        const cursor = groupDb.collection('sales').aggregate(pipelineOf(slice), { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal, comment });
        for await (const row of cursor) {
          batch.push(row);
          if (batch.length > maxSliceRows) {
            await cursor.close();
            throw new SliceTooBigError();
          }
        }
        return () => absorbBatch(batch, absorb);
      },
    });

  const factsOf = (id: string): CustomerFacts => {
    let facts = customers.get(id);
    if (facts === undefined) {
      facts = { windows: {}, first: '', last: '', products: new Map() };
      customers.set(id, facts);
    }
    return facts;
  };
  const absorbVisit = (row: Document): void => {
    const { c, p, d } = row['_id'] as { c: string; p: string; d: string };
    const facts = factsOf(c);
    const from = starts.get(p) as Record<CatalogWindow, string>;
    const revenue = fromValue(row['rev']);
    for (const window of tracked) {
      if (d >= from[window]) {
        const held = (facts.windows[window] ??= { visits: 0, sales: 0, revenue: ZERO });
        held.visits += 1;
        held.sales += row['n'] as number;
        held.revenue = add(held.revenue, revenue);
      }
    }
    facts.first = facts.first === '' || d < facts.first ? d : facts.first;
    facts.last = d > facts.last ? d : facts.last;
  };
  const absorbProduct = (row: Document): void => {
    const { c, p, d, k } = row['_id'] as { c: string; p: string; d: string; k: string };
    const facts = factsOf(c);
    const from = starts.get(p) as Record<CatalogWindow, string>;
    const quantities = facts.products.get(k) ?? {};
    facts.products.set(k, quantities);
    for (const window of tracked) {
      if (d >= from[window]) {
        quantities[window] = add(quantities[window] ?? ZERO, fromValue(row['q']));
      }
    }
  };
  for (let start = 0; start < input.customers.length; start += size) {
    const chunk = input.customers.slice(start, start + size);
    await readPass((slice) => scanPipeline(slice, { customers: chunk, margin: false, habits: false, reference: NO_LINE_REFERENCE, context: dimensionContext }), absorbVisit, input.onProgress);
    if (input.products.length > 0) {
      await readPass((slice) => productPipeline(slice, chunk, input.products), absorbProduct);
    }
  }
  return result;
}
