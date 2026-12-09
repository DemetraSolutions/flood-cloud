import {
  CODED_DIMENSIONS,
  CodedDimension,
  DERIVED_COLUMNS,
  DerivedColumn,
  DerivedKey,
  MEASURE_OPTIONS,
  UNALLOCATED_PRODUCT,
  UNREGISTERED_CUSTOMER,
} from './stats-format';
import type { HeatMeasure } from './time-slots/time-slots-views';
import {
  CalendarDimension,
  STATS_DIMENSIONS,
  StatsDimension,
  StatsExportSource,
  StatsFilterBody,
  StatsMeasure,
  StatsQuery,
  StatsReport,
  StatsReportColumn,
  StatsReportSection,
  StatsResult,
} from './stats.types';

/** A text the server copies in the rows of a dimension beside its label (the code of a product). */
export type RowField = 'productCode';

/** The share of the sold of a row over the sold of the whole answer: a column that only the page computes. */
export type ShareKey = 'revenueShare';

/**
 * A column of a table: a dimension or a measure of its query, a text field of its rows or a
 * column computed from their measures. The last two are only on the page: the file has the
 * dimensions and the measures (and the ratios of a row, but not the shares).
 */
export type ColumnKey = StatsDimension | StatsMeasure | RowField | DerivedKey | ShareKey;

/** The chart that goes with a table: one measure over the first dimension of the table. */
export interface SectionChart {
  readonly kind: 'bar' | 'bar-horizontal' | 'line';
  readonly measure: StatsMeasure;
  /**
   * More measures drawn in the same chart (a series each, after the one of `measure`, in the same
   * unit): the amounts of the credit notes and of the deferred invoices over time, the six logs.
   * Not compared with a reference: a block that has them reads the plain query only.
   */
  readonly also?: readonly StatsMeasure[];
  /**
   * The bars are sorted by value, the largest first (the "others" row last), and each one has its
   * share of the total next to it: how a breakdown into parts is drawn (`bar-horizontal` only).
   */
  readonly sorted?: true;
  /**
   * A `line` over days also draws the trailing moving average of the measure over this many
   * calendar days (the `average` of the result of the view `salesByDay`): only by day, a series by
   * week or month has none.
   */
  readonly movingAverage?: number;
}

/** Measures read from the rows of another query that share the value of a dimension (documents by store). */
export interface SectionJoin {
  /** The `id` of the other query. */
  readonly query: string;
  /** The dimension both queries break down by. */
  readonly dimension: StatsDimension;
  /** The measures taken from the other query (they are columns of the table). */
  readonly measures: readonly StatsMeasure[];
  /** Dictionary key of the title of the section of the report that carries them. */
  readonly title: string;
  /**
   * The other query breaks down by more dimensions (the documents by store and type): its rows
   * are summed by `dimension` (exactly, in whole thousandths) and the average ticket is recomputed
   * from the sums (sold over sales), never averaged. Its section is not repeated in the file: the
   * other query is a block of the page of its own.
   */
  readonly sum?: true;
}

/**
 * How wide a block is in the grid of its page: the whole row (`full`, the default) or half of it
 * (`half`; the grid has one column on narrow screens, where every block takes the row).
 */
export type SectionSpan = 'full' | 'half';

/** What every block says about its place in the page. */
export interface SectionLayout {
  /** Width in the grid of the page; `full` when absent. */
  readonly span?: SectionSpan;
}

/** A table over one query (rows by dimensions), with a totals row and optionally a chart. */
export interface TableSection extends SectionLayout {
  readonly kind: 'table';
  /** Identifier, unique in the page. */
  readonly id: string;
  /** Dictionary key of the title. */
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query that feeds it. */
  readonly query: string;
  /** Columns in order: the dimensions first, then the measures (each has a text `STATS.COLUMN.<key>`). */
  readonly columns: readonly ColumnKey[];
  readonly chart?: SectionChart;
  /**
   * The measure the table shows the share of the total and the change against the reference of
   * (two columns after it): the measure of the chart by default, else the one the query sorts by,
   * else the first measure column.
   */
  readonly mainMeasure?: StatsMeasure;
  /** `false` to show only the chart (the table is still in the report and in the data table of the chart). */
  readonly table?: boolean;
  readonly join?: SectionJoin;
  /** Dictionary key of the one-line explanation under the title, when there is one. */
  readonly note?: string;
  /**
   * The operators hidden from the statistics (the rows with `<dimension>Hidden`) are summed in one
   * row "Operatori nascosti" per value of the other dimensions, so the totals still add up.
   */
  readonly hidden?: 'operator' | 'sentBy' | 'deliveryUser';
  /** The name of each row (its first dimension) can be opened: the page decides what it opens. */
  readonly open?: boolean;
  /**
   * Only the first `ranked` rows of real values of the first dimension: the rows with no value,
   * the "others" row and the unregistered customers are left out (a ranking). A file cannot say
   * that, so the block is not in it: the table of the same query is.
   */
  readonly ranked?: number;
  /** A note under the title when the first dimension has a row with this value (the unpaid among the methods of payment). */
  readonly rowNote?: { readonly value: string; readonly note: string };
}

