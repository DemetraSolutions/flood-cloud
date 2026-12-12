import type { EChartsCoreOption } from 'echarts/core';
import { ChartData, ChartGuide, ChartKind, ChartSeries, ChartTheme } from './chart.types';

/** What {@link buildChartOption} needs besides the data. */
export interface ChartSpec {
  /** Kind of chart. */
  readonly kind: ChartKind;
  /** The data. */
  readonly data: ChartData;
  /** Stacks the series of a line or bar chart. */
  readonly stacked: boolean;
  /** The values are counts: the value axis has no tick between two whole numbers. */
  readonly wholeNumbers?: boolean;
  /** Formats a value for axes, tooltips and labels. */
  readonly format: (value: number) => string;
  /** Whether the chart animates (not when the user asks for reduced motion). */
  readonly animate: boolean;
  /** Colors of the current theme. */
  readonly theme: ChartTheme;
  /** Reference lines across the chart (thresholds, medians). */
  readonly guides?: readonly ChartGuide[];
  /** The heading of the tooltip of each category of a line or bar chart; the category when absent. */
  readonly titles?: readonly string[];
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

/**
 * A value with its sign, so that a change never depends on colour alone: "+" for a rise, the real
 * minus sign for a fall, nothing for zero.
 *
 * @param value The value.
 * @param format Writes the magnitude.
 */
export function signedText(value: number, format: (value: number) => string): string {
  return value > 0 ? `+${format(value)}` : value < 0 ? `−${format(-value)}` : format(0);
}

/** A bar of a waterfall: the range it covers, the value it stands for and whether it is a total. */
interface WaterfallStep {
  readonly low: number;
  readonly high: number;
  readonly value: number;
  readonly total: boolean;
}

/** Rounds away the float noise of adding amounts. */
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** The bars of a waterfall: the totals from 0, each change from the running total to the new one. */
function waterfallSteps(values: readonly (number | null)[]): WaterfallStep[] {
  let running = 0;
  return values.map((raw, index) => {
    const value = raw ?? 0;
    const total = index === 0 || index === values.length - 1;
    const from = total ? 0 : running;
    const to = total ? value : tidy(running + value);
    running = to;
    return { low: Math.min(from, to), high: Math.max(from, to), value, total };
  });
}

/**
 * A waterfall: stacked bars with invisible helpers. A bar that crosses zero is drawn in two pieces
 * (ECharts stacks the positive and the negative parts apart), so each piece has its own helper.
 * The text above each bar (and in the tooltip) is the signed change, the totals have none.
 */
function waterfall(spec: ChartSpec) {
  const [source] = spec.data.series;
  const steps = waterfallSteps(source?.values ?? []);
  const format = formatOf(spec, source);
  const text = (step: WaterfallStep | undefined) =>
    step === undefined ? '' : step.total ? format(step.value) : signedText(step.value, format);
  const color = (step: WaterfallStep) =>
    step.total
      ? spec.theme.palette[0]
      : step.value > 0
        ? spec.theme.good
        : step.value < 0
          ? spec.theme.bad
          : spec.theme.textMuted;
  const piece = (pick: (step: WaterfallStep) => number, visible: boolean) => ({
    type: 'bar',
    stack: 'waterfall',
    barMaxWidth: 40,
    silent: !visible,
    data: steps.map((step) =>
      visible ? { value: tidy(pick(step)), itemStyle: { color: color(step) } } : tidy(pick(step)),
    ),
    ...(visible ? {} : { itemStyle: { color: 'transparent' } }),
  });
  const rise = (step: WaterfallStep) => Math.max(step.high, 0) - Math.max(step.low, 0);
  const fall = (step: WaterfallStep) => Math.min(step.low, 0) - Math.min(step.high, 0);
  return {
    grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
    xAxis: {
      ...categoryAxis(spec, false),
      axisLabel: {
        ...axisText(spec.theme),
        interval: 0,
        // The names of the steps are long (a category, an effect): slanted, they never overlap.
        rotate: 30,
        width: 110,
        overflow: 'truncate' as const,
      },
    },
    yAxis: valueAxis(spec, format),
    series: [
      piece((step) => Math.max(step.low, 0), false),
      { ...piece(rise, true), name: source?.name ?? '' },
      piece((step) => Math.min(step.high, 0), false),
      piece(fall, true),
      {
        type: 'line',
        silent: true,
        // A point with no size, not `symbol: 'none'`: ECharts draws no label for a missing symbol.
        symbol: 'circle',
        symbolSize: 0,
        lineStyle: { opacity: 0 },
        data: steps.map((step) => step.high),
        // On a narrow chart the labels of many steps would overlap: the ones that do are hidden
        // (the tooltip and the data table still have every value).
        labelLayout: { hideOverlap: true },
        label: {
          show: true,
          position: 'top' as const,
          color: spec.theme.textMuted,
          fontFamily: spec.theme.fontFamily,
          formatter: (params: { dataIndex: number }) => text(steps[params.dataIndex]),
        },
      },
    ],
    tooltipFormatter: (params: { dataIndex: number }[]) => {
      const index = params[0]?.dataIndex ?? 0;
      return `<strong>${escapeHtml(spec.data.categories[index] ?? '')}</strong><br/>${escapeHtml(text(steps[index]))}`;
    },
  };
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
    // Horizontal bars may go below zero (a decline): the names stay at the edge, not on the zero line.
    axisLine: { onZero: !inverse, lineStyle: { color: spec.theme.border } },
    axisTick: { show: false },
  };
}

