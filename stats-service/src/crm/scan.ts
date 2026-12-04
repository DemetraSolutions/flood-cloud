import type { Document } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { DEFAULT_TIME_ZONE, accountingInterval, resolveDayStart } from '../semantic/accounting-day.ts';
import type { Interval } from '../semantic/accounting-day.ts';
import { dimensionOf } from '../semantic/catalog.ts';
import type { DimensionContext } from '../semantic/catalog.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { ZERO, add, fromValue } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { isTooHeavy } from '../semantic/execute.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { finite } from '../semantic/expressions.ts';
import { MAX_GROUPS, YIELD_EVERY, ProcessBudget, admit, chargeKey, createBudget, releaseBudget, yieldToLoop } from '../semantic/merge.ts';
import { NO_LINE_REFERENCE, normalizationStages, sourceStages } from '../semantic/normalize.ts';
import type { LineReference } from '../semantic/normalize.ts';
import { loadBundleCosts } from '../semantic/reference.ts';
import { buildCalendars, loadGroupSettings, loadPlaces, resolveDays } from '../semantic/scope.ts';
import type { GroupStatsSettings, PlaceCalendar, ReadOptions, RequestedDays } from '../semantic/scope.ts';
import { periodDays, sliceCalendars } from '../semantic/slices.ts';
import type { ActiveCalendar, DayRange } from '../semantic/slices.ts';
import { monthIndex, windowStart } from './dates.ts';

/** First accounting day a full-history read starts from: nothing earlier is read, and the answer says so (`meta.historyFrom`). */
export const HISTORY_FLOOR = '2010-01-01';

/** Most customers one request keeps a state for (beyond it the request is `503 STATS_TOO_HEAVY`, checked while the states are made). */
export const MAX_CUSTOMERS = 200_000;

/**
 * The accumulators a customer counts for in the memory budget, besides the key itself: 6 + 34 = 40 units of 64 bytes, 2.5 KB. The charge is kept until the answer or the file is built, so it covers everything a customer
 * costs while the request runs: its state (fixed size), its contact facts, its profile, its candidate row, the sorted entry and the row of an export. The figure is an estimate from the size of those records (about 0.7 KB for the state, 1.5 KB for the copies), rounded up.
 */
export const STATE_ACCUMULATORS = 34;

/** Most rows (customer, place, day) one slice may hold before it is read again in halves. */
export const MAX_SLICE_ROWS = 50_000;

/** Most accounting days of a slice of a CRM read: the sales of customers are few (2 to 3 percent), so slices are long. */
export const MAX_SLICE_DAYS = 366;

/** Accounting days of the first slice of a CRM read. */
export const FIRST_SLICE_DAYS = 92;

/** Time one slice is sized for, in milliseconds. */
const TARGET_SLICE_MS = 15_000;

/** How many months before the end of the period the bits of {@link CustomerState.mask} start counting (the window is at most 36 months, plus the months its ends fall in). */
export const MASK_MONTHS = 40;

/** The first accounting day, the last one and the first day of the window of a place. */
export interface PlaceBounds {
  /** First accounting day of the period (in the window read, never before the window). */
  readonly periodFrom: string;
  /** Last accounting day of the period. */
  readonly periodTo: string;
  /** First accounting day of the profiling window. */
  readonly windowFrom: string;
}

/**
 * What a request knows of one customer, a record of FIXED size whatever the number of sales: dates, counters, decimals and a bitmask of months. Facts of the window are only ever
 * counted from sales inside the window; `beforePeriod` and `beforeWindow` are the only facts of the full history, and exist only in a history read.
 */
export interface CustomerState {
  readonly id: string;
  /** The latest non-empty copied name with its date (`<ISO date>|<name>`), the greater of the keys is the later. */
  nameKey: string | null;
  /** Visits (a visit is a place and an accounting day) and revenue of the period (inside the window for a window read). */
  visitsPeriod: number;
  revenuePeriod: Decimal;
  /** Sales (documents) of the period, the count behind {@link CustomerState.revenuePeriod}. */
  salesPeriod: number;
  /** There was a visit before the period (in what was read). */
  beforePeriod: boolean;
  /** There was a visit before the window (history read only). */
  beforeWindow: boolean;
  visitsWindow: number;
  salesWindow: number;
  revenueWindow: Decimal;
  firstWindow: string | null;
  lastWindow: string | null;
  /** Months of the window with a visit: the bit `k` is the month `monthIndex(end of period) - MASK_MONTHS + k`. A number, so `2 ** k` is added once. */
  mask: number;
  /** Sums of the lines of the window: net, net with the average cost, the average cost (only when the margin is asked for). */
  net: Decimal;
  netWithCost: Decimal;
  cost: Decimal;
}

