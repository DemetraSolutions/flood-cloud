import type { QueryResult } from '../semantic/execute.ts';
import { MONTH_PATTERN } from './constants.ts';
import { round2 } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { TodayRead, TodayReadResult, TodayResults, TodayView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The sold of the last twelve months (the month in progress and the eleven before it) beside the same months of the year before. The server fixes the days: the
 * twelve months, each store on its own accounting day, and the same dates a year earlier, with the last day cut at the same hour (so the month in progress is
 * compared up to the same day and hour, and is `partial`). The months are written as the dimension `month` writes them (`YYYY-MM`). Nothing is corrected for the
 * holidays that move or for the number of weekends of a month.
 */

/** The measure the view reads. */
export const SEASONALITY_MEASURE = 'revenue';

/** Months the view shows. */
export const SEASONALITY_MONTHS = 12;

/** A month of the result. */
export interface SeasonalityMonth {
  /** The month, `YYYY-MM`. */
  readonly month: string;
  /** What the month sold (0 when it has no sales). */
  readonly value: number;
  /** What the same month of the year before sold, `null` when the reference has no sales at all. */
  readonly previous: number | null;
  /** `(value - previous) / previous`, `null` when there is no previous or it is 0. */
  readonly change: number | null;
  /** The month in progress: the year before is read up to the same day and hour. */
  readonly partial: boolean;
}

/** The sums of the twelve months and of the same months of the year before. */
export interface SeasonalityTotals {
  readonly value: number;
  readonly previous: number | null;
  readonly change: number | null;
}

/** The result of the view `yearSeasonality`. */
export interface SeasonalityResult {
  readonly measure: typeof SEASONALITY_MEASURE;
  /** The twelve months, the oldest first. */
  readonly months: readonly SeasonalityMonth[];
  readonly totals: SeasonalityTotals;
  /** The instant (ISO) the year before is read up to, `null` when there is none. */
  readonly cut: string | null;
}

/**
 * The month `YYYY-MM` a number of months before another.
 *
 * @param month A month, `YYYY-MM`.
 * @param back How many months to go back.
 * @returns The earlier month.
 */
export function monthBefore(month: string, back: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) - back;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * The sold of each month of an answer by `month`: the rows without a real month (the "others" row) are left out.
 *
 * @param result Answer of a query by `month` with the measure `revenue`.
 * @returns The sold by month.
 */
export function soldByMonth(result: QueryResult): Map<string, number> {
  const months = new Map<string, number>();
  for (const row of result.rows as readonly ViewRow[]) {
    const month = row['month'];
    const value = row[SEASONALITY_MEASURE];
    if (typeof month === 'string' && MONTH_PATTERN.test(month)) {
      months.set(month, (months.get(month) ?? 0) + (typeof value === 'number' ? value : 0));
    }
  }
  return months;
}

/** The change of a value over a previous one, `null` when there is no previous or it is 0. */
function changeOf(value: number, previous: number | null): number | null {
  return previous === null || previous === 0 ? null : (value - previous) / previous;
}

/**
 * Derives the twelve months from the answers of the period and of the same days a year before. The window ends on the month the period ends in (the last day of the
 * period is the last day of the month in progress). A month has `previous` unless the reference has no row at all (then no year before is known: `null`, not 0).
 *
 * @param period Answer by `month` of the twelve months.
 * @param reference Answer by `month` of the same days a year before.
 * @param last The last month of the window, `YYYY-MM`.
 * @param cut The instant the year before is read up to.
 * @returns The result, `null` when neither answer has a row.
 */
export function seasonalityOf(period: QueryResult, reference: QueryResult, last: string, cut: string | null): SeasonalityResult | null {
  const sold = soldByMonth(period);
  const before = soldByMonth(reference);
  if (sold.size === 0 && before.size === 0) {
    return null;
  }
  const months = Array.from({ length: SEASONALITY_MONTHS }, (_, index): SeasonalityMonth => {
    const month = monthBefore(last, SEASONALITY_MONTHS - 1 - index);
    const value = round2(sold.get(month) ?? 0);
    const previous = before.size === 0 ? null : round2(before.get(monthBefore(month, 12)) ?? 0);
    return { month, value, previous, change: changeOf(value, previous), partial: month === last };
  });
  const value = round2(months.reduce((sum, one) => sum + one.value, 0));
  const previous = before.size === 0 ? null : round2(months.reduce((sum, one) => sum + (one.previous as number), 0));
  return { measure: SEASONALITY_MEASURE, months, totals: { value, previous, change: changeOf(value, previous) }, cut };
}

/** The query by month the two reads share. */
const byMonth = { id: 'byMonth', measures: [SEASONALITY_MEASURE], dimensions: ['month'] };

/** The only other read: the same days a year before, the last day cut at the hour of the day in progress. */
const READS: readonly TodayRead[] = Object.freeze([{ id: 'previousYear', reference: 'previousYear', weeksBack: 1, whole: false, queries: [byMonth] }]);

/** The month the period of a read ends in (`YYYY-MM`). */
function lastMonthOf(read: TodayReadResult): string {
  return read.meta.period.to.slice(0, 7);
}

/** The view `yearSeasonality`: the sold of the last twelve months beside the same months of the year before. */
export const YEAR_SEASONALITY_VIEW: TodayView = {
  id: 'yearSeasonality',
  sides: 'today',
  period: 'last12Months',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [byMonth],
  reads: () => READS,
  derive: (results: TodayResults) => seasonalityOf(results.today.results['byMonth'] as QueryResult, (results.cut[0] as TodayReadResult).results['byMonth'] as QueryResult, lastMonthOf(results.today), (results.cut[0] as TodayReadResult).meta.cut ?? null),
  // one entry for each month
  maxLines: SEASONALITY_MONTHS,
  guides: ['sales.seasonality'],
  ...VIEW_TEXTS.yearSeasonality,
};
