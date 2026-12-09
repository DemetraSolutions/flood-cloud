/**
 * Types of the statistics contract (`POST /v1/groups/{groupId}/stats/query`, `doc/API.md`
 * "Statistiche"): the closed catalog of measures and dimensions of the semantic layer, the request
 * and the response.
 */

/** Measures of the catalog (sale-level, line-level and operation-log-level; the server rejects combinations that mix them). */
export const STATS_MEASURES = [
  'revenue',
  'salesCount',
  'averageTicket',
  'refundAmount',
  'refundCount',
  'canceledAmount',
  'canceledCount',
  'taxable',
  'tax',
  'cash',
  'electronic',
  'cheque',
  'tickets',
  'unpaid',
  'fidelityCredit',
  'receiptDiscount',
  'surcharge',
  'lineDiscount',
  'discountLines',
  'discount',
  'covers',
  'coversAmount',
  'averagePerCover',
  'tips',
  'tipsCount',
  'serviceCharge',
  'paymentAnomalies',
  'paymentAmount',
  'specificPaymentAmount',
  'lineGross',
  'quantity',
  'lineRevenue',
  'lineNet',
  'averageCost',
  'simpleCost',
  'marginAverage',
  'marginSimple',
  'lineNetWithAverageCost',
  'lineNetWithSimpleCost',
  'commission',
  'revenueWithCovers',
  'discountedSales',
  'averageDiscount',
  'surchargeCount',
  'creditNotesAmount',
  'creditNotesCount',
  'deferredInvoicesAmount',
  'deferredInvoicesCount',
  'invoicePaymentAmount',
  'invoicePaymentCount',
  'invoiceCount',
  'customersCount',
  'winsAmount',
  'winsCount',
  'logQuantityChanges',
  'logPriceChanges',
  'logDeletedProductsSentCount',
  'logDeletedProductsSentAmount',
  'logDeletedProductsUnsentCount',
  'logDeletedTablesSentCount',
  'logDeletedTablesSentAmount',
  'logDeletedTablesUnsentCount',
  'logDeletedTablesPrebillingAmount',
] as const;

/** A measure of the catalog. */
export type StatsMeasure = (typeof STATS_MEASURES)[number];

/** Dimensions of the catalog. */
export const STATS_DIMENSIONS = [
  'day',
  'week',
  'month',
  'hour',
  'weekday',
  'timeSlot',
  'company',
  'place',
  'operator',
  'deliveryUser',
  'device',
  'documentType',
  'channel',
  'orderType',
  'room',
  'customer',
  'posTerminal',
  'paymentChannel',
  'paymentType',
  'specificPayment',
  'product',
  'category',
  'rootCategory',
  'department',
  'productType',
  'sentBy',
  'taxRate',
  'productKind',
  'tgmKind',
  'orderChannel',
  'invoicePaymentMethod',
  'invoiceType',
  'winProduct',
] as const;

/** A dimension of the catalog. */
export type StatsDimension = (typeof STATS_DIMENSIONS)[number];

/** Value of the dimension of the row that sums up what did not fit in `limit` rows. */
export const OTHERS = '__others__';

/** The dimensions that break the answer down by time and that a comparison aligns by position (the server answers `<dimension>Index`, `<dimension>A` and `<dimension>B`). */
export const CALENDAR_DIMENSIONS = ['day', 'week', 'month'] as const;

/** A calendar dimension: days, ISO weeks (the Monday) or months. */
export type CalendarDimension = (typeof CALENDAR_DIMENSIONS)[number];

/** One question of a request: measures broken down by up to two dimensions. */
export interface StatsQuery {
  /** Key of the answer in `results` (the page chooses it). */
  readonly id: string;
  /** 1 to 30 measures. */
  readonly measures: readonly StatsMeasure[];
  /** 0 to 2 dimensions. */
  readonly dimensions?: readonly StatsDimension[];
  /** Most rows (1 to 1000, 1000 by default): the rest is summed in the {@link OTHERS} row. */
  readonly limit?: number;
  /** Order of the rows (by time, or the first measure descending, when absent). */
  readonly sort?: { readonly measure: StatsMeasure; readonly direction: 'asc' | 'desc' };
}

