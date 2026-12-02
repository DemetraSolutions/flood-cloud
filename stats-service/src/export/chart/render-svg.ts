import { LineChart, BarChart, PieChart, HeatmapChart } from 'echarts/charts';
import { GridComponent, LegendComponent, VisualMapComponent } from 'echarts/components';
import { init, setPlatformAPI, use } from 'echarts/core';
import { LegacyGridContainLabel } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import type { ReportChart } from '../model.ts';
import { textWidth } from '../pdf/fonts.ts';
import { buildChartOption } from './options.ts';
import { PDF_CHART_THEME } from './theme.ts';

use([LineChart, BarChart, PieChart, HeatmapChart, GridComponent, LegendComponent, VisualMapComponent, LegacyGridContainLabel, SVGRenderer]);

/** Font size ECharts assumes when a CSS font string carries none. */
const DEFAULT_FONT_SIZE = 12;

/**
 * Measures a text for ECharts with the Helvetica metrics the PDF draws with, so the layout of the chart (axis labels, legend, the
 * room of the grid) matches the text as it ends up in the file.
 *
 * @param text The text.
 * @param font A CSS font shorthand as ECharts builds it (`bold 12px sans-serif`).
 * @returns The width in points (ECharts calls them pixels).
 */
export function measureChartText(text: string, font?: string): { width: number } {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font ?? '')?.[1] ?? DEFAULT_FONT_SIZE);
  const bold = /\bbold\b|\b[6-9]00\b/.test(font ?? '');
  return { width: textWidth(text, bold ? 'bold' : 'regular', size) };
}

setPlatformAPI({ measureText: measureChartText });

/**
 * Draws a chart to an SVG string with the server side rendering of ECharts, with the same option as the backoffice and the fixed
 * light theme. The instance is always disposed, also when the option is rejected or a format function throws.
 *
 * @param chart The chart to draw.
 * @param width Width of the drawing in points.
 * @param height Height of the drawing in points.
 * @returns A complete `<svg>` document.
 */
export function renderChartSvg(chart: ReportChart, width: number, height: number): string {
  const instance = init(null, null, { renderer: 'svg', ssr: true, width, height });
  try {
    instance.setOption(buildChartOption(chart, PDF_CHART_THEME));
    return instance.renderToSVGString();
  } finally {
    instance.dispose();
  }
}