/**
 * The categories of the catalog as a tree with the quantity and the sold of each one (rows by
 * `category`, which already add up their subcategories), the average, and the totals of the roots.
 * The file carries the same rows flat.
 */
export interface CategoryTreeSection extends SectionLayout {
  readonly kind: 'categoryTree';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query (dimension `category`, measures `quantity` and `lineRevenue`). */
  readonly query: string;
  /** Dictionary key of the one-line explanation under the title, when there is one. */
  readonly note?: string;
  /** Only the categories with a row (and the ones above them): the tree of the categories of a kind of product. */
  readonly onlyUsed?: boolean;
}

/**
 * A table with one dimension down the side and another across the top, one measure in the cells
 * and the sums at the end of each row and column (the methods of payment by type of document).
 * Rows and columns of `rowValues` and `columnValues` are always there (0 without data); values the
 * server answers beyond them follow, in the order of the answer.
 */
export interface PivotSection extends SectionLayout {
  readonly kind: 'pivot';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query that feeds it (dimensions: the row one, then the column one). */
  readonly query: string;
  readonly rows: StatsDimension;
  readonly columns: StatsDimension;
  readonly measure: StatsMeasure;
  readonly rowValues: readonly string[];
  readonly columnValues: readonly string[];
  /** Dictionary key of the one-line explanation under the title, when there is one. */
  readonly note?: string;
}

/**
 * A heat map of weekday by hour (the hours with data) whose measure the user picks among
 * `measures` (the page can keep the choice: see `StatsView.choice`); the first one is drawn at the
 * start. It draws the result of the view `weekdayHourHeat` of the server (the cells of every
 * measure). The page says when the period has too few days for each weekday to be read more than
 * once. The file carries the table of all the measures.
 */
export interface HeatmapSection extends SectionLayout {
  readonly kind: 'heatmap';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query of the file (dimensions `weekday` and `hour`, one or more measures). */
  readonly query: string;
  readonly measures: readonly HeatMeasure[];
}

/** One line of a {@link SummarySection}. */
export interface SummaryRow {
  /** Dictionary key of the name of the line. */
  readonly label: string;
  /** The `id` of the query (without dimensions) its numbers are the totals of. */
  readonly query: string;
  /** Measure of the first column (a count), when the table has one. */
  readonly count?: StatsMeasure;
  /** Measure of the amount column. */
  readonly amount: StatsMeasure;
  /** The line sums up the others: shown as a totals row. */
  readonly total?: boolean;
}

/** A section of the report written in the file as measures of a query without dimensions. */
export interface SummaryExport {
  readonly query: string;
  /** Dictionary key of the title. */
  readonly title: string;
  readonly measures: readonly StatsMeasure[];
}

/** A short table whose lines are measures (the forms of discount, what the sold leaves out). */
export interface SummarySection extends SectionLayout {
  readonly kind: 'summary';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** Dictionary key of the one-line explanation under the title, when there is one. */
  readonly note?: string;
  /** Whether the table has the column of the counts. */
  readonly counts: boolean;
  readonly rows: readonly SummaryRow[];
  /** What the file carries instead of the lines (one section per query). */
  readonly export: readonly SummaryExport[];
}

