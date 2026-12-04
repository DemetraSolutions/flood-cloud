import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import type { ViewRow } from './fields.ts';
import { hourOf } from './heat.ts';
import { enumParams } from './params.ts';
import type { TodayRead, TodayReadResult, TodayResults, TodayView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The pace of the day in progress against the same weekday of the last four weeks, with a projection of the end of the day. Today is read up to now; each of the
 * four reference days is read twice, cut at the same hour of today (what it had sold by then) and whole (what it sold in the end), place by place, each on its own
 * accounting day. A place with no sales on a reference day was closed that day: the day does not count for it. The projection is additive: what has been sold so far
 * plus what the reference days sold on average after this hour. Nothing is forecast: holidays, events and the weather are unknown to it.
 */

/** The additive measures the view reads (the ratios are computed from their sums). */
export const ADDITIVE_MEASURES = ['revenue', 'salesCount', 'revenueWithCovers', 'covers'] as const;

/** An additive measure. */
export type AdditiveMeasure = (typeof ADDITIVE_MEASURES)[number];

/** The six figures of the view, in the order the result lists them. */
export const TODAY_PACE_MEASURES = ['revenue', 'salesCount', 'averageTicket', 'revenueWithCovers', 'covers', 'averagePerCover'] as const;

/** Weeks the reference goes back. */
export const REFERENCE_WEEKS = 4;

/** Hours in a day. */
const HOURS = 24;

/** The sums of the additive measures of a place or an hour. */
export type Sums = Readonly<Record<AdditiveMeasure, number>>;

/** The six figures of a total: the amounts in currency, the ratios `null` when their denominator is 0. */
export interface Totals {
  readonly revenue: number;
  readonly salesCount: number;
  readonly averageTicket: number | null;
  readonly revenueWithCovers: number;
  readonly covers: number;
  readonly averagePerCover: number | null;
}

/** One hour of the day: what was sold in it today and, on average, on the reference days. */
export interface TodayPaceHour {
  readonly hour: number;
  readonly today: Totals;
  /** The average of the reference days on which the perimeter sold, `null` when there is none. */
  readonly reference: Totals | null;
}

/** The result of the view `todayPace`. */
export interface TodayPaceResult {
  readonly measures: typeof TODAY_PACE_MEASURES;
  /** What the perimeter has sold today so far. */
  readonly today: Totals;
  /** The average of the reference days up to the same hour, for the places that have a reference: `null` when none has. */
  readonly reference: Totals | null;
  /** What today will have sold at the end of the day: sold so far plus what the reference days sold on average after this hour. */
  readonly projection: Totals;
  /** The four accounting days of the references, the most recent first. */
  readonly referenceDays: readonly string[];
  /** How many of the four reference days have sales in the perimeter. */
  readonly daysCounted: number;
  /** The instant (ISO) the reference days are read up to, `null` when there is none. */
  readonly cut: string | null;
  /** The hours of today or of a reference day, in order. */
  readonly hours: readonly TodayPaceHour[];
}

const NONE: Sums = { revenue: 0, salesCount: 0, revenueWithCovers: 0, covers: 0 };

/** A number of a row, 0 when the row has none. */
function numberOf(row: ViewRow, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : 0;
}

/** The sums of the additive measures of a row. */
function sumsOf(row: ViewRow): Sums {
  return { revenue: numberOf(row, 'revenue'), salesCount: numberOf(row, 'salesCount'), revenueWithCovers: numberOf(row, 'revenueWithCovers'), covers: numberOf(row, 'covers') };
}

/** The sum of two sums. */
function plus(a: Sums, b: Sums): Sums {
  return { revenue: a.revenue + b.revenue, salesCount: a.salesCount + b.salesCount, revenueWithCovers: a.revenueWithCovers + b.revenueWithCovers, covers: a.covers + b.covers };
}

/** A sum divided by a number, measure by measure. */
function scaled(a: Sums, divisor: number): Sums {
  return { revenue: a.revenue / divisor, salesCount: a.salesCount / divisor, revenueWithCovers: a.revenueWithCovers / divisor, covers: a.covers / divisor };
}

/** The sum of a list of sums. */
function sumOf(list: Iterable<Sums>): Sums {
  let total = NONE;
  for (const one of list) {
    total = plus(total, one);
  }
  return total;
}

/** The average of a list of sums (the list is not empty). */
function averageOf(list: readonly Sums[]): Sums {
  return scaled(sumOf(list), list.length);
}

/** A number rounded to two decimals (cents for the amounts). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The sums of each place of an answer by `place`: the rows of the "others" group and the ones without a place are left out.
 *
 * @param result Answer of a query by `place` with the four additive measures.
 * @returns The sums by place id.
 */
export function sumsByPlace(result: QueryResult): Map<string, Sums> {
  const places = new Map<string, Sums>();
  for (const row of result.rows as readonly ViewRow[]) {
    const place = row['place'];
    if (typeof place === 'string' && place !== OTHERS) {
      places.set(place, plus(places.get(place) ?? NONE, sumsOf(row)));
    }
  }
  return places;
}

/**
 * The sums of each hour of an answer by `hour`: the rows without a valid hour are left out.
 *
 * @param result Answer of a query by `hour` with the four additive measures.
 * @returns The sums by hour (0 to 23).
 */
export function sumsByHour(result: QueryResult): Map<number, Sums> {
  const hours = new Map<number, Sums>();
  for (const row of result.rows as readonly ViewRow[]) {
    const hour = hourOf(row);
    if (hour !== null) {
      hours.set(hour, plus(hours.get(hour) ?? NONE, sumsOf(row)));
    }
  }
  return hours;
}

/**
 * The six figures of some sums: the amounts and the counts rounded to two decimals, the ratios recomputed from the sums (`null` when the denominator is 0).
 *
 * @param sums The sums of the additive measures.
 * @returns The totals.
 */
export function totalsOf(sums: Sums): Totals {
  return {
    revenue: round2(sums.revenue),
    salesCount: round2(sums.salesCount),
    averageTicket: sums.salesCount === 0 ? null : round2(sums.revenue / sums.salesCount),
    revenueWithCovers: round2(sums.revenueWithCovers),
    covers: round2(sums.covers),
    averagePerCover: sums.covers === 0 ? null : round2(sums.revenueWithCovers / sums.covers),
  };
}

/** The sums of a place on a read, `undefined` when the read has no row for it. */
type PlaceSums = ReadonlyMap<string, Sums>;

/** The reference of a place: its average up to the hour and over the whole day, over the days it sold on. */
interface PlaceReference {
  readonly cut: Sums;
  readonly whole: Sums;
}

/**
 * The reference of every place: the days on which it sold (a day without sales in the whole read is a day it was closed, and does not count) averaged measure by measure,
 * cut at the hour of today and whole. A place with no such day has no reference.
 *
 * @param cut The sums by place of the reference days read up to the hour of today, the most recent first.
 * @param whole The sums by place of the same days read whole, in the same order.
 * @returns The reference of each place that has one.
 */
export function placeReferences(cut: readonly PlaceSums[], whole: readonly PlaceSums[]): Map<string, PlaceReference> {
  const places = new Set(whole.flatMap((sums) => [...sums.keys()]));
  const references = new Map<string, PlaceReference>();
  for (const place of places) {
    const open = whole.map((sums, index) => ({ whole: sums.get(place), cut: cut[index]?.get(place) ?? NONE })).filter((day): day is { whole: Sums; cut: Sums } => day.whole !== undefined && day.whole.salesCount > 0);
    if (open.length > 0) {
      references.set(place, { cut: averageOf(open.map((day) => day.cut)), whole: averageOf(open.map((day) => day.whole)) });
    }
  }
  return references;
}

/** Adds to what was sold so far what the reference sold after the hour (never less than nothing), measure by measure. */
function projected(today: Sums, reference: PlaceReference | undefined): Sums {
  if (reference === undefined) {
    return today;
  }
  const after = (measure: AdditiveMeasure): number => Math.max(0, reference.whole[measure] - reference.cut[measure]);
  return { revenue: today.revenue + after('revenue'), salesCount: today.salesCount + after('salesCount'), revenueWithCovers: today.revenueWithCovers + after('revenueWithCovers'), covers: today.covers + after('covers') };
}

/**
 * The hours of today and of the reference: every hour present today or on a reference day, with what today sold and the average of the reference days on which the
 * perimeter sold (an hour without a row on such a day is 0).
 *
 * @param today The sums by hour of today.
 * @param whole The sums by hour of the reference days read whole, the most recent first.
 * @param open Whether the perimeter sold anything on each of those days, in the same order.
 * @returns The hours, in order.
 */
export function hoursOf(today: ReadonlyMap<number, Sums>, whole: ReadonlyArray<ReadonlyMap<number, Sums>>, open: readonly boolean[]): TodayPaceHour[] {
  const days = whole.filter((_, index) => open[index] === true);
  const hours = [...new Set([...today.keys(), ...whole.flatMap((sums) => [...sums.keys()])])].sort((a, b) => a - b);
  return hours.map((hour) => ({
    hour,
    today: totalsOf(today.get(hour) ?? NONE),
    reference: days.length === 0 ? null : totalsOf(averageOf(days.map((sums) => sums.get(hour) ?? NONE))),
  }));
}

/** Whether a read has any row at all. */
function hasRows(read: TodayReadResult): boolean {
  return Object.values(read.results).some((result) => result.rows.length > 0);
}

/**
 * Derives the pace of the day in progress from today and the eight reads of the reference days (see the module).
 *
 * @param results Today, the four reference days cut at the hour of today and the same days whole.
 * @returns The pace, `null` when no read has any row.
 */
export function todayPaceOf(results: TodayResults): TodayPaceResult | null {
  const { today, cut, whole } = results;
  if (![today, ...cut, ...whole].some(hasRows)) {
    return null;
  }
  const todayByPlace = sumsByPlace(today.results['perPlace'] as QueryResult);
  const references = placeReferences(
    cut.map((read) => sumsByPlace(read.results['perPlace'] as QueryResult)),
    whole.map((read) => sumsByPlace(read.results['perPlace'] as QueryResult)),
  );
  const places = new Set([...todayByPlace.keys(), ...references.keys()]);
  const projection = sumOf([...places].map((place) => projected(todayByPlace.get(place) ?? NONE, references.get(place))));
  const wholeByPlace = whole.map((read) => sumsByPlace(read.results['perPlace'] as QueryResult));
  const open = wholeByPlace.map((sums) => sumOf(sums.values()).salesCount > 0);
  return {
    measures: TODAY_PACE_MEASURES,
    today: totalsOf(sumOf(todayByPlace.values())),
    reference: references.size === 0 ? null : totalsOf(sumOf([...references.values()].map((reference) => reference.cut))),
    projection: totalsOf(projection),
    referenceDays: cut.map((read) => read.meta.period.from),
    daysCounted: open.filter(Boolean).length,
    cut: cut[0]?.meta.cut ?? null,
    hours: hoursOf(
      sumsByHour(today.results['byHour'] as QueryResult),
      whole.map((read) => sumsByHour(read.results['byHour'] as QueryResult)),
      open,
    ),
  };
}

/** The queries of a read by place: the four additive measures. */
const perPlace = { id: 'perPlace', measures: [...ADDITIVE_MEASURES], dimensions: ['place'] };
/** The queries of a read by hour: the four additive measures. */
const byHour = { id: 'byHour', measures: [...ADDITIVE_MEASURES], dimensions: ['hour'] };

/** The reads of the days before today: the same weekday 1 to 4 weeks back, cut at the hour of today, then the same days whole. */
const READS: readonly TodayRead[] = Object.freeze([
  ...Array.from({ length: REFERENCE_WEEKS }, (_, index): TodayRead => ({ id: `cut${String(index + 1)}`, weeksBack: index + 1, whole: false, queries: [perPlace] })),
  ...Array.from({ length: REFERENCE_WEEKS }, (_, index): TodayRead => ({ id: `whole${String(index + 1)}`, weeksBack: index + 1, whole: true, queries: [perPlace, byHour] })),
]);

/** The view `todayPace`: the day in progress against the average of the same weekday of the last four weeks, with a projection of the end of the day. */
export const TODAY_PACE_VIEW: TodayView = {
  id: 'todayPace',
  sides: 'today',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [perPlace, byHour],
  reads: () => READS,
  derive: (results) => todayPaceOf(results),
  // one entry per hour of the day
  maxLines: HOURS,
  guides: ['dashboard.todayPace'],
  ...VIEW_TEXTS.todayPace,
};