/** One visit of a customer (a place and an accounting day), read for the card of a single customer. */
export interface VisitRow {
  readonly place: string;
  readonly day: string;
  readonly sales: number;
  readonly revenue: Decimal;
  /** ISO weekday 1 to 7. */
  readonly weekday: number;
  /** Label of the time slot, `null` when no slot has the hour. */
  readonly slot: string | null;
  readonly channel: string;
  /** Amount paid by each payment channel in the visit. */
  readonly payments: Readonly<Record<'cash' | 'electronic' | 'cheque' | 'tickets' | 'unpaid' | 'fidelityCredit', Decimal>>;
}

/** What the answer says about the read. */
export interface ScanMeta {
  readonly timezone: string;
  readonly places: ReadonlyArray<{ readonly id: string; readonly name: string | null; readonly timezone: string }>;
  /** The accounting days of the period (those of the first place for a relative period). */
  readonly period: { readonly from: string; readonly to: string };
  /** The profiling window that ends at the end of the period. */
  readonly window: { readonly from: string; readonly to: string; readonly months: number };
  /** `window`: only the sales of the window were read. `history`: the whole history of the sales with a customer, from `historyFrom`. */
  readonly horizon: 'window' | 'history';
  /** First day a history read looks at (only for `history`). */
  readonly historyFrom?: string;
  /** The first accounting day with a sale of a customer found by the read (`null` when none). */
  readonly dataSince: string | null;
}

/**
 * Applies `absorb` to every row of a slice, giving the event loop a turn every {@link YIELD_EVERY} rows (so the heartbeat of a stream keeps flowing).
 *
 * @param batch The rows of one slice.
 * @param absorb What to do with a row; it may wait (for memory).
 */
export async function absorbBatch(batch: readonly Document[], absorb: (row: Document) => Promise<void> | void): Promise<void> {
  let seen = 0;
  for (const row of batch) {
    await absorb(row);
    seen += 1;
    if (seen % YIELD_EVERY === 0) {
      await yieldToLoop();
    }
  }
}

/** The result of a read of the sales of customers. */
export interface Scan {
  readonly meta: ScanMeta;
  /** The state of each customer id (every customer copied with an id, before the contacts are checked). */
  readonly states: Map<string, CustomerState>;
  /** The visits inside the window, only when asked for (the card of one customer). */
  readonly rows: VisitRow[] | null;
  /** Bounds by place id. */
  readonly bounds: ReadonlyMap<string, PlaceBounds>;
  /** The months mask base: `monthIndex(end of period) - MASK_MONTHS`. */
  readonly maskBase: number;
  /** The places of the perimeter with the accounting days of the period. */
  readonly calendars: readonly PlaceCalendar[];
  /** Gives back what the states took of the memory of the process. The caller calls it when the answer or the file is built (safe to call again). */
  readonly release: () => void;
}

/** What {@link scanCustomers} needs. */
export interface ScanInput {
  readonly databases: StatsDatabases;
  /** The token context of a `crm` request. */
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  /** The days (or the relative period) and the places the caller asked for. */
  readonly request: RequestedDays & { readonly places?: readonly string[] | undefined };
  /** `window` reads the profiling window only, `history` the whole history of the customers' sales. */
  readonly mode: 'window' | 'history';
  /** Only these customers (hex ids): the card of one customer. */
  readonly customers?: readonly string[] | undefined;
  /** Read the lines for the margin per customer (the caller has `stats:read`). */
  readonly margin: boolean;
  /** Keep the visits of the window (the card). */
  readonly collectRows: boolean;
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly pool?: ProcessBudget | undefined;
  readonly onProgress?: ProgressListener | undefined;
  /** Accounting days of EVERY slice (tests): when absent the size follows the time of the slices. */
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxCustomers?: number | undefined;
  readonly maxSliceRows?: number | undefined;
}

