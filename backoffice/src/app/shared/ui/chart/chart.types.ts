/** The kinds of chart {@link Chart} draws. */
export type ChartKind = 'line' | 'bar' | 'bar-horizontal' | 'pie' | 'heatmap';

/** One series of a chart: a name and one value per category (`null` where there is none). */
export interface ChartSeries {
  /** Name of the series (already translated), shown in the legend, tooltip and data table. */
  readonly name: string;
  /** Values, aligned with the categories of the chart. */
  readonly values: readonly (number | null)[];
}

/**
 * The data of a chart, ready to draw: no domain knowledge here. A `pie` takes its slices from the
 * categories and the values of the first series; a `heatmap` puts the categories on the horizontal
 * axis and one row per series.
 */
export interface ChartData {
  /** Labels of the categories (already translated and formatted). */
  readonly categories: readonly string[];
  /** The series. */
  readonly series: readonly ChartSeries[];
}

/** Colors a chart draws with, resolved from the design tokens of the current theme. */
export interface ChartTheme {
  /** Text color. */
  readonly text: string;
  /** Secondary text color (axis labels, legend). */
  readonly textMuted: string;
  /** Lines of the grid and axes. */
  readonly border: string;
  /** Background of tooltips and the gap between slices. */
  readonly surface: string;
  /** Color of the largest values of a heat map. */
  readonly heatHigh: string;
  /** Color of the smallest values of a heat map. */
  readonly heatLow: string;
  /** Series colors, in order. */
  readonly palette: readonly string[];
  /** Font of the interface. */
  readonly fontFamily: string;
}
