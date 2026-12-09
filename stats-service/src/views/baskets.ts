import type { Document } from 'mongodb';
import { HttpError } from '../http/errors.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { isTooHeavy } from '../semantic/execute.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { MAX_GROUPS, TOO_MANY_GROUPS, YIELD_EVERY, admit, chargeKey, createBudget, releaseBudget, yieldToLoop } from '../semantic/merge.ts';
import type { GroupBudget } from '../semantic/merge.ts';
import { NO_LINE_REFERENCE, normalizationStages, sourceStages } from '../semantic/normalize.ts';
import type { PlaceCalendar } from '../semantic/scope.ts';
import { INITIAL_SLICE_DAYS, nextSliceDays, periodDays, sliceCalendars } from '../semantic/slices.ts';
import type { ActiveCalendar, DayRange } from '../semantic/slices.ts';
import type { ComputeInput, ViewQuery } from './registry-types.ts';

/**
 * The engine of the views that look at the lines INSIDE each sale (the products that stopped selling, the categories and the products that are sold together): what the
 * query language cannot say, because a query makes one row per group of a dimension. It reads the same normalized sales as every query (the perimeter, the accounting days of each
 * place, the split bills, the lines with their returns), in slices of days with the same size rules, and reduces every normal sale to the DISTINCT set of its items; the
 * database counts the single items and the pairs (`$group` with `allowDiskUse` and the time limit of the service), so only counters ever reach the process, charged to the
 * same memory budget as the groups of a query.
 */

/** The query a basket view names in its body: it is never read, it only resolves the perimeter (the places, the days) like the first query of any other view. */
export const PERIMETER_QUERY: ViewQuery = { id: 'perimeter', measures: ['salesCount'], dimensions: [] };

/** How many sales an item pair must have together to be told: below it the pair is noise. */
export const MIN_TOGETHER = 5;

/** The kind of item a sale is reduced to. */
export type BasketItem = 'product' | 'rootCategory';

/** How the code of a special line starts (cover charge `000-seats`, service `000-service`, tip, full meal...): what the point of sale adds to a sale, not a product the customer chose. */
export const SPECIAL_CODE_PREFIX = '000-';

/**
 * The line `$$l` counts as an item: a real line (not the one of the amount no line could take), not a discount or ticket-difference line, not free text, with a quantity left
 * after the returns, and not a special line (a code that starts with {@link SPECIAL_CODE_PREFIX}: the cover charge is in almost every sale of a restaurant and would pair with
 * everything; decision of the user of 2026-12-09).
 */
const COUNTS: Document = {
  $and: [
    { $gte: ['$$l.i', 0] },
    { $eq: ['$$l.excl', false] },
    { $eq: ['$$l.free', false] },
    { $gt: ['$$l.qty', 0] },
    { $ne: [{ $substrCP: [{ $ifNull: ['$$l.code', ''] }, 0, SPECIAL_CODE_PREFIX.length] }, SPECIAL_CODE_PREFIX] },
  ],
};

/** How the dimension `product` names a product: its id, or `code:` and its code for a line with no id. */
const PRODUCT_KEY: Document = { $ifNull: ['$$l.pid', { $concat: ['code:', { $ifNull: ['$$l.code', ''] }] }] };

/** How the dimension `rootCategory` names the first-level category of a line; the empty text stands for a line with no category. */
const ROOT_CATEGORY_KEY: Document = { $ifNull: [{ $arrayElemAt: ['$$l.cats', 0] }, ''] };

/**
 * The stages that read the sales of a perimeter like a query does and keep the normal ones (neither canceled nor the parent of a split bill; its parts count, each with
 * the lines of the bill).
 *
 * @param slice The places of the slice with their intervals.
 * @param um Whether the non-fiscal sales are read as well.
 * @returns The stages.
 */
export function saleStages(slice: readonly ActiveCalendar[], um: boolean): Document[] {
  const places = slice.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
  return [...sourceStages((perimeterMatch(slice, um) as { $match: Document }).$match), ...normalizationStages(places, NO_LINE_REFERENCE), { $match: { _normal: true } }];
}