/** The text of a value of a series: its own format, or the one of the chart. */
function formatOf(spec: ChartSpec, series: ChartSeries | undefined): (value: number) => string {
  return series?.format ?? spec.format;
}

/** The axis of the values; on a narrow chart the labels that would overlap are left out. */
function valueAxis(spec: ChartSpec, format = spec.format) {
  return {
    type: 'value' as const,
    ...(spec.wholeNumbers ? { minInterval: 1 } : {}),
    axisLabel: {
      ...axisText(spec.theme),
      formatter: (value: number) => format(value),
      hideOverlap: true,
    },
    splitLine: { lineStyle: { color: spec.theme.border } },
  };
}

/** The value axis on the right of a chart with a series on a scale from 0 to 100. */
function secondaryAxis(spec: ChartSpec, format: (value: number) => string) {
  return { ...valueAxis(spec, format), min: 0, max: 100, splitLine: { show: false } };
}

/** The reference lines of a series, as the `markLine` ECharts draws them (none when it has none). */
function markLines(spec: ChartSpec, index: number) {
  const mine = (spec.guides ?? []).filter((guide) => (guide.series ?? 0) === index);
  if (mine.length === 0) {
    return {};
  }
  return {
    markLine: {
      silent: true,
      symbol: 'none',
      lineStyle: { type: 'dashed' as const, color: spec.theme.textMuted },
      label: { color: spec.theme.textMuted, fontFamily: spec.theme.fontFamily },
      data: mine.map((guide) => ({
        ...(guide.axis === 'x' ? { xAxis: guide.value } : { yAxis: guide.value }),
        label: { formatter: () => guide.label },
      })),
    },
  };
}

function cartesianSeries(spec: ChartSpec) {
  const area = spec.kind === 'area-100';
  return spec.data.series.map((series, index) => {
    const kind = spec.kind === 'line' || area || series.line === true ? 'line' : 'bar';
    return {
      type: kind,
      name: series.name,
      data: [...series.values],
      ...((spec.stacked || area) && series.line !== true ? { stack: 'total' } : {}),
      ...(area ? { areaStyle: {}, emphasis: { focus: 'series' as const } } : {}),
      ...(series.secondary === true ? { yAxisIndex: 1 } : {}),
      ...(series.tone === undefined
        ? {}
        : {
            itemStyle: { color: series.tone === 'good' ? spec.theme.good : spec.theme.bad },
            ...(kind === 'line'
              ? { lineStyle: { color: series.tone === 'good' ? spec.theme.good : spec.theme.bad } }
              : {}),
          }),
      ...(series.format === undefined
        ? {}
        : { tooltip: { valueFormatter: (value: unknown) => tooltipValue(value, series.format!) } }),
      ...markLines(spec, index),
      ...(kind === 'line'
        ? {
            symbol: 'circle',
            symbolSize: 6,
            showSymbol: spec.data.categories.length <= 31,
            ...(series.dashed === true && spec.kind === 'line'
              ? { lineStyle: { type: 'dashed' as const } }
              : {}),
          }
        : { barMaxWidth: 40 }),
      ...(series.labels === undefined
        ? {}
        : {
            label: {
              show: true,
              position: 'right' as const,
              color: spec.theme.textMuted,
              fontFamily: spec.theme.fontFamily,
              formatter: (params: { dataIndex: number }) => series.labels![params.dataIndex] ?? '',
            },
          }),
    };
  });
}