/** The sum of a decimal field, exact. */
const dec = (expression: string): Document => ({ $convert: { input: finite(expression), to: 'decimal', onError: 0, onNull: 0 } });

/** The exact sum, over the lines that count (no discount or ticket-difference line), of a field of the line. */
const lineSum = (field: string): Document => ({
  $sum: { $map: { input: { $filter: { input: '$_lines', as: 'l', cond: { $eq: ['$$l.excl', false] } } }, as: 'l', in: dec(`$$l.${field}`) } },
});

/** Payment channels of a visit, with the field each one sums. */
const PAYMENT_FIELDS = { cash: '$_cash', electronic: '$_electronic', cheque: '$_cheque', tickets: '$_tickets', unpaid: '$_unpaid', fidelityCredit: '$_credit' } as const;

/** The days a request covers in each place: the period it asked for, the window that ends with it and where the read starts. */
function boundsOf(days: { from: string; to: string }, months: number, mode: 'window' | 'history'): PlaceBounds {
  const windowFrom = windowStart(days.to, months);
  return { periodFrom: mode === 'window' && days.from < windowFrom ? windowFrom : days.from, periodTo: days.to, windowFrom };
}

/** A new, empty state. */
function emptyState(id: string): CustomerState {
  return { id, nameKey: null, visitsPeriod: 0, revenuePeriod: ZERO, salesPeriod: 0, beforePeriod: false, beforeWindow: false, visitsWindow: 0, salesWindow: 0, revenueWindow: ZERO, firstWindow: null, lastWindow: null, mask: 0, net: ZERO, netWithCost: ZERO, cost: ZERO };
}

/** Whether the bit `k` of a mask made of the sum of powers of two is set. */
export function bitSet(mask: number, k: number): boolean {
  return Math.floor(mask / 2 ** k) % 2 === 1;
}

/**
 * The aggregation of one slice: the sales of the customers of the perimeter (the constant predicate of the partial index first, then the type of the id), normalized as every statistics
 * query does, grouped by customer, place and ACCOUNTING DAY of the place. As every day of a place lies inside one slice, the groups of different slices never share a key, so the visits add up.
 *
 * @param calendars The places of the slice with their intervals.
 * @param options The perimeter's extras: the customers narrowed to, the lines read for the margin, the habits, the catalog the lines need and the context of the dimensions.
 * @returns The pipeline.
 */
export function scanPipeline(calendars: readonly ActiveCalendar[], options: { customers?: readonly string[]; margin: boolean; habits: boolean; reference: LineReference; context: DimensionContext }): Document[] {
  const places = calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
  const perimeter = (perimeterMatch(calendars, false, undefined, options.customers) as { $match: Document }).$match;
  // the constant predicate of the partial index, then the type filter (an id is an ObjectId or a text; anything else is a copy without id)
  const match = { $and: [perimeter, { 'customer._id': { $exists: true } }, { 'customer._id': { $type: ['objectId', 'string'] } }] };
  const label = (dimensionOf('customer').label as (context: DimensionContext) => Document)(options.context);
  const slot = dimensionOf('timeSlot').fields(options.context)['timeSlot'];
  const channel = dimensionOf('orderChannel').fields(options.context)['orderChannel'];
  return [
    ...sourceStages(match),
    ...normalizationStages(places, options.reference),
    { $match: { _normal: true, _cid: { $ne: null } } },
    { $addFields: { _cn: label } },
    {
      $group: {
        _id: { c: '$_cid', p: '$_pid', d: '$_day' },
        n: { $sum: 1 },
        rev: { $sum: dec('$_revenue') },
        nm: { $max: { $cond: [{ $ne: ['$_cn', null] }, { $concat: [{ $dateToString: { format: '%Y-%m-%dT%H:%M:%S.%LZ', date: '$date' } }, '|', '$_cn'] }, null] } },
        ...(options.margin ? { net: { $sum: lineSum('net') }, na: { $sum: lineSum('netA') }, ac: { $sum: lineSum('avgc') } } : {}),
        ...(options.habits
          ? { wd: { $min: '$_wd' }, sl: { $min: slot }, ch: { $min: channel }, ...Object.fromEntries(Object.entries(PAYMENT_FIELDS).map(([name, path]) => [`p_${name}`, { $sum: dec(path) }])) }
          : {}),
      },
    },
  ];
}

