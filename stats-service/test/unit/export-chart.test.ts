import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildChartOption } from '../../src/export/chart/options.ts';
import { measureChartText, renderChartSvg } from '../../src/export/chart/render-svg.ts';
import { PDF_CHART_THEME } from '../../src/export/chart/theme.ts';
import type { ReportChart, ReportChartKind } from '../../src/export/model.ts';
import { textWidth } from '../../src/export/pdf/fonts.ts';

const format = (value: number): string => `${value.toFixed(2)} EUR`;
const categories = ['A', 'B', 'C', 'D'];

function chart(kind: ReportChartKind, series: ReportChart['series'], extra: Partial<ReportChart> = {}): ReportChart {
  return { kind, categories, series, stacked: false, valueKind: 'amount', format, ...extra };
}

const one = [{ name: 'Revenue', values: [10, 20, null, 40] }];
const two = [...one, { name: 'Refunds', values: [1, 2, 3, 4] }];

type Option = Record<string, unknown> & { series: Record<string, unknown>[] };
const optionOf = (c: ReportChart): Option => buildChartOption(c, PDF_CHART_THEME) as Option;

describe('buildChartOption', () => {
  it('sets what every chart shares: no animation, the palette, a transparent background and no tooltip', () => {
    const option = optionOf(chart('line', one));
    assert.equal(option['animation'], false);
    assert.deepEqual(option['color'], [...PDF_CHART_THEME.palette]);
    assert.equal(option['backgroundColor'], 'transparent');
    assert.equal('tooltip' in option, false);
    assert.equal('legend' in option, false);
  });

  it('draws a line chart with a legend only for several series and room for it', () => {
    const single = optionOf(chart('line', one));
    assert.deepEqual((single['grid'] as { top: number }).top, 16);
    assert.equal(single.series[0]?.['type'], 'line');
    assert.equal(single.series[0]?.['showSymbol'], true);
    assert.equal('stack' in (single.series[0] ?? {}), false);
    const multi = optionOf(chart('line', two, { stacked: true }));
    assert.deepEqual((multi['grid'] as { top: number }).top, 40);
    assert.equal((multi['legend'] as { type?: string }).type, undefined);
    assert.equal(multi.series[1]?.['stack'], 'total');
    const long = optionOf(chart('line', one, { categories: Array.from({ length: 32 }, (_, i) => String(i)) }));
    assert.equal(long.series[0]?.['showSymbol'], false);
  });

  it('formats the value axis with the format of the chart and keeps the category axis plain', () => {
    const option = optionOf(chart('bar', one));
    const yAxis = option['yAxis'] as { type: string; axisLabel: { formatter: (v: number) => string } };
    assert.equal(yAxis.type, 'value');
    assert.equal(yAxis.axisLabel.formatter(5), '5.00 EUR');
    assert.deepEqual((option['xAxis'] as { data: string[]; inverse: boolean }).data, categories);
    assert.equal((option['xAxis'] as { inverse: boolean }).inverse, false);
    assert.equal(option.series[0]?.['barMaxWidth'], 40);
  });

  it('swaps the axes of a horizontal bar chart', () => {
    const option = optionOf(chart('bar-horizontal', one));
    assert.equal((option['xAxis'] as { type: string }).type, 'value');
    assert.equal((option['yAxis'] as { type: string; inverse: boolean }).type, 'category');
    assert.equal((option['yAxis'] as { inverse: boolean }).inverse, true);
    assert.equal(option.series[0]?.['type'], 'bar');
  });

  it('draws a pie from the first series, a missing value as zero, always with a legend', () => {
    const option = optionOf(chart('pie', one));
    assert.ok('legend' in option);
    assert.deepEqual((option.series[0]?.['data'] as unknown[]), [
      { name: 'A', value: 10 },
      { name: 'B', value: 20 },
      { name: 'C', value: 0 },
      { name: 'D', value: 40 },
    ]);
    assert.deepEqual(optionOf(chart('pie', []))['series'], [
      { type: 'pie', radius: ['45%', '70%'], avoidLabelOverlap: true, itemStyle: { borderColor: '#ffffff', borderWidth: 2 }, label: { color: '#1a1f29', fontFamily: 'Helvetica' }, data: categories.map((name) => ({ name, value: 0 })) },
    ]);
  });

  it('draws a heat map with a row per series, the largest value as scale and no legend', () => {
    const option = optionOf(chart('heatmap', two));
    assert.equal('legend' in option, false);
    assert.deepEqual((option['yAxis'] as { data: string[] }).data, ['Revenue', 'Refunds']);
    assert.deepEqual((option['visualMap'] as { max: number; text: string[] }).text, ['40.00 EUR', '0.00 EUR']);
    const data = option.series[0]?.['data'] as number[][];
    assert.equal(data.length, 7);
    assert.deepEqual(data[0], [0, 0, 10]);
    assert.equal(data.some((cell) => cell[0] === 2 && cell[1] === 0), false);
    assert.equal((optionOf(chart('heatmap', []))['visualMap'] as { max: number }).max, 0);
  });
});

