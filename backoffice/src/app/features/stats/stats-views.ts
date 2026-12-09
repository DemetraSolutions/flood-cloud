import { CompareResult, CompareRow } from './compare/compare-views';
import { comparedAnswer, StatsComparison, StatsCompareMeta } from './stats-compare';
import { StatsReference } from './stats-filters';
import { Grain } from './stats-period';
import { AbcMeasure, ServerViewSpec } from './stats-spec';
import { HeatMeasure } from './time-slots/time-slots-views';
import {
  CalendarDimension,
  StatsFilterBody,
  StatsMeasure,
  StatsMeta,
  StatsQuery,
  StatsResult,
  StatsRow,
} from './stats.types';

/**
 * The views the server computes (`POST …/stats/views/stream`): the analyses that used to be made
 * here (ABC, margins, growth, the waterfalls of the comparison) arrive as results, and the page
 * only draws them. The types mirror the answers of the service; the names of the classes, of the
 * steps of a waterfall and of the measures stay on the page.
 */

/** A class of the ABC analysis. */
export type AbcClass = 'A' | 'B' | 'C';

/** The classes, in order. */
export const ABC_CLASSES: readonly AbcClass[] = ['A', 'B', 'C'];

/** A line of the ranking of an ABC analysis. */
export interface AbcLine {
  /** The product: its id, label, name and code only. */
  readonly key: StatsRow;
  /** The value of the measure of the analysis. */
  readonly value: number;
  /** Its share of the total of the measure (a ratio, 1 being 100%), `null` for a negative margin. */
  readonly share: number | null;
  /** The share of the measure of this product and every one before it, `null` for a negative margin. */
  readonly cumulative: number | null;
  /** The class, `null` for a product with a negative margin (listed apart). */
  readonly class: AbcClass | null;
  /** The line sums up the products beyond the limit of the query (the "others" row). */
  readonly others: boolean;
}

/** What a class amounts to. */
export interface AbcClassFigures {
  /** Products of the class that the rows name. */
  readonly count: number;
  /** Their share of the products ranked (a ratio). */
  readonly countShare: number;
  /** Their share of the total of the measure (a ratio), the "others" row included in the class C. */
  readonly valueShare: number;
}

/** The result of the view `abc`. */
export interface AbcResult {
  readonly measure: AbcMeasure;
  /** The measure the values of the lines are of (how they are written). */
  readonly valueMeasure: StatsMeasure;
  /** The cumulative shares (percent) the classes A and B go up to. */
  readonly limits: { readonly a: number; readonly b: number };
  /** The products in order of the measure, then the "others" row, then the ones with a negative margin. */
  readonly lines: readonly AbcLine[];
  readonly classes: Readonly<Record<AbcClass, AbcClassFigures>>;
  /** The "others" row is in the ranking: the products beyond the limit are not counted one by one. */
  readonly truncated: boolean;
  /** Products with a negative margin, left out of the classes (margin only). */
  readonly negatives: number;
  /** Margin only: the products that do not take part for a missing or partial cost, with their share of the sold. */
  readonly excluded: { readonly count: number; readonly revenueShare: number | null } | null;
}

/** A product with a full average cost: what it sold, what it earned and the percentage that is. */
export interface MarginPoint {
  /** The product: its id, label, name and code only. */
  readonly key: StatsRow;
  /** What it sold (`lineRevenue`). */
  readonly revenue: number;
  /** The margin at the average cost (`marginAverage`). */
  readonly margin: number;
  /** The margin over the net of its lines (a ratio, 1 being 100%): the marginality. */
  readonly marginality: number;
}

