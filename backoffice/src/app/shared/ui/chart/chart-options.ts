import type { EChartsCoreOption } from 'echarts/core';
import { ChartData, ChartKind, ChartTheme } from './chart.types';

/** What {@link buildChartOption} needs besides the data. */
export interface ChartSpec {
  /** Kind of chart. */
  readonly kind: ChartKind;
  /** The data. */
  readonly data: ChartData;
  /** Stacks the series of a line or bar chart. */
  readonly stacked: boolean;
  /** Formats a value for axes, tooltips and labels. */
  readonly format: (value: number) => string;
  /** Whether the chart animates (not when the user asks for reduced motion). */
  readonly animate: boolean;
  /** Colors of the current theme. */
  readonly theme: ChartTheme;
}

/** Largest value of the series (0 when there is none), for the scale of a heat map. */
function maxValue(data: ChartData): number {
  return Math.max(0, ...data.series.flatMap((series) => series.values.map((v) => v ?? 0)));
}

/** The cells `[column, row, value]` of a heat map: one row per series, no cell where there is no value. */
function heatCells(data: ChartData): [number, number, number][] {
  return data.series.flatMap((series, row) =>
    series.values.flatMap((value, column): [number, number, number][] =>
      value === null ? [] : [[column, row, value]],
    ),
  );
}

/** A value of a tooltip as text: a number, or the third element of a heat map cell `[column, row, value]`. */
function tooltipValue(value: unknown, format: (value: number) => string): string {
  const number = Array.isArray(value) ? (value as unknown[])[2] : value;
  return typeof number === 'number' ? format(number) : String(number);
}

function axisText(theme: ChartTheme) {
  return { color: theme.textMuted, fontFamily: theme.fontFamily };
}

function categoryAxis(spec: ChartSpec, inverse: boolean) {
  return {
    type: 'category' as const,
    data: [...spec.data.categories],
    inverse,
    axisLabel: axisText(spec.theme),
    axisLine: { lineStyle: { color: spec.theme.border } },
    axisTick: { show: false },
  };
}

function valueAxis(spec: ChartSpec) {
  return {
    type: 'value' as const,
    axisLabel: { ...axisText(spec.theme), formatter: (value: number) => spec.format(value) },
    splitLine: { lineStyle: { color: spec.theme.border } },
  };
}

function cartesianSeries(spec: ChartSpec) {
  const kind = spec.kind === 'line' ? 'line' : 'bar';
  return spec.data.series.map((series) => ({
    type: kind,
    name: series.name,
    data: [...series.values],
    ...(spec.stacked ? { stack: 'total' } : {}),
    ...(kind === 'line'
      ? { symbol: 'circle', symbolSize: 6, showSymbol: spec.data.categories.length <= 31 }
      : { barMaxWidth: 40 }),
  }));
}

function cartesian(spec: ChartSpec) {
  const horizontal = spec.kind === 'bar-horizontal';
  return {
    grid: {
      left: 8,
      right: 16,
      top: spec.data.series.length > 1 ? 40 : 16,
      bottom: 8,
      containLabel: true,
    },
    xAxis: horizontal ? valueAxis(spec) : categoryAxis(spec, false),
    yAxis: horizontal ? categoryAxis(spec, true) : valueAxis(spec),
    series: cartesianSeries(spec),
  };
}

function pie(spec: ChartSpec) {
  const values = spec.data.series[0]?.values ?? [];
  return {
    series: [
      {
        type: 'pie',
        radius: ['45%', '70%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: spec.theme.surface, borderWidth: 2 },
        label: { color: spec.theme.text, fontFamily: spec.theme.fontFamily },
        data: spec.data.categories.map((name, index) => ({ name, value: values[index] ?? 0 })),
      },
    ],
  };
}

function heatmap(spec: ChartSpec) {
  return {
    grid: { left: 8, right: 16, top: 16, bottom: 56, containLabel: true },
    xAxis: { ...categoryAxis(spec, false), splitArea: { show: true } },
    yAxis: {
      type: 'category' as const,
      data: spec.data.series.map((series) => series.name),
      inverse: true,
      axisLabel: axisText(spec.theme),
      axisLine: { lineStyle: { color: spec.theme.border } },
      axisTick: { show: false },
    },
    visualMap: {
      min: 0,
      max: maxValue(spec.data),
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 8,
      text: [spec.format(maxValue(spec.data)), spec.format(0)],
      textStyle: axisText(spec.theme),
      inRange: { color: [spec.theme.heatLow, spec.theme.heatHigh] },
    },
    series: [
      {
        type: 'heatmap',
        data: heatCells(spec.data),
        itemStyle: { borderColor: spec.theme.surface, borderWidth: 1 },
      },
    ],
  };
}

/**
 * The ECharts option for a chart: a pure function of the spec, so the drawing can be checked
 * without a chart library. Colors come from the theme and every text from the data and the format
 * given (the library escapes the names and values it puts in its tooltips).
 *
 * @param spec Kind, data, colors and formatting.
 */
export function buildChartOption(spec: ChartSpec): EChartsCoreOption {
  const { theme } = spec;
  const byKind =
    spec.kind === 'pie' ? pie(spec) : spec.kind === 'heatmap' ? heatmap(spec) : cartesian(spec);
  const legend = spec.kind === 'pie' || (spec.kind !== 'heatmap' && spec.data.series.length > 1);
  return {
    animation: spec.animate,
    color: [...theme.palette],
    backgroundColor: 'transparent',
    textStyle: { color: theme.text, fontFamily: theme.fontFamily },
    tooltip: {
      trigger: spec.kind === 'pie' || spec.kind === 'heatmap' ? 'item' : 'axis',
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      valueFormatter: (value: unknown) => tooltipValue(value, spec.format),
    },
    ...(legend
      ? {
          legend: {
            type: 'scroll',
            top: 0,
            textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily },
          },
        }
      : {}),
    ...byKind,
  };
}