/** The tooltip of an `area-100` chart: each series with its share and the amount it stands for. */
function areaTooltip(spec: ChartSpec) {
  return (
    params: {
      seriesIndex: number;
      dataIndex: number;
      value: unknown;
      marker: string;
      axisValueLabel: string;
    }[],
  ) => {
    const lines = params.flatMap((param) => {
      const series = spec.data.series[param.seriesIndex];
      return typeof param.value !== 'number' || series === undefined
        ? []
        : [
            `${param.marker} ${escapeHtml(series.name)}: ${escapeHtml(spec.format(param.value))}` +
              (series.labels?.[param.dataIndex] === undefined
                ? ''
                : ` (${escapeHtml(series.labels[param.dataIndex]!)})`),
          ];
    });
    return [`<strong>${escapeHtml(params[0]?.axisValueLabel ?? '')}</strong>`, ...lines].join(
      '<br/>',
    );
  };
}

/**
 * The tooltip of a line or bar chart with a heading of its own for each category (the day with
 * its weekday) or notes after the values (the day of the reference): the heading, then each series
 * with its value and its note.
 */
function axisTooltip(spec: ChartSpec) {
  return (
    params: {
      seriesIndex: number;
      dataIndex: number;
      value: unknown;
      marker: string;
      axisValueLabel: string;
    }[],
  ) => {
    const first = params[0];
    const title =
      first === undefined ? '' : (spec.titles?.[first.dataIndex] ?? first.axisValueLabel);
    const lines = params.flatMap((param) => {
      const series = spec.data.series[param.seriesIndex];
      if (typeof param.value !== 'number' || series === undefined) {
        return [];
      }
      const note = series.notes?.[param.dataIndex] ?? null;
      const value = formatOf(spec, series)(param.value);
      return [
        `${param.marker} ${escapeHtml(series.name)}: ${escapeHtml(value)}` +
          (note === null ? '' : ` (${escapeHtml(note)})`),
      ];
    });
    return [`<strong>${escapeHtml(title)}</strong>`, ...lines].join('<br/>');
  };
}

function cartesian(spec: ChartSpec) {
  const horizontal = spec.kind === 'bar-horizontal';
  const area = spec.kind === 'area-100';
  const secondary = spec.data.series.find((series) => series.secondary === true);
  return {
    grid: {
      left: 8,
      right:
        secondary !== undefined ||
        (!area && spec.data.series.some((series) => series.labels !== undefined))
          ? 64
          : 16,
      top: spec.data.series.length > 1 ? 40 : 16,
      bottom: 8,
      containLabel: true,
    },
    xAxis: horizontal
      ? valueAxis(spec, formatOf(spec, spec.data.series[0]))
      : categoryAxis(spec, false),
    yAxis: horizontal
      ? categoryAxis(spec, true)
      : area
        ? { ...valueAxis(spec), min: 0, max: 1 }
        : secondary === undefined
          ? valueAxis(spec, formatOf(spec, spec.data.series[0]))
          : [
              valueAxis(spec, formatOf(spec, spec.data.series[0])),
              secondaryAxis(spec, formatOf(spec, secondary)),
            ],
    series: cartesianSeries(spec),
    ...(area
      ? { tooltipFormatter: areaTooltip(spec) }
      : spec.titles !== undefined || spec.data.series.some((series) => series.notes !== undefined)
        ? { tooltipFormatter: axisTooltip(spec) }
        : {}),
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
    tooltipFormatter: (params: { value: [number, number, number] }) => {
      const [column, row, value] = params.value;
      const series = spec.data.series[row];
      const text = series?.labels?.[column];
      const title =
        text === undefined || text === ''
          ? `${series?.name ?? ''} ${spec.data.categories[column] ?? ''}`.trim()
          : text;
      return `<strong>${escapeHtml(title)}</strong><br/>${escapeHtml(spec.format(value))}`;
    },
  };
}