/** Relative periods the server resolves per store (its time zone and opening), instead of the browser. */
export const SERVER_PERIODS = [
  'today',
  'yesterday',
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'previousMonth',
  'thisYear',
] as const;

/** A relative period of the request. */
export type ServerPeriod = (typeof SERVER_PERIODS)[number];

/** Filters on what is counted, beyond the period and the stores (request member `filters`). */
export interface StatsRequestFilters {
  /** 1 to 50 category ids: a line matches when any category of its path is among them (a category covers its subtree). */
  readonly categories?: readonly string[];
  /** 1 to 100 user ids, on the operator who made the sale. */
  readonly operators?: readonly string[];
  /** 1 to 50 customer ids (the advanced report): only the sales of those customers. */
  readonly customers?: readonly string[];
  /** 1 to 100 user ids, on the operator who sent the line to the kitchen. */
  readonly sentBy?: readonly string[];
  /** Only the lines of the products with a free price, or all the others. */
  readonly freeProduct?: 'only' | 'exclude';
  /** Only the lines of the tobaccos, games and monopoly (a category of those kinds in the path, or one of those product types). */
  readonly tgm?: true;
}

/** The filters every request of the section shares: a `period`, or `from` and `to` (never both). */
export interface StatsFilterBody {
  /** Relative period, resolved by the server. */
  readonly period?: ServerPeriod;
  /** First accounting day, `YYYY-MM-DD` (with `to`, without `period`). */
  readonly from?: string;
  /** Last accounting day (included), `YYYY-MM-DD`. */
  readonly to?: string;
  /** Hour of the first day the period starts at, `HH:MM`. */
  readonly fromTime?: string;
  /** Hour of the last day the period ends at (its minute included), `HH:MM`. */
  readonly toTime?: string;
  /** Stores to read, 1 to 1000 ids; absent means the whole perimeter of the user. */
  readonly places?: readonly string[];
  /** What is counted (a page that has its own filters sets them). */
  readonly filters?: StatsRequestFilters;
}

/** The body of `POST …/stats/query`. */
export interface StatsRequest extends StatsFilterBody {
  /** 1 to 10 questions. */
  readonly queries: readonly StatsQuery[];
}

/** How the day of a store starts. */
export interface StatsPlaceMeta {
  readonly id: string;
  /** Name of the store, `null` (or absent) when it has none. */
  readonly name?: string | null;
  /** Time zone of the store. */
  readonly timezone: string;
  /** Start of its accounting day, `HH:MM`. */
  readonly dayStart: string;
  /** Where the start comes from (the store, the group or the default). */
  readonly dayStartSource: string;
}

/** What the server says about how it read the data. */
export interface StatsMeta {
  /** Where the data came from (`raw`: the sales themselves). */
  readonly source: string;
  /** Time zone of the days of the answer (the first store's). */
  readonly timezone: string;
  /** Whether the elevated mode was on (the non fiscal sales were included). */
  readonly um: boolean;
  /** The stores read. */
  readonly places: readonly StatsPlaceMeta[];
  /** The instants read, `null` when nothing was. */
  readonly range: { readonly start: string; readonly end: string } | null;
  /** The accounting days resolved for the first store (also when `from` and `to` were sent). */
  readonly period: { readonly from: string; readonly to: string };
}

/** A row: the values of the dimensions (texts, `<dimension>Label` for names) and of the measures (numbers). */
export type StatsRow = Readonly<Record<string, string | number | boolean | null>>;