/** Adds the visit of one group row to the state of its customer. */
function absorb(state: CustomerState, row: Document, bounds: PlaceBounds, maskBase: number, margin: boolean): void {
  const { d } = row['_id'] as { d: string };
  const revenue = fromValue(row['rev']);
  if (row['nm'] !== null && row['nm'] !== undefined && (state.nameKey === null || (row['nm'] as string) > state.nameKey)) {
    state.nameKey = row['nm'] as string;
  }
  if (d < bounds.periodFrom) {
    state.beforePeriod = true;
  } else {
    state.visitsPeriod += 1;
    state.salesPeriod += row['n'] as number;
    state.revenuePeriod = add(state.revenuePeriod, revenue);
  }
  if (d < bounds.windowFrom) {
    state.beforeWindow = true;
    return;
  }
  state.visitsWindow += 1;
  state.salesWindow += row['n'] as number;
  state.revenueWindow = add(state.revenueWindow, revenue);
  state.firstWindow = state.firstWindow === null || d < state.firstWindow ? d : state.firstWindow;
  state.lastWindow = state.lastWindow === null || d > state.lastWindow ? d : state.lastWindow;
  const bit = Math.min(MASK_MONTHS + 1, Math.max(0, monthIndex(d) - maskBase));
  if (!bitSet(state.mask, bit)) {
    state.mask += 2 ** bit;
  }
  if (margin) {
    state.net = add(state.net, fromValue(row['net']));
    state.netWithCost = add(state.netWithCost, fromValue(row['na']));
    state.cost = add(state.cost, fromValue(row['ac']));
  }
}

/** The visit a group row stands for, for the card. */
function visitOf(row: Document): VisitRow {
  const { p, d } = row['_id'] as { p: string; d: string };
  return {
    place: p,
    day: d,
    sales: row['n'] as number,
    revenue: fromValue(row['rev']),
    weekday: row['wd'] as number,
    slot: row['sl'] as string | null,
    channel: row['ch'] as string,
    payments: Object.fromEntries(Object.keys(PAYMENT_FIELDS).map((name) => [name, fromValue(row[`p_${name}`])])) as VisitRow['payments'],
  };
}

/** A slice that holds more rows than the limit: it is read again in halves. */
export class SliceTooBigError extends Error {
  constructor() {
    super('The slice holds too many rows');
    this.name = 'SliceTooBigError';
  }
}

/** What {@link readInSlices} needs. */
export interface SliceLoop {
  /** The places that have something to read, with the days to read in each. */
  readonly active: readonly ActiveCalendar[];
  readonly signal: AbortSignal;
  /** Accounting days of EVERY slice (tests): when absent the size follows the time of the slices. */
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly onProgress?: ProgressListener | undefined;
  /**
   * Reads one slice and gives back what adds it to the answer. The reading is the only part that may fail with a "too heavy" error (the slice is then read again in halves), so it must change nothing;
   * the function it returns is run once, only when the whole slice was read.
   */
  readonly read: (slice: ActiveCalendar[]) => Promise<() => Promise<void>>;
}

/**
 * Reads the days of the places slice by slice, each cut on the day grid of each place ({@link sliceCalendars}), the first one of {@link FIRST_SLICE_DAYS} days and then as long as the time
 * of the last one allows (at most {@link MAX_SLICE_DAYS}); a slice that is too heavy (it passes its time limit, its answer is too big or it holds too many rows) is read again in halves, down to one day.
 *
 * @param loop What to read and how.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when a single day is too heavy.
 */
