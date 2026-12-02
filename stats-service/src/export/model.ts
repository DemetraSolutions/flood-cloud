/**
 * The report an export renders, after the queries ran and every value was formatted: the one contract between the builder of the
 * report and the writers of the three formats (CSV, XLSX, PDF). A writer never reads the request, the catalog or the database.
 */

/** How a cell holds its value: text, an amount of money (2 decimals), a count (integer) or a quantity (up to 3 decimals). */
export type CellKind = 'text' | 'amount' | 'count' | 'quantity';

/** The kinds of chart an export draws (the same ones as the backoffice). */
export type ReportChartKind = 'line' | 'bar' | 'bar-horizontal' | 'pie' | 'heatmap';

/** One cell of a table. */
export interface ReportCell {
  /** The value as shown, formatted in the language of the report (`''` for an empty cell). */
  readonly text: string;
  /** The number of a numeric cell, `null` for a text cell or a missing number. */
  readonly value: number | null;
  readonly kind: CellKind;
}

/** One column of a table. */
export interface ReportColumn {
  /** Header, as the client gave it. */
  readonly label: string;
  /** Kind of the values of the column (`text` for a dimension). */
  readonly kind: CellKind;
}

/** One series of a chart. */
export interface ReportChartSeries {
  /** Name of the series: the label of its measure column. */
  readonly name: string;
  /** One value per category, `null` where there is none. */
  readonly values: readonly (number | null)[];
}

/**
 * The data of a chart, ready to draw. `line`, `bar` and `bar-horizontal` put the categories on the category axis and draw every
 * series; `pie` takes its slices from the categories and the values of the first (only) series; `heatmap` puts the categories on the
 * horizontal axis and one row per series.
 */
export interface ReportChart {
  readonly kind: ReportChartKind;
  /** Labels of the categories, already formatted. */
  readonly categories: readonly string[];
  readonly series: readonly ReportChartSeries[];
  /** Stacks the series of a line or bar chart. */
  readonly stacked: boolean;
  /** The kind of the values of the chart (the kind of its first measure): what {@link ReportChart.format} writes. */
  readonly valueKind: Exclude<CellKind, 'text'>;
  /** Formats a value of the chart (axis labels, the scale of a heat map) as the cells of its measure. */
  readonly format: (value: number) => string;
}

/** One section: a title, a table and, when asked, a chart drawn above the table. */
export interface ReportSection {
  readonly title: string;
  readonly columns: readonly ReportColumn[];
  /** The rows, one cell per column. */
  readonly rows: ReadonlyArray<readonly ReportCell[]>;
  /** The totals row (the first text cell says "Total"), `null` when not asked for. */
  readonly totals: readonly ReportCell[] | null;
  /** A note for the reader, `null` when there is none (the rows beyond the limit are summed in the "Others" row). */
  readonly note: string | null;
  readonly chart: ReportChart | null;
}

/** One line of the header of the report: what was read (period, hours, places, modality UM, time zone). */
export interface ReportHeaderLine {
  readonly label: string;
  readonly value: string;
}

/** A whole report. */
export interface ReportDocument {
  /** Two-letter language of the texts and of the number format. */
  readonly lang: string;
  readonly title: string;
  readonly header: readonly ReportHeaderLine[];
  /** "Generated on …" in the time zone of the report, already formatted. */
  readonly generated: string;
  /** The footer of a page of the PDF ("Page 2 of 5"). */
  readonly pageLabel: (page: number, pages: number) => string;
  readonly sections: readonly ReportSection[];
}

/** Largest file an export writes, in bytes: below the cap of the backend on an answer of the service (16 MB). */
export const MAX_EXPORT_BYTES = 15 * 1024 * 1024;

/** Most pages of a PDF export. */
export const MAX_PDF_PAGES = 300;

/** The file would pass {@link MAX_EXPORT_BYTES} or {@link MAX_PDF_PAGES}: the route answers `503 STATS_TOO_HEAVY`. */
export class ExportTooLargeError extends Error {
  constructor() {
    super('The export is too large');
    this.name = 'ExportTooLargeError';
  }
}