/**
 * The stages that reduce every sale to its items: `_keys`, one entry per line (the item, `null` for a line that does not count) and `_items`, the DISTINCT items of the sale
 * (an item repeated in a sale counts once). A sale with no item is dropped.
 *
 * @param item What the sale is reduced to.
 * @returns The stages.
 */
export function itemStages(item: BasketItem): Document[] {
  return [
    { $addFields: { _keys: { $map: { input: '$_lines', as: 'l', in: { $cond: [COUNTS, item === 'product' ? PRODUCT_KEY : ROOT_CATEGORY_KEY, null] } } } } },
    { $addFields: { _items: { $setDifference: [{ $setUnion: ['$_keys'] }, [null]] } } },
    { $match: { '_items.0': { $exists: true } } },
  ];
}

/**
 * The stages that turn the `_items` of every sale into its pairs and count them: for each item `a` the items `b` of the sale with `b > a` (string comparison), so every unordered
 * pair of the sale is made once and the array is never sorted. Only operators that exist since MongoDB 5.0 or before are used (`$filter`, `$gt`, `$unwind`, `$group`; NOT `$sortArray`,
 * which came with 5.2). The counting is `$group` (it may use the disk), so nothing is ever held in a document but the pairs of ONE sale. Output: `{ _id: { a, b }, n }` with `a` before `b`.
 */
export const PAIR_STAGES: readonly Document[] = [
  { $addFields: { _all: '$_items' } },
  { $unwind: '$_items' },
  { $addFields: { _rest: { $filter: { input: '$_all', as: 'b', cond: { $gt: ['$$b', '$_items'] } } } } },
  { $unwind: '$_rest' },
  { $group: { _id: { a: '$_items', b: '$_rest' }, n: { $sum: 1 } } },
];

/**
 * Gives the rows of a slice to a function, one after the other, giving the event loop a turn every `every` rows (the heartbeat of a stream keeps flowing).
 *
 * @param rows The rows of one slice.
 * @param each What to do with a row; it may wait (for memory).
 * @param every Rows between two turns of the event loop.
 */
export async function forEachRow(rows: readonly Document[], each: (row: Document) => Promise<void> | void, every: number = YIELD_EVERY): Promise<void> {
  let seen = 0;
  for (const row of rows) {
    await each(row);
    seen += 1;
    if (seen % every === 0) {
      await yieldToLoop();
    }
  }
}

/**
 * Runs a read against the memory budget of the request: admitted like a query (`503 BUSY` when the process has no memory left and an older request runs), given back
 * however the read ends.
 *
 * @param input The perimeter and the limits.
 * @param work The read, given its budget.
 * @returns What the read gives.
 * @throws {HttpError} `503 BUSY` and what the read throws.
 */
export async function withBudget<T>(input: ComputeInput, work: (budget: GroupBudget) => Promise<T>): Promise<T> {
  const budget = createBudget(input.maxGroups ?? MAX_GROUPS, input.pool, input.signal);
  try {
    admit(budget);
    return await work(budget);
  } finally {
    releaseBudget(budget);
  }
}

/**
 * Accounts for one more key held in memory, waiting for a release when the process has no memory left for a request that has already started.
 *
 * @param budget The budget of the request.
 * @param accumulators What the key holds beside itself.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the request alone passes its keys or the whole memory of the process.
 */
export async function charge(budget: GroupBudget, accumulators: number): Promise<void> {
  const wait = chargeKey(budget, accumulators);
  if (wait !== undefined) {
    await wait;
  }
}

/**
 * Splits the progress of two reads one after the other into one count, like the comparison does: while the first runs the total is twice its slices (the second is assumed as
 * long), once it is done the second counts from where the first ended.
 *
 * @param onProgress Where the single count goes, `undefined` when nobody listens.
 * @returns The listener of each read.
 */
export function splitProgress(onProgress: ProgressListener | undefined): { readonly first: ProgressListener | undefined; readonly second: ProgressListener | undefined } {
  if (onProgress === undefined) {
    return { first: undefined, second: undefined };
  }
  let ended = 0;
  return {
    first: (progress) => {
      ended = progress.done;
      onProgress({ done: progress.done, total: 2 * progress.total });
    },
    second: (progress) => onProgress({ done: ended + progress.done, total: ended + progress.total }),
  };
}