export async function readInSlices(loop: SliceLoop): Promise<void> {
  if (loop.active.length === 0) {
    loop.onProgress?.({ done: 0, total: 0 });
    return;
  }
  const clock = loop.clock ?? (() => performance.now());
  const fixed = loop.sliceDays !== undefined;
  let size = loop.sliceDays ?? FIRST_SLICE_DAYS;
  const total = Math.max(...loop.active.map(periodDays));
  let cursor = 0;
  let done = 0;
  const report = (): void => loop.onProgress?.({ done, total: done + Math.ceil((total - cursor) / size) });
  report();
  while (cursor < total) {
    loop.signal.throwIfAborted();
    const range: DayRange = { from: cursor, to: Math.min(cursor + size, total) };
    const length = range.to - range.from;
    const startedAt = clock();
    let commit: () => Promise<void>;
    try {
      commit = await loop.read(sliceCalendars(loop.active, range));
    } catch (error) {
      if (!isTooHeavy(error) && !(error instanceof SliceTooBigError)) {
        throw error;
      }
      if (length === 1) {
        throw new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places');
      }
      size = Math.ceil(length / 2);
      report();
      continue;
    }
    await commit();
    cursor = range.to;
    done += 1;
    if (!fixed) {
      const wanted = Math.round((length * TARGET_SLICE_MS) / Math.max(clock() - startedAt, 1));
      size = Math.max(1, Math.min(wanted, length * 2, MAX_SLICE_DAYS));
    }
    report();
  }
}

/** The perimeter of a request: the database of the group, its settings and the places with their calendar. */
export interface Scope {
  readonly groupDb: ReturnType<StatsDatabases['group']>;
  readonly settings: GroupStatsSettings;
  readonly calendars: PlaceCalendar[];
  /** The accounting days of the period (those of the first place; the default time zone's when no place is in the perimeter). */
  readonly days: { readonly from: string; readonly to: string };
}

/**
 * Resolves the perimeter of a request: the places of the token (narrowed by the request), the settings of the group and the accounting days of each place.
 *
 * @param databases Read-only database accessors.
 * @param context The token context.
 * @param request The days (or relative period) and the places asked for.
 * @param options Time limit and cancellation.
 * @param nowMs Current time in milliseconds.
 * @returns The scope.
 * @throws {HttpError} `404 GROUP_NOT_FOUND` and `404 PLACE_NOT_FOUND`.
 */
export async function resolveScope(databases: StatsDatabases, context: StatsRequestContext, request: RequestedDays & { readonly places?: readonly string[] | undefined }, options: ReadOptions, nowMs: number): Promise<Scope> {
  const groupDb = databases.group(context.groupId, context.cluster);
  const settings = await loadGroupSettings(databases.common(), context.groupId, options);
  const places = await loadPlaces(groupDb, context.places, request.places, context.lang, options, true);
  const calendars = buildCalendars(places, settings, request, nowMs);
  return { groupDb, settings, calendars, days: calendars[0]?.days ?? resolveDays(request, resolveDayStart(undefined, settings.openingTime).minutes, DEFAULT_TIME_ZONE, nowMs) };
}

/**
 * The places of the perimeter with the days of the profiling window that ends with their period.
 *
 * @param calendars The places with the accounting days of the period.
 * @param months Months of the window.
 * @returns The places that have something to read, with the days of the window and their instants.
 */
export function windowCalendars(calendars: readonly PlaceCalendar[], months: number): ActiveCalendar[] {
  return calendars.map((calendar) => {
    const days = { from: windowStart(calendar.days.to, months), to: calendar.days.to };
    // a range of whole days is never empty, so it always has an interval
    return { ...calendar, days, interval: accountingInterval(days, calendar.dayStartMinutes, calendar.timezone) as Interval };
  });
}

/**
 * Reads the sales of the customers of the perimeter in SLICES of accounting days, aligned to the day grid of each place, and adds each visit (customer, place, accounting day) to the state of its
 * customer. The period is the one of the request; the profiling window is the `crm.profilingMonths` months that end with it. A `window` read looks only at the window; a `history` read looks at
 * everything from {@link HISTORY_FLOOR}. The states are of fixed size, charged to the process budget as they are made; a request that would need more than `maxCustomers` of them is refused
 * while it accumulates. The contact of a customer is not looked at here (see `loadEligibleContacts`).
 *
 * @param input Databases, context, days, mode, filters, limits and cancellation.
 * @returns The meta, the states and, when asked, the visits of the window.
 * @throws {HttpError} `404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND`, `503 STATS_TOO_HEAVY` and `503 BUSY`.
 */