/** Big numbers: measures of a query without dimensions, read from its totals (0 when the answer has none). */
export interface KpiSection extends SectionLayout {
  readonly kind: 'kpi';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  readonly query: string;
  readonly measures: readonly StatsMeasure[];
  /** Computed figures after the measures, from the totals of the query (the discount rate). Only on the page. */
  readonly derived?: readonly DerivedKey[];
  /**
   * The `id` of a query with the same measures and one dimension of time (`hour`, `day`, `week` or
   * `month`): the figures have a sparkline of their trend under them, from its rows (the reference,
   * dashed, from side A of the comparison, by position). Only on the page.
   */
  readonly spark?: string;
}

/**
 * Big numbers about the customers: how many different ones bought (the measure `customersCount`,
 * which cannot be summed, from a query without dimensions), what the sales with a customer sold and
 * their average ticket. The last two are the totals of the rows by `customer` without the row of
 * the sales with none; they are unknown (a dash) when the rows were cut and that row is not among
 * them. The file carries the distinct customers only.
 */
export interface CustomerFiguresSection extends SectionLayout {
  readonly kind: 'customerFigures';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query by `customer` (measures `salesCount` and `revenue`). */
  readonly query: string;
  /** The `id` of the query without dimensions that has `customersCount`. */
  readonly distinct: string;
}

/**
 * The games with what they sold, what they paid out and the balance (sold minus winnings), one row
 * per game, the winnings with no game and the others, the totals at the end. The sold comes from
 * the rows by `productType` and `product` that are games, the winnings from the rows by
 * `winProduct`; the rows of the two meet on the id of the product. The file carries the winnings
 * by game and the sold by type of product, not the balance.
 */
export interface WinsBalanceSection extends SectionLayout {
  readonly kind: 'winsBalance';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** Dictionary key of the one-line explanation under the title, when there is one. */
  readonly note?: string;
  /** The `id` of the query by `productType` and `product` (measure `lineRevenue`). */
  readonly sold: string;
  /** The `id` of the query by `productType` (measure `lineRevenue`): the exact total of the games. */
  readonly soldTypes: string;
  /** The `id` of the query by `winProduct` (measures `winsCount` and `winsAmount`). */
  readonly query: string;
}

/**
 * The categories of the catalog as a treemap sized by the sold (the same rows as the
 * {@link CategoryTreeSection}, read as the hierarchy of the catalog): each rectangle has its name,
 * the sold and its share of the total. Only on the page: the file has the tree.
 */