/** The result of the view `margins`. */
export interface MarginsResult {
  /** The products with a full cost, in the order of the answer (the best sellers first). */
  readonly points: readonly MarginPoint[];
  /** Median of what they sold, `null` without points. */
  readonly medianRevenue: number | null;
  /** Median of their marginality (a ratio), `null` without points. */
  readonly medianMarginality: number | null;
  /** The positions in `points` of the same products, the largest margin first. */
  readonly byMargin: readonly number[];
  /** The positions in `points` of the ones with the lowest marginality among the best sellers, the lowest first. */
  readonly toReview: readonly number[];
  /** Products left out for a missing or partial cost. */
  readonly excludedCount: number;
  /** What they sold as a share of the total sold (a ratio), `null` when there is no total. */
  readonly excludedShare: number | null;
  /** The answer was cut: the products beyond the limit are not counted one by one (their sold is in the share). */
  readonly truncated: boolean;
}

/** The result of the view `growth`. */
export interface GrowthResult {
  /** The ones that sold more, the largest rise (in currency) first. */
  readonly growth: readonly CompareRow[];
  /** The ones that sold less, the largest fall first: also the ones that sold in the reference period and not now. */
  readonly decline: readonly CompareRow[];
  /** Whether each side had more products than the query reads: the ranking only covers the first ones of that side. */
  readonly truncated: { readonly a: boolean; readonly b: boolean };
}

/** The kind of a step of a waterfall. */
export type WaterfallStepKind = 'start' | 'volume' | 'ticket' | 'row' | 'others' | 'end';

/** A step of a waterfall: euros (the start and end totals, or a signed change). */
export interface WaterfallStep {
  readonly kind: WaterfallStepKind;
  readonly value: number;
  /** The row of a `row` step: the fields of its dimension (id and label) only. */
  readonly key?: StatsRow;
}

/** A waterfall: the steps add up from the start to the end exactly to the cent. */
export interface Waterfall {
  readonly steps: readonly WaterfallStep[];
}

/** The result of the view `compareWaterfalls`: each waterfall is `null` when there is nothing to show. */
export interface WaterfallsResult {
  readonly ticket: Waterfall | null;
  readonly categories: Waterfall | null;
  readonly places: Waterfall | null;
}

/** The signals of the attention, in the order of its columns. */
export type AttentionSignalId =
  'refunds' | 'canceled' | 'productsSent' | 'tablesSent' | 'tablesPrebilling' | 'discount';

