import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { isPeriodValue } from './constants.ts';
import { dimensionFields, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView, ViewParams, ViewQuery } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The mix of a measure by a dimension over time as shares of each period (payments by method and by type, orders by channel), ported literally from the
 * backoffice (`series/series-model.ts`, `shareModel`): the same plain float sums in the order of the rows, the same stable sort, the same `null` for a period
 * whose whole is 0.
 */

/** The most cells (lines by periods) a series holds: a series that would hold more keeps the largest lines and says it is `cut`. */
export const SHARE_MAX_CELLS = 20_000;

/** What the mix is made of. */
export type ShareMix = 'payments' | 'orderChannels' | 'documentTypes';

/** The calendar dimension of the series: the granularity the page asks for. */
export type ShareGrain = 'day' | 'week' | 'month';

/** One series of the mix: a value of the dimension with its amount and share in each period. */
export interface ShareLine {
  /** The value of the dimension and its label: only those two fields. */
  readonly key: Readonly<Record<string, unknown>>;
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
  /** Rows beyond the limit of the query were summed in an "others" row (which has no period and is not here), or the smallest series were left out for the size. */
  readonly cut: boolean;
}

/** The result of the view `shareSeries`: one series for each dimension of the mix, `null` where there is no row to share. */
export interface ShareResult {
  readonly series: Readonly<Record<string, ShareSeries | null>>;
}

/** One series of a mix: the query that reads it, the dimension it is made of and the measure its shares are of. */
interface SeriesSpec {
  readonly query: string;
  readonly dimension: string;
  readonly measure: string;
}

/** The series of each mix, in the order of the blocks of the pages. */
export const SHARE_SERIES: Readonly<Record<ShareMix, readonly SeriesSpec[]>> = {
  payments: [
    { query: 'methodTime', dimension: 'paymentChannel', measure: 'paymentAmount' },
    { query: 'typeTime', dimension: 'paymentType', measure: 'revenue' },
  ],
  orderChannels: [{ query: 'channelTime', dimension: 'orderChannel', measure: 'revenue' }],
  documentTypes: [{ query: 'documentTypeTime', dimension: 'documentType', measure: 'revenue' }],
};

/** The query by period and dimension of a series, at the granularity asked for. */
function seriesQuery(spec: SeriesSpec, grain: ShareGrain): ViewQuery {
  return { id: spec.query, measures: [spec.measure], dimensions: [grain, spec.dimension] };
}

/** The other queries of the page of the payments (the table of the methods and its blocks), at the granularity asked for. */
function paymentsPage(grain: ShareGrain): readonly ViewQuery[] {
  const [methods, types] = SHARE_SERIES['payments'] as [SeriesSpec, SeriesSpec];
  return [
    { id: 'methodType', measures: ['paymentAmount'], dimensions: ['paymentChannel', 'documentType'] },
    { id: 'methods', measures: ['paymentAmount'], dimensions: ['paymentChannel'] },
    { id: 'channels', measures: ['salesCount', 'revenue'], dimensions: ['paymentType'] },
    { id: 'placeChannel', measures: ['salesCount', 'revenue'], dimensions: ['place', 'paymentType'] },
    { id: 'specific', measures: ['specificPaymentAmount', 'salesCount'], dimensions: ['specificPayment'] },
    { id: 'placeSpecific', measures: ['specificPaymentAmount', 'salesCount'], dimensions: ['place', 'specificPayment'] },
    seriesQuery(methods, grain),
    seriesQuery(types, grain),
  ];
}

/** The queries of the page of the channels, at the granularity asked for. */
function channelsPage(grain: ShareGrain): readonly ViewQuery[] {
  const [channels] = SHARE_SERIES['orderChannels'] as [SeriesSpec];
  return [
    { id: 'channels', measures: ['revenue'], dimensions: ['orderChannel'] },
    { id: 'placeChannel', measures: ['salesCount', 'averageTicket', 'revenue'], dimensions: ['place', 'orderChannel'] },
    seriesQuery(channels, grain),
  ];
}