/** The answer to one query. */
export interface StatsResult {
  /** Rows, with the {@link OTHERS} row last when there are more than `limit`. */
  readonly rows: readonly StatsRow[];
  /** Totals of the measures over every row (the averages are recomputed, not summed). */
  readonly totals: Readonly<Record<string, number | null>>;
  /** Whether rows beyond `limit` were summed in the {@link OTHERS} row. */
  readonly truncated: boolean;
}

/** The `data` of the response. */
export interface StatsResponse {
  readonly meta: StatsMeta;
  /** The answers, by the `id` of the query. */
  readonly results: Readonly<Record<string, StatsResult>>;
}

/** File formats of the export (`POST …/stats/export`). */
export type StatsExportFormat = 'csv' | 'xlsx' | 'pdf';

/** Kinds of chart a section of the report can draw (in the PDF). */
export type StatsChartKind = 'line' | 'bar' | 'bar-horizontal' | 'pie' | 'heatmap';

/** The chart of a section: the measures it draws, over the dimensions of its query. */
export interface StatsReportChart {
  readonly kind: StatsChartKind;
  /** 1 to 6 measures of the query that are also columns of the section (exactly one for `pie` and `heatmap`). */
  readonly measures: readonly StatsMeasure[];
  /** Stacks the series of a `line` or `bar` chart. */
  readonly stacked?: boolean;
}

/** A column of a section: a dimension or a measure of its query, with the label the file shows. */
export interface StatsReportColumn {
  /**
   * A dimension or a measure of the query (not repeated in the section), a text field of the rows
   * (`productCode`, `productName`, with the `product` dimension) or, for a ratio, an identifier of
   * the page's choosing (`/^[a-z][A-Za-z0-9]{0,39}$/`, never one of those).
   */
  readonly key: string;
  /** Header of the column, 1 to 60 characters. */
  readonly label: string;
  /** Texts for the raw values of a dimension column (1 to 100 entries, key and text 1 to 80 characters). */
  readonly values?: Readonly<Record<string, string>>;
  /** Text of a null value of a dimension column ("Fuori fascia"), 1 to 80 characters. */
  readonly none?: string;
  /** Text of a non-null value of a dimension column that has no label (a deleted store, user, channel), 1 to 80 characters. */
  readonly unnamed?: string;
  /** A column computed as `numerator / denominator` (rounded to 2 decimals, empty when the denominator is 0). */
  readonly ratio?: { readonly numerator: StatsMeasure; readonly denominator: StatsMeasure };
  /** With `ratio`: the ratio is written as a percentage. */
  readonly percent?: true;
  /** A measure column that shows a dash when this measure is 0. */
  readonly emptyWhen?: StatsMeasure;
  /** A value gets " (parziale)" when `base` is below `whole`. */
  readonly partialWhen?: { readonly base: StatsMeasure; readonly whole: StatsMeasure };
}

/** A section of the report: a table (and optionally a chart) over one query of the request. */
export interface StatsReportSection {
  /** The `id` of one of the queries of the request (it may serve several sections). */
  readonly query: string;
  /** Title of the section, 1 to 120 characters. */
  readonly title: string;
  /** 1 to 20 columns. */
  readonly columns: readonly StatsReportColumn[];
  /** Whether the table ends with a totals row (the server defaults to `true`). */
  readonly totals?: boolean;
  readonly chart?: StatsReportChart;
}

/** What the export contains: the server recomputes the numbers, the client only describes the layout. */
export interface StatsReport {
  /** Title of the document, 1 to 120 characters. */
  readonly title: string;
  /** 1 to 10 sections. */
  readonly sections: readonly StatsReportSection[];
}

/** What a page hands to the export: the request it reads its data with, and the layout of the file. */
export interface StatsExportSource {
  /** The same body the page sends to `…/stats/query`. */
  readonly query: StatsRequest;
  readonly report: StatsReport;
}

/** The body of `POST …/stats/export`. */
export interface StatsExportRequest extends StatsExportSource {
  readonly format: StatsExportFormat;
}