/** Escapes a text that goes in the HTML of a tooltip (names come from the data of the group). */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * A scatter chart: the first series is the position on the horizontal axis, the second the one on
 * the vertical axis, the categories name the points and the labels of the second series say more
 * of each in its tooltip.
 */
function scatter(spec: ChartSpec) {
  const [horizontal, vertical] = spec.data.series;
  const formatX = formatOf(spec, horizontal);
  const formatY = formatOf(spec, vertical);
  const points = spec.data.categories.flatMap((name, index) => {
    const x = horizontal?.values[index] ?? null;
    const y = vertical?.values[index] ?? null;
    return x === null || y === null
      ? []
      : [{ name, value: [x, y], detail: vertical?.labels?.[index] }];
  });
  const axis = (
    series: ChartSeries | undefined,
    format: (value: number) => string,
    gap: number,
  ) => ({
    ...valueAxis(spec, format),
    name: series?.name ?? '',
    nameLocation: 'middle' as const,
    nameGap: gap,
    nameTextStyle: axisText(spec.theme),
    scale: true,
  });
  return {
    grid: { left: 8, right: 24, top: 16, bottom: 32, containLabel: true },
    xAxis: axis(horizontal, formatX, 32),
    yAxis: axis(vertical, formatY, 56),
    series: [
      {
        type: 'scatter',
        name: vertical?.name ?? '',
        data: points,
        symbolSize: 9,
        ...markLines(spec, 0),
      },
    ],
    tooltipFormatter: (params: { name: string; value: [number, number]; dataIndex: number }) => {
      const detail = points[params.dataIndex]?.detail;
      return [
        `<strong>${escapeHtml(params.name)}</strong>`,
        `${escapeHtml(horizontal?.name ?? '')}: ${escapeHtml(formatX(params.value[0]))}`,
        `${escapeHtml(vertical?.name ?? '')}: ${escapeHtml(formatY(params.value[1]))}`,
        ...(detail === undefined ? [] : [escapeHtml(detail)]),
      ].join('<br/>');
    },
  };
}

interface TreemapNode {
  name: string;
  value: number;
  label: { formatter: () => string };
  children?: TreemapNode[];
}

/**
 * A treemap: each category is a rectangle sized by its value, inside the one its `parents` entry
 * names (-1 for the first level), with the text of its label.
 */
function treemap(spec: ChartSpec) {
  const [series] = spec.data.series;
  const nodes: TreemapNode[] = spec.data.categories.map((name, index) => ({
    name,
    value: series?.values[index] ?? 0,
    label: { formatter: () => series?.labels?.[index] ?? name },
  }));
  const roots: TreemapNode[] = [];
  nodes.forEach((node, index) => {
    const parent = series?.parents?.[index] ?? -1;
    if (parent < 0) {
      roots.push(node);
    } else {
      (nodes[parent]!.children ??= []).push(node);
    }
  });
  return {
    series: [
      {
        type: 'treemap',
        data: roots,
        leafDepth: 1,
        roam: false,
        width: '100%',
        height: '100%',
        breadcrumb: { show: true },
        label: { color: spec.theme.text, fontFamily: spec.theme.fontFamily },
        itemStyle: { borderColor: spec.theme.surface, borderWidth: 1, gapWidth: 1 },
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
  const { tooltipFormatter, ...byKind } = {
    heatmap,
    scatter,
    treemap,
    waterfall,
    line: cartesian,
    'area-100': cartesian,
    bar: cartesian,
    'bar-horizontal': cartesian,
  }[spec.kind](spec) as { tooltipFormatter?: (params: never) => string };
  const itemTooltip = spec.kind === 'heatmap' || spec.kind === 'scatter' || spec.kind === 'treemap';
  const legend = !itemTooltip && spec.data.series.length > 1;
  return {
    animation: spec.animate,
    color: [...theme.palette],
    backgroundColor: 'transparent',
    textStyle: { color: theme.text, fontFamily: theme.fontFamily },
    tooltip: {
      trigger: itemTooltip ? 'item' : 'axis',
      ...(tooltipFormatter === undefined ? {} : { formatter: tooltipFormatter }),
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
