import { CompareResult, CompareRow } from './compare/compare-views';
import { StatsComparison, StatsCompareMeta } from './stats-compare';
import { StatsReference } from './stats-filters';
import { AbcMeasure, ServerViewSpec } from './stats-spec';
import { StatsFilterBody, StatsMeasure, StatsMeta, StatsRow } from './stats.types';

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

/** What the server says about the sides of a view of two sides. */
export interface StatsViewSidesMeta {
  readonly a: StatsCompareMeta;
  readonly b: StatsCompareMeta;
}

/** The `data` of the answer of `POST …/stats/views`. */
export interface StatsViewResponse<R = unknown> {
  readonly view: string;
  readonly params: Readonly<Record<string, string>>;
  /** How the server read the data: one side, or both for a view of two sides. */
  readonly meta: StatsMeta | StatsViewSidesMeta;
  /** What the view derived, `null` when there is nothing to show. */
  readonly result: R | null;
  /** The raw results of the queries of the page (the view of the waterfalls, when asked for). */
  readonly tables?: Readonly<Record<string, CompareResult>>;
}

/**
 * Whether the answer of a statistics request is the one of a view (it names the view).
 *
 * @param answer The `data` of a statistics answer.
 */
export function isViewResponse(answer: object): answer is StatsViewResponse {
  return 'view' in answer;
}

/**
 * The body of `POST …/stats/views` for a page: the view, its parameters and the perimeter of the
 * page. The server fixes the filters of a view, so the ones of the page are not sent; a view
 * against the reference needs the comparison and asks nothing without it.
 *
 * @param server The view of the page.
 * @param body The filters of the page.
 * @param reference What the period is compared with, `null` when the comparison is off.
 * @returns The body, `null` while there is nothing to ask.
 */
export function viewRequestOf(
  server: ServerViewSpec,
  body: StatsFilterBody,
  reference: StatsReference | null,
): object | null {
  const { filters: _fixedByTheServer, ...perimeter } = body;
  if (server.view === 'growth') {
    return reference === null ? null : { view: server.view, ...perimeter, reference };
  }
  return {
    view: server.view,
    ...(server.params === undefined ? {} : { params: server.params }),
    ...perimeter,
  };
}

/** A view answer read as the pages read the others: the days and stores of side B, the comparison and the result. */
export interface ViewAnswer {
  /** What side B (or the only side) says: its days, its stores. */
  readonly meta: StatsMeta;
  /** The comparison behind the answer, `null` for a view of one period. Its queries are empty: a view carries its own result. */
  readonly comparison: StatsComparison | null;
  /** What the view derived, `null` when there is nothing to show. */
  readonly model: unknown;
}

/**
 * A view answer as the page reads every answer.
 *
 * @param response The `data` of the answer of the view.
 */
export function viewAnswerOf(response: StatsViewResponse): ViewAnswer {
  const meta = response.meta;
  return 'a' in meta
    ? { meta: meta.b, comparison: { a: meta.a, b: meta.b, queries: {} }, model: response.result }
    : { meta, comparison: null, model: response.result };
}
