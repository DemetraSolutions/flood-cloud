/**
 * The kinds of chart {@link Chart} draws. `area-100` is a stacked area whose series are shares
 * (fractions, 1 being 100%) that add up to 1 in each category: a gap (`null`) in every series is
 * a category with nothing to share. A `waterfall` has one series: the first value is the starting
 * total, the last the ending total and the ones between are signed changes, so that each change
 * floats from the running total to the new one.
 */
export type ChartKind =
  'line' | 'bar' | 'bar-horizontal' | 'area-100' | 'heatmap' | 'treemap' | 'scatter' | 'waterfall';

/** One series of a chart: a name and one value per category (`null` where there is none). */
export interface ChartSeries {
  /** Name of the series (already translated), shown in the legend, tooltip and data table. */
  readonly name: string;
  /** Values, aligned with the categories of the chart. */
  readonly values: readonly (number | null)[];
  /** The series is drawn with a dashed line (a line chart): a reference to compare the others with. Its name says what it is, so the style is never the only cue. */
  readonly dashed?: true;
  /**
   * A text for each category, aligned with the categories: next to each bar of a horizontal bar
   * chart (its share of the total), in the tooltip of a point of a scatter chart (its details) and
   * as the text of a rectangle of a treemap. In an `area-100` chart it is the amount each share
   * stands for (tooltip and data table); in a heat map it is the text of the tooltip of each
   * column of the series (an empty text falls back to the names of the row and the column).
   */
  readonly labels?: readonly string[];
  /**
   * A text after the value of each category in the tooltip of a line or bar chart, aligned with
   * the categories (the day of the reference a value is from); none where `null`.
   */
  readonly notes?: readonly (string | null)[];
  /** In a bar chart, the series is drawn as a line (the cumulative line of a Pareto chart). */
  readonly line?: true;
  /** The series is read on a second value axis, on the right, from 0 to 100 (percentages). */
  readonly secondary?: true;
  /** Formats the values of this series (axis, tooltip, data table) instead of the format of the chart. */
  readonly format?: (value: number) => string;
  /** Draws the series in the color of a good or a bad change (growth, decline) instead of the palette; the name says it too. */
  readonly tone?: 'good' | 'bad';
  /** Treemap: for each category, the index of the category that contains it, -1 for the ones on the first level. */
  readonly parents?: readonly number[];
}

/** A reference line across a chart (a threshold, a median): its position on an axis and what it is. */
export interface ChartGuide {
  /** The axis the line is perpendicular to: `x` is a vertical line. */
  readonly axis: 'x' | 'y';
  /** Where it is, in the units of the series it is attached to. */
  readonly value: number;
  /** Text next to the line (already translated). */
  readonly label: string;
  /** Index of the series the line belongs to (and so of the axis it is read on), the first by default. */
  readonly series?: number;
}

/**
 * The data of a chart, ready to draw: no domain knowledge here. A `heatmap` puts the categories on
 * the horizontal axis and one row per series.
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
  /** Background of tooltips and the gap between heat map cells. */
  readonly surface: string;
  /** Color of the largest values of a heat map. */
  readonly heatHigh: string;
  /** Color of the smallest values of a heat map. */
  readonly heatLow: string;
  /** Color of a good change (a growth). */
  readonly good: string;
  /** Color of a bad change (a decline). */
  readonly bad: string;
  /** Series colors, in order. */
  readonly palette: readonly string[];
  /** Font of the interface. */
  readonly fontFamily: string;
}