/**
 * The shares of a measure by a dimension in each period of a series by time. A period's whole is the sum of what its series sold, a series' share is its part
 * of that whole, and a period whose whole is 0 has no share (`null`: a gap, never a `NaN`). A negative value counts as 0 (a refund is not a negative part of
 * the mix). The "others" rows (what did not fit in the limit of the query) have no period and are left out; the series says so with `cut`. Only a row whose
 * period is a real one (`YYYY-MM-DD` for a day or a week, `YYYY-MM` for a month) counts; the others are left out and the series says so with `cut`.
 *
 * @param result The answer of a query by a calendar dimension and another dimension.
 * @param time The calendar dimension (`day`, `week` or `month`).
 * @param dimension The dimension the mix is made of.
 * @param measure The measure the shares are of.
 * @returns The series, `null` when there are no rows to share.
 */
export function shareSeriesOf(result: QueryResult, time: string, dimension: string, measure: string): ShareSeries | null {
  const rows = result.rows as readonly ViewRow[];
  const real = rows.filter((row) => isPeriodValue(time, row[time]) && row[dimension] !== OTHERS);
  if (real.length === 0) {
    return null;
  }
  const times = [...new Set(real.map((row) => row[time] as string))].sort();
  const index = new Map(times.map((value, position) => [value, position]));
  const keyOf = (row: ViewRow): string => JSON.stringify(row[dimension] ?? null);
  const groups = new Map<string, { row: ViewRow; amounts: number[] }>();
  for (const row of real) {
    const group = groups.get(keyOf(row)) ?? { row, amounts: times.map(() => 0) };
    const value = row[measure];
    const at = index.get(row[time] as string) as number;
    group.amounts[at] = (group.amounts[at] as number) + (typeof value === 'number' && value > 0 ? value : 0);
    groups.set(keyOf(row), group);
  }
  const wholes = times.map((_, position) => [...groups.values()].reduce((sum, group) => sum + (group.amounts[position] as number), 0));
  const sorted = [...groups.values()].sort((x, y) => y.amounts.reduce((sum, value) => sum + value, 0) - x.amounts.reduce((sum, value) => sum + value, 0));
  const kept = sorted.slice(0, Math.floor(SHARE_MAX_CELLS / times.length));
  return {
    times,
    lines: kept.map(({ row, amounts }): ShareLine => ({ key: pickFields(row, dimensionFields(dimension)), amounts, shares: amounts.map((value, position) => ((wholes[position] as number) === 0 ? null : value / (wholes[position] as number))) })),
    cut: result.truncated || rows.length > real.length || kept.length < sorted.length,
  };
}

/** The view `shareSeries`: one period (or with a reference), the mix of the payments, of the order channels or of the document types over time at a granularity. */
export const SHARE_VIEW: OnePeriodView = {
  id: 'shareSeries',
  sides: 'one',
  reference: 'optional',
  params: enumParams({
    mix: { values: ['payments', 'orderChannels', 'documentTypes'], default: 'payments', description: 'What is shared: the payments (by method and by type), the orders (by channel) or the sales (by document type).' },
    grain: { values: ['day', 'week', 'month'], default: 'day', description: 'The periods the mix is cut in.' },
  }),
  filters: { allowed: [] },
  tables: true,
  queries: (params: ViewParams, tables) => {
    const grain = params['grain'] as ShareGrain;
    const mix = params['mix'] as ShareMix;
    if (tables && mix !== 'documentTypes') {
      return mix === 'payments' ? paymentsPage(grain) : channelsPage(grain);
    }
    return SHARE_SERIES[mix].map((spec) => seriesQuery(spec, grain));
  },
  derive: (results, params): ShareResult => {
    const grain = params['grain'] as ShareGrain;
    return {
      series: Object.fromEntries(SHARE_SERIES[params['mix'] as ShareMix].map((spec) => [spec.dimension, shareSeriesOf(results[spec.query] as QueryResult, grain, spec.dimension, spec.measure)])),
    };
  },
  // the periods of a series are the longest list of the result
  maxLines: 1000,
  maxCells: SHARE_MAX_CELLS,
  guides: ['payments.methodShare', 'payments.channelShare', 'channels.mix', 'sales.typesOverTime'],
  ...VIEW_TEXTS.shareSeries,
};
