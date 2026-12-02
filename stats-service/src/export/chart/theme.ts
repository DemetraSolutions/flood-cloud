/** Colors and font a chart of the PDF draws with. */
export interface ChartTheme {
  /** Text color. */
  readonly text: string;
  /** Secondary text color (axis labels, legend). */
  readonly textMuted: string;
  /** Lines of the grid and axes. */
  readonly border: string;
  /** The gap between slices and between the cells of a heat map. */
  readonly surface: string;
  /** Color of the largest values of a heat map. */
  readonly heatHigh: string;
  /** Color of the smallest values of a heat map. */
  readonly heatLow: string;
  /** Series colors, in order. */
  readonly palette: readonly string[];
  /** Font family (the PDF draws every text in Helvetica whatever is asked). */
  readonly fontFamily: string;
}

/**
 * The fixed light theme of the PDF charts: the fallback colors of the backoffice chart theme, so a chart of the PDF looks like the
 * one of the page in the light theme.
 */
export const PDF_CHART_THEME: ChartTheme = {
  text: '#1a1f29',
  textMuted: '#4a5160',
  border: '#d9dde4',
  surface: '#ffffff',
  heatHigh: '#2457c5',
  heatLow: '#e3ebfb',
  fontFamily: 'Helvetica',
  palette: ['#2457c5', '#b8651b', '#2e7d4f', '#b03a8f', '#1f7f8a', '#a8452f'],
};
