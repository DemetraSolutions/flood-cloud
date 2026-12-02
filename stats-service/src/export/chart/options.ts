import type { EChartsCoreOption } from 'echarts/core';
import type { ReportChart } from '../model.ts';
import type { ChartTheme } from './theme.ts';

/** Largest value of the series (0 when there is none), for the scale of a heat map. */
function maxValue(chart: ReportChart): number {
  return Math.max(0, ...chart.series.flatMap((series) => series.values.map((v) => v ?? 0)));
}

/** The cells `[column, row, value]` of a heat map: one row per series, no cell where there is no value. */
function heatCells(chart: ReportChart): [number, number, number][] {
  return chart.series.flatMap((series, row) =>
    series.values.flatMap((value, column): [number, number, number][] =>
      value === null ? [] : [[column, row, value]],
    ),
  );
}

function axisText(theme: ChartTheme) {
  return { color: theme.textMuted, fontFamily: theme.fontFamily };
}

function categoryAxis(chart: ReportChart, theme: ChartTheme, inverse: boolean) {
  return {
    type: 'category' as const,
    data: [...chart.categories],
    inverse,
    axisLabel: axisText(theme),
    axisLine: { lineStyle: { color: theme.border } },
    axisTick: { show: false },
  };
}

function valueAxis(chart: ReportChart, theme: ChartTheme) {
  return {
    type: 'value' as const,
    axisLabel: { ...axisText(theme), formatter: (value: number) => chart.format(value) },
    splitLine: { lineStyle: { color: theme.border } },
  };
}

function cartesianSeries(chart: ReportChart) {
  const kind = chart.kind === 'line' ? 'line' : 'bar';
  return chart.series.map((series) => ({
    type: kind,
    name: series.name,
    data: [...series.values],
    ...(chart.stacked ? { stack: 'total' } : {}),
    ...(kind === 'line'
      ? { symbol: 'circle', symbolSize: 6, showSymbol: chart.categories.length <= 31 }
      : { barMaxWidth: 40 }),
  }));
}

function cartesian(chart: ReportChart, theme: ChartTheme) {
  const horizontal = chart.kind === 'bar-horizontal';
  return {
    grid: { left: 8, right: 16, top: chart.series.length > 1 ? 40 : 16, bottom: 8, containLabel: true },
    xAxis: horizontal ? valueAxis(chart, theme) : categoryAxis(chart, theme, false),
    yAxis: horizontal ? categoryAxis(chart, theme, true) : valueAxis(chart, theme),
    series: cartesianSeries(chart),
  };
}

function pie(chart: ReportChart, theme: ChartTheme) {
  const values = chart.series[0]?.values ?? [];
  return {
    series: [
      {
        type: 'pie',
        radius: ['45%', '70%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: theme.surface, borderWidth: 2 },
        label: { color: theme.text, fontFamily: theme.fontFamily },
        data: chart.categories.map((name, index) => ({ name, value: values[index] ?? 0 })),
      },
    ],
  };
}

function heatmap(chart: ReportChart, theme: ChartTheme) {
  const max = maxValue(chart);
  return {
    grid: { left: 8, right: 16, top: 16, bottom: 56, containLabel: true },
    xAxis: { ...categoryAxis(chart, theme, false), splitArea: { show: true } },
    yAxis: {
      type: 'category' as const,
      data: chart.series.map((series) => series.name),
      inverse: true,
      axisLabel: axisText(theme),
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
    },
    visualMap: {
      min: 0,
      max,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 8,
      text: [chart.format(max), chart.format(0)],
      textStyle: axisText(theme),
      inRange: { color: [theme.heatLow, theme.heatHigh] },
    },
    series: [
      {
        type: 'heatmap',
        data: heatCells(chart),
        itemStyle: { borderColor: theme.surface, borderWidth: 1 },
      },
    ],
  };
}

/**
 * The ECharts option for a chart of the PDF: the same structure and values as the backoffice builder (grid, axes, palette, legend
 * when there are several series or a pie), without what only matters on a screen (tooltip, animation, a scrolling legend).
 *
 * @param chart Kind, data and number format of the chart.
 * @param theme Colors and font.
 * @returns The option to give to `setOption`.
 */
export function buildChartOption(chart: ReportChart, theme: ChartTheme): EChartsCoreOption {
  const byKind =
    chart.kind === 'pie' ? pie(chart, theme) : chart.kind === 'heatmap' ? heatmap(chart, theme) : cartesian(chart, theme);
  const legend = chart.kind === 'pie' || (chart.kind !== 'heatmap' && chart.series.length > 1);
  return {
    animation: false,
    color: [...theme.palette],
    backgroundColor: 'transparent',
    textStyle: { color: theme.text, fontFamily: theme.fontFamily },
    ...(legend ? { legend: { top: 0, textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily } } } : {}),
    ...byKind,
  };
}