/**
 * Reads the sales of the perimeter in SLICES of accounting days, each cut on the day grid of each place, like a query does: the first slice is small and the next ones follow the time
 * each took (a fixed size when the input has one); a slice that passes its time limit or whose answer is too big is read again in halves, down to one day. The rows of a slice are given to
 * `absorb` only once the whole slice was read, so a slice read again adds nothing twice.
 *
 * @param input The perimeter and the limits.
 * @param calendars The places with the days and instants to read (the ones with nothing to read are left out).
 * @param pipeline The aggregation of one slice (its first stages must be {@link saleStages}).
 * @param absorb Adds the rows of a slice to what the view holds.
 * @param onProgress Told before the first slice and after every slice.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when one day cannot be read within the time limit, or when a slice answers with more rows than the request may hold (`maxGroups`): the
 * pipeline ends with a `$limit` of one row more, so the process never materializes more than that.
 */
export async function readSlices(input: ComputeInput, calendars: readonly PlaceCalendar[], pipeline: (slice: ActiveCalendar[]) => Document[], absorb: (rows: readonly Document[]) => Promise<void>, onProgress?: ProgressListener): Promise<void> {
  const active = calendars.filter((calendar): calendar is ActiveCalendar => calendar.interval !== null);
  if (active.length === 0) {
    onProgress?.({ done: 0, total: 0 });
    return;
  }
  const clock = input.clock ?? (() => performance.now());
  const fixed = input.sliceDays !== undefined;
  let size = input.sliceDays ?? INITIAL_SLICE_DAYS;
  const days = Math.max(...active.map(periodDays));
  const maxRows = input.maxGroups ?? MAX_GROUPS;
  const comment = `stats-service ${input.requestId ?? 'no-request-id'}`;
  let cursor = 0;
  let done = 0;
  const report = (): void => onProgress?.({ done, total: done + Math.ceil((days - cursor) / size) });
  report();
  while (cursor < days) {
    input.signal.throwIfAborted();
    const range: DayRange = { from: cursor, to: Math.min(cursor + size, days) };
    const length = range.to - range.from;
    const startedAt = clock();
    let rows: Document[];
    try {
      // a `$group` of a slice has no bound of its own: the server hands over at most one row more than the request may hold, and a slice with more is refused (never cut)
      rows = await input.groupDb.collection('sales').aggregate([...pipeline(sliceCalendars(active, range)), { $limit: maxRows + 1 }], { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal: input.signal, comment }).toArray();
    } catch (error) {
      if (!isTooHeavy(error)) {
        throw error;
      }
      if (length === 1) {
        throw new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places');
      }
      // the same days again, in halves; the slices that follow keep the smaller size
      size = Math.ceil(length / 2);
      report();
      continue;
    }
    if (rows.length > maxRows) {
      throw new HttpError(503, 'STATS_TOO_HEAVY', TOO_MANY_GROUPS);
    }
    await absorb(rows);
    cursor = range.to;
    done += 1;
    if (!fixed) {
      size = nextSliceDays(length, clock() - startedAt);
    }
    report();
  }
}

/** A ratio rounded to four decimals. */
export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Compares two texts by code unit, the same whatever the language of the machine (for the ties of a ranking: the stable sorts of the views apply the order of the keys first).
 *
 * @param a A text.
 * @param b Another text.
 * @returns A negative number when `a` comes first, a positive one when `b` does, `0` when they are equal.
 */
export function byText(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

/**
 * The smaller of two names, a missing one never winning: the name a product is shown with is the same whatever the order of the slices it was read in.
 *
 * @param held The name held so far, `null` when there is none.
 * @param found The name of a row (anything that is not a text is no name).
 * @returns The name to keep.
 */
export function smaller(held: string | null, found: unknown): string | null {
  const text = typeof found === 'string' ? found : null;
  return held === null || (text !== null && text < held) ? text : held;
}