describe('measureChartText', () => {
  it('measures with the Helvetica metrics of the PDF, by the size and weight of the CSS font', () => {
    assert.equal(measureChartText('Hello', '12px sans-serif').width, textWidth('Hello', 'regular', 12));
    assert.equal(measureChartText('Hello', 'bold 14.5px Arial').width, textWidth('Hello', 'bold', 14.5));
    assert.equal(measureChartText('Hello', '700 10px Arial').width, textWidth('Hello', 'bold', 10));
    assert.equal(measureChartText('Hello').width, textWidth('Hello', 'regular', 12));
    assert.equal(measureChartText('Hello', 'italic sans-serif').width, textWidth('Hello', 'regular', 12));
  });
});

describe('renderChartSvg', () => {
  const kinds: [ReportChartKind, ReportChart['series']][] = [
    ['line', two],
    ['bar', one],
    ['bar-horizontal', two],
    ['pie', one],
    ['heatmap', two],
  ];

  for (const [kind, series] of kinds) {
    it(`renders a ${kind} chart as an SVG with paths and text`, () => {
      const svg = renderChartSvg(chart(kind, series), 523, 220);
      assert.match(svg, /^<svg width="523" height="220"/);
      assert.match(svg, /viewBox="0 0 523 220"/);
      assert.ok(svg.includes('<path'), 'paths');
      assert.ok(svg.includes('<text'), 'text');
      assert.ok(svg.includes('font-family:Helvetica'), 'font');
    });
  }

  it('uses the number format for the axis, the palette for the series and the theme for the text', () => {
    const svg = renderChartSvg(chart('line', two), 523, 220);
    assert.ok(svg.includes('EUR</text>'));
    assert.ok(svg.includes('#2457c5'));
    assert.ok(svg.includes('#b8651b'));
    assert.ok(svg.includes('fill="#4a5160"'));
  });

  it('draws the legend only when there are several series', () => {
    assert.equal(renderChartSvg(chart('line', one), 523, 220).includes('ecmeta_ssr_type="legend"'), false);
    assert.equal(renderChartSvg(chart('line', two), 523, 220).includes('ecmeta_ssr_type="legend"'), true);
  });

  it('lays the chart out with the metrics of the PDF: the width of the axis labels takes the room of the grid', () => {
    const narrow = renderChartSvg(chart('bar', one, { format: (v) => String(v) }), 523, 220);
    const wide = renderChartSvg(chart('bar', one, { format: (v) => `${v}${'0'.repeat(8)}` }), 523, 220);
    const gridLeft = (svg: string): number => Number(/<path d="M(\d+(?:\.\d+)?) [\d.]+L/.exec(svg)?.[1]);
    assert.ok(gridLeft(wide) > gridLeft(narrow) + 40);
  });

  it('is deterministic (but for the ids) and can be called again after an error', () => {
    const c = chart('line', two);
    const normalized = (svg: string): string => svg.replace(/<style[\s\S]*<\/style>/, '').replace(/ class="[^"]*"/g, '').replace(/zr\d+/g, 'zr');
    assert.equal(normalized(renderChartSvg(c, 400, 200)), normalized(renderChartSvg(c, 400, 200)));
    const broken = chart('line', two, {
      format: () => {
        throw new Error('format failed');
      },
    });
    assert.throws(() => renderChartSvg(broken, 400, 200), /format failed/);
    assert.ok(renderChartSvg(c, 400, 200).includes('<svg'));
  });
});