/** One signal of a row of the attention. */
export interface AttentionSignal {
  readonly id: AttentionSignalId;
  /** The numerator, 0 when the operator has none. */
  readonly amount: number;
  /** The ratio of the operator (a ratio, 1 being 100%), `null` when it has no base (no sold). */
  readonly ratio: number | null;
  /** The same ratio of the whole store, `null` when the store has no base. */
  readonly placeRatio: number | null;
  /** The ratio is more than `factor` times the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** The average ticket of a row of the attention against the one of the store. */
export interface AttentionTicket {
  /** The average ticket of the operator, `null` when it has no sales. */
  readonly value: number | null;
  /** The average ticket of the store, `null` when it has none. */
  readonly place: number | null;
  /** The ticket is under half or over twice the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** An operator in a store. */
export interface AttentionRow {
  /** The operator: its id and label, or only the hidden-operators id for the operators hidden from the statistics of the store (one row). */
  readonly operator: StatsRow;
  /** The store: its id and label only. */
  readonly place: StatsRow;
  /** Sales of the operator in the store (0 when only the log has it). */
  readonly salesCount: number;
  /** What the operator sold in the store. */
  readonly revenue: number;
  /** The operator has no sale in the period in this store: only the log names it. */
  readonly noSales: boolean;
  /** Fewer than `minSales` sales: the row is never flagged. */
  readonly lowSales: boolean;
  readonly signals: readonly AttentionSignal[];
  readonly ticket: AttentionTicket;
  /** How many signals (the ticket included) are flagged. */
  readonly flags: number;
}

/** The result of the view `operatorAttention`. */
export interface AttentionResult {
  /** Sales an operator needs in a store for the page to flag anything. */
  readonly minSales: number;
  /** How many times the ratio of the store a ratio must exceed to be flagged. */
  readonly factor: number;
  /** The ids of the signals, in the order of the columns. */
  readonly signals: readonly AttentionSignalId[];
  /** The rows by number of flags, then by sold, the largest first. */
  readonly rows: readonly AttentionRow[];
  /** Operators with at least `minSales` sales in some store: the ones that can be flagged. */
  readonly analysed: number;
  /** Operators with a flag in some store. */
  readonly flagged: number;
  /** Rows of the log of an operator who has no sale row in that store. */
  readonly noSales: number;
  /** Some answer was cut: the rows beyond the limit are not listed. */
  readonly truncated: boolean;
}

/** The result of the view `weekdayHourHeat`. */
export interface HeatResult {
  /** The weekdays of the rows of every matrix, Monday (1) first. */
  readonly weekdays: readonly number[];
  /** The hours of the columns of every matrix. */
  readonly hours: readonly number[];
  /** For each measure, 7 rows (the weekdays) by one column per hour: the value of the cell, `null` where there is no data. */
  readonly cells: Readonly<Record<HeatMeasure, ReadonlyArray<ReadonlyArray<number | null>>>>;
}

/** What a store sold in one hour. */
export interface HourSold {
  readonly hour: number;
  readonly revenue: number;
  readonly salesCount: number;
}

/** A store and what it sold in each hour of the span. */
export interface PlaceHours {
  /** The store: its id and label only. */
  readonly key: StatsRow;
  /** What it sold in the whole period. */
  readonly revenue: number;
  /** One entry per hour of the span (0 where it sold nothing). */
  readonly hours: readonly HourSold[];
}

/** The result of the view `placeHours`: the stores that sold the most, each hour by hour, on a common scale. */
export interface PlaceHoursResult {
  /** The stores that sold the most, the first one first. */
  readonly places: readonly PlaceHours[];
  /** The hours of every chart. */
  readonly hours: readonly number[];
  /** The largest amount sold in an hour by any of the stores: the top of every chart. */
  readonly max: number;
  /** Stores with sales that are not listed. */
  readonly more: number;
  /** The rows by store and hour were cut at the limit: some stores may lack hours. */
  readonly truncated: boolean;
}

/** One series of a mix over time: a value of the dimension with its amount and share in each period. */
export interface ShareLine {
  /** The value of the dimension and its label: only those two fields. */
  readonly key: StatsRow;
  /** What the series sold in each period (0 where it has no row), aligned with `times`. */
  readonly amounts: readonly number[];
  /** Its part of the whole of the period, 1 being all of it; `null` where the whole of the period is 0. */
  readonly shares: ReadonlyArray<number | null>;
}

/** The mix of a measure by a dimension over time. */
export interface ShareSeries {
  /** The periods (days, weeks or months), oldest first. */
  readonly times: readonly string[];
  /** The series, the largest first. */
  readonly lines: readonly ShareLine[];
  /** Rows beyond the limit were summed in an "others" row, or the smallest series were left out for the size. */
  readonly cut: boolean;
}

/** The result of the view `shareSeries`: one series for each dimension of the mix, `null` where there is no row to share. */
export interface ShareResult {
  readonly series: Readonly<Record<string, ShareSeries | null>>;
}

/** A day of the result of the view `salesByDay`. */
export interface DailyDay {
  readonly day: string;
  /** What the day sold. */
  readonly value: number;
  /** The trailing moving average ending that day, `null` for the first days of the period. */
  readonly average: number | null;
}

/** A day of the calendar: its date and what it sold (0 when there is no row for it). */
export interface CalendarDay {
  readonly day: string;
  readonly value: number;
}

/** The days of a period as weeks (columns) by weekday (rows), Monday first. */
export interface DailyCalendar {
  /** The Monday of each week, from the one with the first day of the period. */
  readonly weeks: readonly string[];
  /** Seven rows (Monday to Sunday), each with one cell per week: `null` outside the period. */
  readonly rows: ReadonlyArray<ReadonlyArray<CalendarDay | null>>;
}

/** The result of the view `salesByDay`. */
export interface DailyResult {
  readonly measure: StatsMeasure;
  /** Days in the moving average. */
  readonly window: number;
  /** The days the server read. */
  readonly period: { readonly from: string; readonly to: string };
  /** The days with a row, in the order of the rows. */
  readonly days: readonly DailyDay[];
  /** The calendar of the period. */
  readonly calendar: DailyCalendar;
  /** The average weekday of the period, Monday first; absent in the answer of a server that does not derive it. */
  readonly weekdays?: readonly WeekdayProfile[];
  /** The relative distance from the average of its weekday a day has to be called anomalous (a ratio, 0.3 is 30%). */
  readonly anomalyThreshold?: number;
  /** Fewest days of a weekday (with sales) the period needs for its days to be judged. */
  readonly anomalyMinDays?: number;
  /** The anomalous days, the farthest from their expected value first. */
  readonly anomalies?: readonly DayAnomaly[];
}

/** The average of one weekday of the period (Monday is 1): what a typical Monday, Tuesday… sold. */
export interface WeekdayProfile {
  /** ISO weekday, 1 (Monday) to 7 (Sunday). */
  readonly weekday: number;
  /** How many days of that weekday had sales in the period (the days without are closures: out of the averages). */
  readonly days: number;
  /** What those days sold on average, `null` without days. */
  readonly revenue: number | null;
  /** Their average number of sales, `null` without days. */
  readonly salesCount: number | null;
  /** Their average ticket (the sold over the sales of all of them), `null` without days. */
  readonly averageTicket: number | null;
}

/** A day that sold much more or much less than the average of its weekday. */
export interface DayAnomaly {
  readonly day: string;
  /** ISO weekday of the day. */
  readonly weekday: number;
  /** What the day sold. */
  readonly value: number;
  /** The average of the same weekday in the period. */
  readonly expected: number;
  /** `(value - expected) / expected`, with its sign (a ratio, 0.3 is +30%). */
  readonly deviation: number;
}

/** What the card of the anomalous days needs from the result of the view `salesByDay`. */
export interface DailyAnomalies {
  readonly threshold: number;
  readonly minDays: number;
  readonly anomalies: readonly DayAnomaly[];
}

/** A line of the balance of the games: a game, the others, or the winnings with no game. */
export interface BalanceLine {
  /** The id of the game, the others row or the winnings with no game. */
  readonly key: string;
  /** The game, when it sold something: id, label, name and code only. */
  readonly product: StatsRow | null;
  /** The game of the winnings, when it paid something: id and label only. */
  readonly winProduct: StatsRow | null;
  readonly soldAmount: number;
  readonly winsCount: number;
  readonly winsAmount: number;
}

/** The result of the view `gamesBalance`. */
export interface BalanceResult {
  /** The games first by what they sold, then the others, then the winnings with no game. */
  readonly lines: readonly BalanceLine[];
  /** What the games sold. */
  readonly soldTotal: number;
  readonly winsCountTotal: number;
  readonly winsAmountTotal: number;
  /** The rows of the sold were cut at the limit: some games may be missing. */
  readonly soldTruncated: boolean;
  /** The rows of the winnings were cut at the limit: some games may be missing. */
  readonly winsTruncated: boolean;
}

/** The sold of one kind of the tobaccos, games and monopoly in each period (euros). */
export interface KindTrend {
  /** The kind of the lines, `null` for the ones with none. */
  readonly kind: string | null;
  /** One value per period, 0 where the kind sold nothing. */
  readonly values: readonly number[];
}

/** The games over time: what they sold, what they paid out and the balance, summed over the periods (euros). */
export interface TrendTotals {
  readonly games: number;
  readonly wins: number;
  readonly balance: number;
}

/** The result of the view `tgmTrend`. */
export interface TrendResult {
  /** What the periods are: days, weeks or months. */
  readonly dimension: CalendarDimension;
  /** The periods with data, oldest first. */
  readonly periods: readonly string[];
  /** The sold by kind. */
  readonly kinds: readonly KindTrend[];
  /** What the games sold in each period. */
  readonly games: readonly number[];
  /** What the games paid out in each period. */
  readonly wins: readonly number[];
  /** The balance (the sold minus the winnings) in each period. */
  readonly balance: readonly number[];
  /** The sums of the periods. */
  readonly totals: TrendTotals;
  /** Some answer was cut at the limit of rows: the periods may be incomplete. */
  readonly truncated: boolean;
}

/** What the server says about the sides of a view of two sides. */
export interface StatsViewSidesMeta {
  readonly a: StatsCompareMeta;
  readonly b: StatsCompareMeta;
}

/** The six measures of a card of the sales and of the covers, in the totals of the view `todayPace`. */
export const PACE_MEASURES = [
  'revenue',
  'salesCount',
  'averageTicket',
  'revenueWithCovers',
  'covers',
  'averagePerCover',
] as const;

/** A measure of the totals of {@link PaceTotals}. */
export type PaceMeasure = (typeof PACE_MEASURES)[number];

/** The figures of the sales and of the covers of a span of time (the ratios are `null` where there is nothing to divide by). */
export interface PaceTotals {
  readonly revenue: number;
  readonly salesCount: number;
  readonly averageTicket: number | null;
  readonly revenueWithCovers: number;
  readonly covers: number;
  readonly averagePerCover: number | null;
}

/** One local hour of the day in progress against the average of the same hour of the reference days. */
export interface PaceHour {
  /** The local hour, 0 to 23. */
  readonly hour: number;
  readonly today: PaceTotals;
  /** The average of the reference days in that hour, `null` without a reference. */
  readonly reference: PaceTotals | null;
}

/**
 * The result of the view `todayPace`: the day in progress against the average of the same weekday
 * of the last four weeks, cut at the same time of day, with the projection of the end of the day.
 */
export interface TodayPace {
  readonly measures: readonly PaceMeasure[];
  /** The day so far. */
  readonly today: PaceTotals;
  /** The average of the reference days up to the same time, `null` when there is no history. */
  readonly reference: PaceTotals | null;
  /** The estimate of the whole day (additive: the day so far plus what the reference days did after that time). */
  readonly projection: PaceTotals;
  /** The accounting days of the reference (`YYYY-MM-DD`), the most recent first. */
  readonly referenceDays: readonly string[];
  /** How many of the reference days have sales (0 to 4). */
  readonly daysCounted: number;
  /** The instant the reference days are cut at (the time of the request in each of them), `null` without one. */
  readonly cut: string | null;
  /** The sold hour by hour. */
  readonly hours: readonly PaceHour[];
}

/** A store of the result of the view `placesProfile`: what it sold, its average ticket and how many articles go in a sale. */
export interface PlacePoint {
  /** The store: its id and label only. */
  readonly key: StatsRow;
  readonly salesCount: number;
  readonly revenue: number;
  readonly averageTicket: number | null;
  /** The quantity of the lines sold. */
  readonly quantity: number;
  /** `quantity / salesCount`, `null` without sales. */
  readonly itemsPerSale: number | null;
}

/** The medians of the stores (`null` without stores). */
export interface PlaceMedians {
  readonly salesCount: number | null;
  readonly averageTicket: number | null;
  readonly itemsPerSale: number | null;
}

/** The totals of all the stores read. */
export interface PlaceTotals {
  readonly salesCount: number;
  readonly revenue: number;
  readonly averageTicket: number | null;
  readonly quantity: number;
  readonly itemsPerSale: number | null;
}

/** The result of the view `placesProfile`: the stores as points (sales by average ticket), their medians and the articles per sale. */
export interface PlacesProfile {
  readonly points: readonly PlacePoint[];
  readonly medians: PlaceMedians;
  readonly totals: PlaceTotals;
  /** The stores beyond the limit of the answer are not listed. */
  readonly truncated: boolean;
}

/** A month of the result of the view `yearSeasonality`, against the same month of the year before. */
export interface SeasonMonth {
  /** The month, `YYYY-MM` (the dimension `month`). */
  readonly month: string;
  /** What the month sold (0 without sales). */
  readonly value: number;
  /** The same month the year before, `null` when the reference has no data at all. */
  readonly previous: number | null;
  /** `(value - previous) / previous`, `null` when `previous` is `null` or 0. */
  readonly change: number | null;
  /** The month in progress: the year before is read up to the same day and time. */
  readonly partial: boolean;
}

/** The sums of the months of the result of the view `yearSeasonality`. */
export interface SeasonTotals {
  readonly value: number;
  readonly previous: number | null;
  readonly change: number | null;
}

/**
 * The result of the view `yearSeasonality`: the sold of the last 12 months (11 closed and the one
 * in progress) beside the same months of the year before, whatever the period of the filters.
 */
export interface YearSeasonality {
  readonly measure: 'revenue';
  /** The 12 months, the oldest first. */
  readonly months: readonly SeasonMonth[];
  readonly totals: SeasonTotals;
  /** The instant the year before is cut at (for the month in progress), `null` without one. */
  readonly cut: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value is a number the server can have written (finite). */
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isTotals(value: unknown): value is PaceTotals {
  return (
    isRecord(value) &&
    PACE_MEASURES.every((measure) =>
      measure === 'averageTicket' || measure === 'averagePerCover'
        ? value[measure] === null || isNumber(value[measure])
        : isNumber(value[measure]),
    )
  );
}

function isPaceHour(value: unknown): value is PaceHour {
  return (
    isRecord(value) &&
    Number.isInteger(value['hour']) &&
    isTotals(value['today']) &&
    (value['reference'] === null || isTotals(value['reference']))
  );
}

/**
 * Whether the `result` of the view `todayPace` has the shape the page reads: the totals of the day,
 * of the reference (or none) and of the projection, the days of the reference, how many of them
 * have sales, the cut (or none) and the hours.
 *
 * @param result The `result` of the answer of the view.
 */
export function isTodayPace(result: unknown): result is TodayPace {
  return (
    isRecord(result) &&
    isTotals(result['today']) &&
    (result['reference'] === null || isTotals(result['reference'])) &&
    isTotals(result['projection']) &&
    Array.isArray(result['referenceDays']) &&
    result['referenceDays'].every((day) => typeof day === 'string') &&
    Number.isInteger(result['daysCounted']) &&
    (result['cut'] === null || typeof result['cut'] === 'string') &&
    Array.isArray(result['hours']) &&
    result['hours'].every(isPaceHour)
  );
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || isNumber(value);
}

function isWeekdayProfile(value: unknown): value is WeekdayProfile {
  return (
    isRecord(value) &&
    Number.isInteger(value['weekday']) &&
    Number.isInteger(value['days']) &&
    isNumberOrNull(value['revenue']) &&
    isNumberOrNull(value['salesCount']) &&
    isNumberOrNull(value['averageTicket'])
  );
}

function isDayAnomaly(value: unknown): value is DayAnomaly {
  return (
    isRecord(value) &&
    typeof value['day'] === 'string' &&
    Number.isInteger(value['weekday']) &&
    isNumber(value['value']) &&
    isNumber(value['expected']) &&
    isNumber(value['deviation'])
  );
}

/**
 * The average weekday of the result of the view `salesByDay`: its seven entries, Monday first;
 * `null` when the server did not derive it (an older answer) or the entries are not what the page
 * reads.
 *
 * @param model The `result` of the answer of the view.
 */
export function weekdayProfileOf(model: unknown): readonly WeekdayProfile[] | null {
  const weekdays = isRecord(model) ? model['weekdays'] : undefined;
  return Array.isArray(weekdays) && weekdays.length === 7 && weekdays.every(isWeekdayProfile)
    ? weekdays
    : null;
}

/**
 * The anomalous days of the result of the view `salesByDay`, with the threshold and the fewest
 * days the server asked for; `null` when the server did not derive them (an older answer) or they
 * are not what the page reads.
 *
 * @param model The `result` of the answer of the view.
 */
export function anomaliesOf(model: unknown): DailyAnomalies | null {
  if (!isRecord(model)) {
    return null;
  }
  const { anomalyThreshold: threshold, anomalyMinDays: minDays, anomalies } = model;
  return isNumber(threshold) &&
    isNumber(minDays) &&
    Array.isArray(anomalies) &&
    anomalies.every(isDayAnomaly)
    ? { threshold, minDays, anomalies }
    : null;
}

function isPlacePoint(value: unknown): value is PlacePoint {
  return (
    isRecord(value) &&
    isRecord(value['key']) &&
    isNumber(value['salesCount']) &&
    isNumber(value['revenue']) &&
    isNumberOrNull(value['averageTicket']) &&
    isNumber(value['quantity']) &&
    isNumberOrNull(value['itemsPerSale'])
  );
}

/**
 * Whether the `result` of the view `placesProfile` has the shape the page reads: the stores as
 * points, their medians and the totals.
 *
 * @param result The `result` of the answer of the view (or of its reference).
 */
export function isPlacesProfile(result: unknown): result is PlacesProfile {
  if (!isRecord(result) || !isRecord(result['medians']) || !isRecord(result['totals'])) {
    return false;
  }
  const { medians, totals } = result;
  return (
    Array.isArray(result['points']) &&
    result['points'].every(isPlacePoint) &&
    isNumberOrNull(medians['salesCount']) &&
    isNumberOrNull(medians['averageTicket']) &&
    isNumberOrNull(medians['itemsPerSale']) &&
    isNumber(totals['salesCount']) &&
    isNumber(totals['revenue']) &&
    isNumberOrNull(totals['averageTicket']) &&
    isNumber(totals['quantity']) &&
    isNumberOrNull(totals['itemsPerSale']) &&
    typeof result['truncated'] === 'boolean'
  );
}

function isSeasonMonth(value: unknown): value is SeasonMonth {
  return (
    isRecord(value) &&
    typeof value['month'] === 'string' &&
    isNumber(value['value']) &&
    isNumberOrNull(value['previous']) &&
    isNumberOrNull(value['change']) &&
    typeof value['partial'] === 'boolean'
  );
}

/**
 * Whether the `result` of the view `yearSeasonality` has the shape the page reads: the months
 * with their year before, the totals and the cut (or none).
 *
 * @param result The `result` of the answer of the view.
 */
export function isYearSeasonality(result: unknown): result is YearSeasonality {
  return (
    isRecord(result) &&
    Array.isArray(result['months']) &&
    result['months'].every(isSeasonMonth) &&
    isRecord(result['totals']) &&
    isNumber(result['totals']['value']) &&
    isNumberOrNull(result['totals']['previous']) &&
    isNumberOrNull(result['totals']['change']) &&
    (result['cut'] === null || typeof result['cut'] === 'string')
  );
}

/** The `data` of the answer of `POST …/stats/views`. */
export interface StatsViewResponse<
  R = unknown,
  T extends CompareResult | StatsResult = CompareResult,
> {
  readonly view: string;
  readonly params: Readonly<Record<string, string>>;
  /** How the server read the data: one side, or both for a view of two sides. */
  readonly meta: StatsMeta | StatsViewSidesMeta;
  /** What the view derived, `null` when there is nothing to show. */
  readonly result: R | null;
  /** A view asked with a reference: the same result derived from the reference period, `null` when there is nothing to show. */
  readonly referenceResult?: R | null;
  /**
   * The raw results of the queries of the page, when asked for (`tables`): the plain result of
   * each query for a view of one period, its comparison for a view of two sides or asked with a
   * reference.
   */
  readonly tables?: Readonly<Record<string, T>>;
}

/** The `data` of the answer of any view: `tables` are plain results (one period) or comparisons (two sides, or a reference). */
export type AnyViewResponse = StatsViewResponse<unknown, CompareResult | StatsResult>;

/**
 * Whether the answer of a statistics request is the one of a view (it names the view).
 *
 * @param answer The `data` of a statistics answer.
 */
export function isViewResponse(answer: object): answer is AnyViewResponse {
  return 'view' in answer;
}

/**
 * The body of `POST …/stats/views` for a page: the view, its parameters and the perimeter of the
 * page. The server fixes the filters of a view, so the ones of the page are not sent. A view
 * against the reference needs the comparison and asks nothing without it; a view that offers one
 * also carries the reference while the comparison is on (it then answers both periods in the one
 * request). The page asks the granularity (`grain`) and the raw results of its queries (`tables`)
 * in the same request, so the page never reads twice.
 *
 * The views `todayPace` and `yearSeasonality` take only the stores of the page: they always read
 * the accounting day in progress, or the last twelve months, of each of them (no period, hours,
 * reference or tables).
 *
 * @param server The view of the page.
 * @param body The filters of the page.
 * @param reference What the period is compared with, `null` when the comparison is off.
 * @param grain The granularity the page is read at (sent only to a view that takes it).
 * @returns The body, `null` while there is nothing to ask.
 */
export function viewRequestOf(
  server: ServerViewSpec,
  body: StatsFilterBody,
  reference: StatsReference | null,
  grain: Grain = 'day',
): object | null {
  const { filters: _fixedByTheServer, ...perimeter } = body;
  if (server.view === 'todayPace' || server.view === 'yearSeasonality') {
    // The day in progress, the last twelve months: the server fixes the days of each store, so it takes only the stores.
    return {
      view: server.view,
      ...(perimeter.places === undefined ? {} : { places: perimeter.places }),
    };
  }
  if (server.view === 'growth' && reference === null) {
    return null;
  }
  const params = { ...server.params, ...(server.grain === true ? { grain } : {}) };
  return {
    view: server.view,
    ...(Object.keys(params).length === 0 ? {} : { params }),
    ...perimeter,
    ...(reference === null ? {} : { reference }),
    ...(server.tables === true ? { tables: true } : {}),
  };
}

/** A view answer read as the pages read the others: the days and stores of side B, the comparison and the result. */
export interface ViewAnswer {
  /** What side B (or the only side) says: its days, its stores. */
  readonly meta: StatsMeta;
  /** The comparison behind the answer, `null` for a view of one period without a reference. Its queries are the ones of `tables`, empty without them. */
  readonly comparison: StatsComparison | null;
  /** The plain answers of the queries of the page (side B when comparing), empty when the view carries no `tables`. */
  readonly results: Readonly<Record<string, StatsResult>>;
  /** What the view derived, `null` when there is nothing to show. */
  readonly model: unknown;
  /** What the view derived from the reference period, `null` when there is nothing to show or the page does not compare. */
  readonly referenceModel: unknown;
}

/**
 * A view answer as the page reads every answer: with `tables` the queries of the page are read as
 * a plain answer (or, with a comparison, through {@link comparedAnswer}, as any comparison), the
 * result of the view is the `model` of the blocks that draw it.
 *
 * @param response The `data` of the answer of the view.
 * @param queries The questions of the page (to read `tables`).
 */
export function viewAnswerOf(
  response: AnyViewResponse,
  queries: readonly StatsQuery[] = [],
): ViewAnswer {
  const meta = response.meta;
  const model = response.result;
  const referenceModel = response.referenceResult ?? null;
  if ('a' in meta) {
    const read =
      response.tables === undefined
        ? undefined
        : comparedAnswer(
            { meta, results: response.tables as Readonly<Record<string, CompareResult>> },
            queries,
          );
    return {
      meta: meta.b,
      comparison: read?.comparison ?? { a: meta.a, b: meta.b, queries: {} },
      results: read?.results ?? {},
      model,
      referenceModel,
    };
  }
  return {
    meta,
    comparison: null,
    results: (response.tables ?? {}) as Readonly<Record<string, StatsResult>>,
    model,
    referenceModel,
  };
}