export interface TreemapSection extends SectionLayout {
  readonly kind: 'treemap';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The `id` of the query (dimension `category`, measure `lineRevenue`). */
  readonly query: string;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/** What an ABC analysis classes the products by. */
export type AbcMeasure = 'revenue' | 'quantity' | 'margin';

/**
 * The ABC (Pareto) analysis of the products: classes by the cumulative share of a measure, the
 * class figures, the Pareto chart and the ranking. Only on the page. It draws the result of the view
 * `abc` of the server (see {@link StatsViewSpec.server}), never a comparison.
 */
export interface AbcSection extends SectionLayout {
  readonly kind: 'abc';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** What the analysis classes by. */
  readonly measure: AbcMeasure;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/**
 * The margins of the products against what they sold: a scatter of the sold and the marginality
 * of the products with a full cost, the ranking by margin and the ones to review. Only on the page.
 * It draws the result of the view `margins` of the server.
 */
export interface MarginsSection extends SectionLayout {
  readonly kind: 'margins';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/**
 * The products that grew and declined the most against the reference period, by the change of
 * the sold in currency: a diverging bar chart and the two tables. It needs the comparison. Only on
 * the page. It draws the result of the view `growth` of the server.
 */
export interface GrowthSection extends SectionLayout {
  readonly kind: 'growth';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/**
 * The operators worth a look: each operator in each store with the ratios of refunds, cancelled
 * sales, deletions after the sending and discounts against the ones of the store, and the average
 * ticket against the store's. Only on the page, never a comparison. It draws the result of the view
 * `operatorAttention` of the server (see {@link StatsViewSpec.server}).
 */
export interface AttentionSection extends SectionLayout {
  readonly kind: 'attention';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** Dictionary key of the explanation under the title. */
  readonly note: string;
}

/**
 * The mix of a measure by a dimension over time as a 100% stacked area: each day, week or month
 * adds up to 100% (a period with nothing has a gap). Only on the page; it never draws the
 * comparison. The table of the same data is not in the file. It draws the series of its
 * `dimension` of the result of the view `shareSeries` of the server (see {@link StatsViewSpec.server}).
 */
export interface ShareSeriesSection extends SectionLayout {
  readonly kind: 'shareSeries';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  /** The calendar dimension of the series: `day`, which the granularity of the page turns into `week` or `month`. */
  readonly time: CalendarDimension;
  /** The dimension the mix is made of. */
  readonly dimension: StatsDimension;
  readonly measure: StatsMeasure;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/**
 * The days of the period as a calendar (weeks by weekday), coloured by a measure. It is read by
 * day: the page drops it at another granularity, and when the period has fewer than
 * `MIN_CALENDAR_DAYS` days. Only on the page. It draws the calendar of the result of the view
 * `salesByDay` of the server (see {@link StatsViewSpec.server}).
 */
export interface DayCalendarSection extends SectionLayout {
  readonly kind: 'dayCalendar';
  readonly id: string;
  readonly title: string;
  /** Id of the guide the info button next to the title opens; none when absent. */
  readonly guide?: string;
  readonly measure: StatsMeasure;
  /** Dictionary key of the one-line explanation under the title. */
  readonly note: string;
}

/** A block of a page. */
export type StatsSection =
  | TableSection
  | PivotSection
  | HeatmapSection
  | SummarySection
  | KpiSection
  | CategoryTreeSection
  | CustomerFiguresSection
  | WinsBalanceSection
  | TreemapSection
  | AbcSection
  | MarginsSection
  | GrowthSection
  | AttentionSection
  | ShareSeriesSection
  | DayCalendarSection;

/** What a page shows for one request: the questions and the blocks that read their answers. */
export interface StatsViewSpec {
  /** Dictionary key of the title of the report (and of the file). */
  readonly title: string;
  /**
   * At most 10: they travel in one request. Empty for a page the server computes ({@link server}),
   * unless the page keeps them for what the server does not derive (the file of a block, the
   * granularity of a series, the raw results the server answers as `tables`).
   */
  readonly queries: readonly StatsQuery[];
  readonly sections: readonly StatsSection[];
  /**
   * How the page uses the comparison of the period with its reference: `never` reads the plain
   * query whatever the user chose (and the bar does not offer "Confronta con"). Absent: the
   * user's choice decides (a view against the reference, like the growth, asks nothing while the
   * comparison is off: see {@link ServerViewSpec}).
   */
  readonly comparison?: 'never';
  /**
   * The page is a view the server computes (`POST …/stats/views/stream`): it sends the view and
   * its parameters with the filters of the page instead of `queries`, and its blocks draw the
   * `result` of the answer.
   */
  readonly server?: ServerViewSpec;
}

/** A view of the server a page asks for: its name and its parameters (names from closed lists). */
export interface ServerViewSpec {
  /**
   * The view; `growth` is read against the reference period, so it is asked only while the
   * comparison is on. A page that compares also sends the `reference` to the views that offer one
   * (they answer `referenceResult` beside `result`).
   */
  readonly view:
    | 'abc'
    | 'margins'
    | 'growth'
    | 'operatorAttention'
    | 'weekdayHourHeat'
    | 'placeHours'
    | 'shareSeries'
    | 'salesByDay'
    | 'gamesBalance'
    | 'tgmTrend'
    | 'todayPace'
    | 'placesProfile'
    | 'yearSeasonality'
    | 'productsByPlace'
    | 'productPriceTrend'
    | 'stoppedProducts'
    | 'categoryAttach'
    | 'productPairs';
  readonly params?: Readonly<Record<string, string>>;
  /** The granularity of the page (`day`, `week`, `month`) is sent as the parameter `grain`. */
  readonly grain?: true;
  /** The server also answers the raw results of the queries of the page (`tables`): the blocks that are not the view read them. */
  readonly tables?: true;
  /** The view only exists by day: at another granularity the page asks its queries instead of the view. */
  readonly dailyOnly?: true;
}

const DIMENSION_KEYS: ReadonlySet<string> = new Set<string>(STATS_DIMENSIONS);

/** Whether a column is a dimension. */
export function isDimensionKey(key: ColumnKey): key is StatsDimension {
  return DIMENSION_KEYS.has(key);
}

/** Whether a column is a text field of the rows. */
export function isFieldKey(key: ColumnKey): key is RowField {
  return key === 'productCode';
}

/** Whether a column is the share of the sold (only on the page). */
export function isShareKey(key: ColumnKey): key is ShareKey {
  return key === 'revenueShare';
}

/** Whether a column is computed from the measures of its row. */
export function isDerivedKey(key: ColumnKey): key is DerivedKey {
  return Object.hasOwn(DERIVED_COLUMNS, key);
}

/** How the report names things: a translator of dictionary keys and the texts of coded values. */
export interface ReportTexts {
  /** Translates a dictionary key. */
  readonly t: (key: string) => string;
  /** Text of a code of the server, see `StatsFormat.code`. */
  readonly code: (dimension: CodedDimension, value: string) => string;
}

/** Dimensions whose null value has a text on the page (and in the file): its dictionary key. */
const NONE_TEXTS: Partial<Record<StatsDimension, string>> = {
  timeSlot: 'STATS.TIME_SLOT.OUTSIDE',
  invoicePaymentMethod: 'STATS.INVOICE_METHOD.NONE',
  device: 'STATS.DEVICE.NONE',
  posTerminal: 'STATS.POS_TERMINAL.NONE',
  paymentType: 'STATS.PAYMENT_TYPE.NONE',
  category: 'STATS.CATEGORY.NONE',
  rootCategory: 'STATS.CATEGORY.NONE',
  department: 'STATS.DEPARTMENT.NONE',
  operator: 'STATS.OPERATOR.NONE',
  sentBy: 'STATS.OPERATOR.NONE',
  deliveryUser: 'STATS.DELIVERY_USER.NONE',
  orderType: 'STATS.ORDER_TYPE.NONE',
  customer: 'STATS.CUSTOMER.NONE',
  winProduct: 'STATS.WIN_PRODUCT.NONE',
  productType: 'STATS.PRODUCT_TYPE.OTHER',
  room: 'STATS.ROOM.NONE',
};

/** Whether a computed column is a ratio of a sum, which the file cannot say (it has `of` over `per` only). */
function isRatioOfSum(key: ColumnKey): boolean {
  return isDerivedKey(key) && (DERIVED_COLUMNS[key] as DerivedColumn).plus !== undefined;
}

/** The column of the file for a column of the page: ratios and fields included. */
function pageColumn(key: Exclude<ColumnKey, ShareKey>, texts: ReportTexts): StatsReportColumn {
  if (isDerivedKey(key)) {
    const column: DerivedColumn = DERIVED_COLUMNS[key];
    return {
      key,
      label: texts.t(`STATS.COLUMN.${key}`),
      ratio: { numerator: column.of, denominator: column.per },
      ...(column.kind === 'percent' ? { percent: true as const } : {}),
    };
  }
  return isFieldKey(key)
    ? { key, label: texts.t(`STATS.COLUMN.${key}`) }
    : reportColumn(key, texts);
}

/**
 * Dimensions whose value is an id: the text the file shows for a value without a label (never the
 * id), as a dictionary key.
 */
export const UNNAMED_TEXTS: Partial<Record<StatsDimension, string>> = {
  place: 'STATS.PLACE.UNNAMED',
  company: 'STATS.COMPANY.UNNAMED',
  operator: 'STATS.OPERATOR.DELETED',
  sentBy: 'STATS.OPERATOR.DELETED',
  deliveryUser: 'STATS.OPERATOR.DELETED',
  device: 'STATS.DEVICE.UNNAMED',
  posTerminal: 'STATS.POS_TERMINAL.UNNAMED_FILE',
  paymentType: 'STATS.PAYMENT_TYPE.DELETED',
  product: 'STATS.PRODUCT.UNNAMED',
  category: 'STATS.CATEGORY.DELETED',
  rootCategory: 'STATS.CATEGORY.DELETED',
  department: 'STATS.DEPARTMENT.UNNAMED',
  customer: 'STATS.CUSTOMER.UNNAMED',
  winProduct: 'STATS.WIN_PRODUCT.DELETED',
  room: 'STATS.ROOM.UNNAMED',
};

/** The texts of the raw values of a dimension column, `undefined` when its values show as they are. */
function valueTexts(
  key: StatsDimension | StatsMeasure,
  texts: ReportTexts,
): Record<string, string> | undefined {
  if (key in CODED_DIMENSIONS) {
    const dimension = key as CodedDimension;
    return Object.fromEntries(
      CODED_DIMENSIONS[dimension].map((value) => [value, texts.code(dimension, value)]),
    );
  }
  if (key === 'product') {
    // What could not be spread on products has no name of its own: the file never shows its code.
    return { [UNALLOCATED_PRODUCT]: texts.t('STATS.PRODUCT.UNALLOCATED') };
  }
  if (key === 'customer') {
    // The sales with a copy of a customer that has no id are one row, whatever the names copied.
    return { [UNREGISTERED_CUSTOMER]: texts.t('STATS.CUSTOMER.UNREGISTERED') };
  }
  return undefined;
}

function reportColumn(key: StatsDimension | StatsMeasure, texts: ReportTexts): StatsReportColumn {
  const label = texts.t(`STATS.COLUMN.${key}`);
  const noneKey = NONE_TEXTS[key as StatsDimension];
  const values = valueTexts(key, texts);
  const unnamedKey = UNNAMED_TEXTS[key as StatsDimension];
  if (noneKey !== undefined || values !== undefined || unnamedKey !== undefined) {
    return {
      key,
      label,
      ...(unnamedKey === undefined ? {} : { unnamed: texts.t(unnamedKey) }),
      ...(noneKey === undefined ? {} : { none: texts.t(noneKey) }),
      ...(values === undefined ? {} : { values }),
    };
  }
  return { key, label, ...MEASURE_OPTIONS[key as StatsMeasure] };
}

/** Most entries the file accepts in the texts of a column. */
const MAX_VALUES = 100;

/** The ids of the hidden operators in the rows of a query: the file must never show them raw. */
function hiddenIds(
  section: TableSection,
  results: Readonly<Record<string, StatsResult>> | null,
): string[] {
  const dimension = section.hidden;
  if (dimension === undefined) {
    return [];
  }
  const rows = results?.[section.query]?.rows ?? [];
  const ids = rows
    .filter((row) => row[`${dimension}Hidden`] === true)
    .map((row) => String(row[dimension]));
  return [...new Set(ids)].slice(0, MAX_VALUES);
}

/** The column of the hidden dimension names each hidden operator, so no id shows in the file. */
function withHidden(
  column: StatsReportColumn,
  section: TableSection,
  ids: readonly string[],
  texts: ReportTexts,
): StatsReportColumn {
  return column.key === section.hidden && ids.length > 0
    ? {
        ...column,
        values: Object.fromEntries(ids.map((id) => [id, texts.t('STATS.OPERATOR.HIDDEN_ONE')])),
      }
    : column;
}

function tableToReport(
  section: TableSection,
  texts: ReportTexts,
  results: Readonly<Record<string, StatsResult>> | null,
): StatsReportSection[] {
  const joined = new Set<ColumnKey>(section.join?.measures ?? []);
  const hidden = hiddenIds(section, results);
  const main: StatsReportSection = {
    query: section.query,
    title: texts.t(section.title),
    columns: section.columns
      .filter(
        (key): key is Exclude<ColumnKey, ShareKey> =>
          !isShareKey(key) && !joined.has(key) && !isRatioOfSum(key),
      )
      .map((key) => withHidden(pageColumn(key, texts), section, hidden, texts)),
    ...(section.chart === undefined
      ? {}
      : {
          chart: {
            kind: section.chart.kind,
            measures: [section.chart.measure, ...(section.chart.also ?? [])],
          },
        }),
  };
  if (section.join === undefined || section.join.sum === true) {
    return [main];
  }
  const { query, dimension, measures, title } = section.join;
  return [
    main,
    {
      query,
      title: texts.t(title),
      columns: [dimension, ...measures].map((key) => reportColumn(key, texts)),
    },
  ];
}

/**
 * The description of the file for a page: the same blocks the page shows, one section per table
 * (a table with columns from another query adds the section of those), per group of numbers of a
 * summary (one per query) and per set of big numbers. The server recomputes every number; this
 * only says how to lay them out.
 *
 * @param spec The page's view.
 * @param texts Translator and texts of the codes.
 * @param results The answers of the page: the hidden operators in them are named in the file.
 */
export function reportOf(
  spec: StatsViewSpec,
  texts: ReportTexts,
  results: Readonly<Record<string, StatsResult>> | null = null,
): StatsReport {
  return {
    title: texts.t(spec.title),
    sections: spec.sections.flatMap((section): StatsReportSection[] => {
      switch (section.kind) {
        case 'table':
          return section.ranked === undefined ? tableToReport(section, texts, results) : [];
        case 'pivot':
          return [
            {
              query: section.query,
              title: texts.t(section.title),
              columns: [section.rows, section.columns, section.measure].map((key) =>
                reportColumn(key, texts),
              ),
            },
          ];
        case 'heatmap':
          return [
            {
              query: section.query,
              title: texts.t(section.title),
              columns: ['weekday', 'hour', ...section.measures].map((key) =>
                reportColumn(key as StatsDimension | StatsMeasure, texts),
              ),
            },
          ];
        case 'summary':
          return section.export.map((part) => ({
            query: part.query,
            title: texts.t(part.title),
            columns: part.measures.map((key) => reportColumn(key, texts)),
            totals: false,
          }));
        case 'categoryTree':
          return [
            {
              query: section.query,
              title: texts.t(section.title),
              columns: (['category', 'quantity', 'averagePrice', 'lineRevenue'] as const).map(
                (key) => pageColumn(key, texts),
              ),
            },
          ];
        case 'customerFigures':
          return [
            {
              query: section.distinct,
              title: texts.t(section.title),
              columns: [reportColumn('customersCount', texts)],
              totals: false,
            },
          ];
        case 'winsBalance':
          return [
            {
              query: section.query,
              title: texts.t('STATS.SECTION.WINS_BY_GAME'),
              columns: (['winProduct', 'winsCount', 'winsAmount'] as const).map((key) =>
                reportColumn(key, texts),
              ),
            },
            {
              query: section.soldTypes,
              title: texts.t('STATS.SECTION.SOLD_BY_TYPE'),
              columns: (['productType', 'lineRevenue'] as const).map((key) =>
                reportColumn(key, texts),
              ),
            },
          ];
        case 'kpi':
          return [
            {
              query: section.query,
              title: texts.t(section.title),
              columns: section.measures.map((key) => reportColumn(key, texts)),
              totals: false,
            },
          ];
        case 'treemap':
        case 'abc':
        case 'margins':
        case 'growth':
        case 'attention':
        case 'shareSeries':
        case 'dayCalendar':
          // Analyses of the page only: a file cannot say them (the tables of the same data are in it, where there are any).
          return [];
      }
    }),
  };
}

/**
 * What the export button of a page sends: the same body as the request of the page and the
 * description of its file (without the queries of the sparklines, which only the page draws).
 *
 * @param body The filters of the request.
 * @param spec The page's view.
 * @param texts Translator and texts of the codes.
 * @param results The answers of the page.
 */
export function exportSourceOf(
  body: StatsFilterBody,
  spec: StatsViewSpec,
  texts: ReportTexts,
  results: Readonly<Record<string, StatsResult>> | null = null,
): StatsExportSource {
  // The queries of the sparklines under the big numbers are for the page only: the file does not say them.
  const trends = new Set(
    spec.sections.flatMap((section) =>
      section.kind === 'kpi' && section.spark !== undefined ? [section.spark] : [],
    ),
  );
  return {
    query: { ...body, queries: spec.queries.filter((query) => !trends.has(query.id)) },
    report: reportOf(spec, texts, results),
  };
}

/**
 * What the "Esporta CSV" of one block sends: the body of the page with only the queries the block
 * puts in its file, and the description of the file with only its sections. `null` for a block a
 * file cannot say (the analyses of the page only, a ranking: see {@link reportOf}) or that is not
 * in the page.
 *
 * @param body The filters of the request.
 * @param spec The page's view.
 * @param sectionId The `id` of the block.
 * @param texts Translator and texts of the codes.
 * @param results The answers of the page.
 */
export function sectionExportSourceOf(
  body: StatsFilterBody,
  spec: StatsViewSpec,
  sectionId: string,
  texts: ReportTexts,
  results: Readonly<Record<string, StatsResult>> | null = null,
): StatsExportSource | null {
  const sections = spec.sections.filter((section) => section.id === sectionId);
  const report = reportOf({ ...spec, sections }, texts, results);
  if (report.sections.length === 0) {
    return null;
  }
  const used = new Set(report.sections.map((section) => section.query));
  return {
    query: { ...body, queries: spec.queries.filter((query) => used.has(query.id)) },
    // The file of one block is titled as the block (the page names the file after it too).
    report: { ...report, title: texts.t(sections[0]!.title) },
  };
}