export async function scanCustomers(input: ScanInput): Promise<Scan> {
  const { context, signal, mode } = input;
  const months = context.crm.profilingMonths;
  const options = { maxTimeMs: input.maxTimeMs, signal };
  const { groupDb, settings, calendars, days } = await resolveScope(input.databases, context, input.request, options, input.now());
  const first = calendars[0];
  const bounds = new Map(calendars.map((calendar) => [calendar.id, boundsOf(calendar.days, months, mode)] as const));
  const windowBase = windowStart(days.to, months);
  const maskBase = monthIndex(days.to) - MASK_MONTHS;
  const baseMeta = {
    timezone: first?.timezone ?? DEFAULT_TIME_ZONE,
    places: calendars.map(({ id, name, timezone }) => ({ id, name, timezone })),
    period: { from: days.from, to: days.to },
    window: { from: windowBase, to: days.to, months },
    horizon: mode,
    ...(mode === 'history' ? { historyFrom: HISTORY_FLOOR } : {}),
  } as const;
  const states = new Map<string, CustomerState>();
  const rows: VisitRow[] | null = input.collectRows ? [] : null;
  // a range of whole days is never empty, so it always has an interval
  const active = calendars.map((calendar): ActiveCalendar => {
    const from = mode === 'history' ? HISTORY_FLOOR : (bounds.get(calendar.id) as PlaceBounds).windowFrom;
    return { ...calendar, days: { from, to: calendar.days.to }, interval: accountingInterval({ from, to: calendar.days.to }, calendar.dayStartMinutes, calendar.timezone) as Interval };
  });
  const result = (dataSince: string | null, release: () => void = () => undefined): Scan => ({ meta: { ...baseMeta, dataSince }, states, rows, bounds, maskBase, calendars, release });
  if (active.length === 0) {
    input.onProgress?.({ done: 0, total: 0 });
    return result(null);
  }

  const reference = input.margin ? await loadBundleCosts(groupDb, options).then((costs) => ({ ...NO_LINE_REFERENCE, bundleCosts: costs })) : NO_LINE_REFERENCE;
  const dimensionContext: DimensionContext = { lang: context.lang, timeSlots: settings.timeSlots, categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  const maxCustomers = input.maxCustomers ?? MAX_CUSTOMERS;
  const maxSliceRows = input.maxSliceRows ?? MAX_SLICE_ROWS;
  const budget = createBudget(Math.min(maxCustomers, MAX_GROUPS), input.pool, signal);
  const comment = `stats-service ${input.requestId}`;
  const found: { earliest: string | null } = { earliest: null };
  try {
    admit(budget);
    await readInSlices({
      active,
      signal,
      sliceDays: input.sliceDays,
      clock: input.clock,
      onProgress: input.onProgress,
      read: async (slice) => {
        const batch: Document[] = [];
        const rowsOfSlice = groupDb
          .collection('sales')
          .aggregate(scanPipeline(slice, { ...(input.customers === undefined ? {} : { customers: input.customers }), margin: input.margin, habits: input.collectRows, reference, context: dimensionContext }), { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal, comment });
        for await (const row of rowsOfSlice) {
          batch.push(row);
          if (batch.length > maxSliceRows) {
            await rowsOfSlice.close();
            throw new SliceTooBigError();
          }
        }
        return () =>
          absorbBatch(batch, async (row) => {
            const key = row['_id'] as { c: string; p: string; d: string };
            let state = states.get(key.c);
            if (state === undefined) {
              const wait = chargeKey(budget, STATE_ACCUMULATORS);
              if (wait !== undefined) {
                await wait;
              }
              state = emptyState(key.c);
              states.set(key.c, state);
            }
            const placeBounds = bounds.get(key.p) as PlaceBounds;
            absorb(state, row, placeBounds, maskBase, input.margin);
            found.earliest = found.earliest === null || key.d < found.earliest ? key.d : found.earliest;
            if (rows !== null && key.d >= placeBounds.windowFrom) {
              rows.push(visitOf(row));
            }
          });
      },
    });
  } catch (error) {
    releaseBudget(budget);
    throw error;
  }
  return result(found.earliest, () => releaseBudget(budget));
}
