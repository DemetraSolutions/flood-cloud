import { buildChartOption, ChartSpec, signedText } from './chart-options';
import { ChartTheme } from './chart.types';

const theme: ChartTheme = {
  text: '#111111',
  textMuted: '#555555',
  border: '#dddddd',
  surface: '#ffffff',
  heatHigh: '#0000ff',
  heatLow: '#ccccff',
  good: '#00aa00',
  bad: '#aa0000',
  palette: ['#a', '#b', '#c'],
  fontFamily: 'Test Sans',
};

const format = (value: number) => `€${value}`;

function spec(overrides: Partial<ChartSpec> = {}): ChartSpec {
  return {
    kind: 'line',
    data: { categories: ['Mon', 'Tue'], series: [{ name: 'Sales', values: [1, 2] }] },
    stacked: false,
    format,
    animate: true,
    theme,
    ...overrides,
  };
}

/** The option as a loose record, to read the nested parts without casts everywhere. */
function build(overrides: Partial<ChartSpec> = {}): Record<string, any> {
  return buildChartOption(spec(overrides)) as Record<string, any>;
}

describe('buildChartOption', () => {
  it('sets the base options from the theme', () => {
    const option = build();
    expect(option['animation']).toBe(true);
    expect(option['color']).toEqual(['#a', '#b', '#c']);
    expect(option['backgroundColor']).toBe('transparent');
    expect(option['textStyle']).toEqual({ color: '#111111', fontFamily: 'Test Sans' });
    expect(option['tooltip']).toMatchObject({
      confine: true,
      backgroundColor: '#ffffff',
      borderColor: '#dddddd',
    });
  });

  it('turns the animation off when asked', () => {
    expect(build({ animate: false })['animation']).toBe(false);
  });

  describe('line', () => {
    it('draws a category axis and a value axis with the formatter', () => {
      const option = build();
      expect(option['xAxis']).toMatchObject({
        type: 'category',
        data: ['Mon', 'Tue'],
        inverse: false,
      });
      expect(option['yAxis'].type).toBe('value');
      expect(option['yAxis'].axisLabel.formatter(5)).toBe('€5');
      expect(option['yAxis'].axisLabel.hideOverlap).toBe(true);
      expect(option['yAxis'].axisLabel.color).toBe('#555555');
      expect(option['tooltip'].trigger).toBe('axis');
    });

    it('keeps the ticks on whole numbers only when the values are counts', () => {
      expect(build({ wholeNumbers: true })['yAxis'].minInterval).toBe(1);
      expect(build()['yAxis'].minInterval).toBeUndefined();
    });

    it('draws line series with symbols, without stack by default', () => {
      const [series] = build()['series'];
      expect(series).toMatchObject({
        type: 'line',
        name: 'Sales',
        data: [1, 2],
        symbol: 'circle',
        showSymbol: true,
      });
      expect(series.stack).toBeUndefined();
      expect(series.barMaxWidth).toBeUndefined();
    });

    it('hides the symbols when there are many categories', () => {
      const categories = Array.from({ length: 32 }, (_, i) => `c${i}`);
      const [series] = build({ data: { categories, series: [{ name: 'S', values: [] }] } })[
        'series'
      ];
      expect(series.showSymbol).toBe(false);
    });

    it('stacks the series when asked', () => {
      expect(build({ stacked: true })['series'][0].stack).toBe('total');
    });
  });

  describe('bar', () => {
    it('draws bars with a maximum width', () => {
      const [series] = build({ kind: 'bar' })['series'];
      expect(series).toMatchObject({ type: 'bar', barMaxWidth: 40 });
      expect(series.symbol).toBeUndefined();
    });

    it('leaves more room on top and shows the legend with several series', () => {
      const data = {
        categories: ['a'],
        series: [
          { name: 'One', values: [1] },
          { name: 'Two', values: [2] },
        ],
      };
      const option = build({ kind: 'bar', data });
      expect(option['grid'].top).toBe(40);
      expect(option['legend']).toMatchObject({ type: 'scroll', textStyle: { color: '#555555' } });
    });

    it('has no legend and a short top margin with a single series', () => {
      const option = build({ kind: 'bar' });
      expect(option['grid'].top).toBe(16);
      expect(option['legend']).toBeUndefined();
    });
  });

  describe('bar-horizontal', () => {
    it('swaps the axes and inverts the categories', () => {
      const option = build({ kind: 'bar-horizontal' });
      expect(option['xAxis'].type).toBe('value');
      expect(option['yAxis']).toMatchObject({
        type: 'category',
        inverse: true,
        data: ['Mon', 'Tue'],
      });
      expect(option['series'][0].type).toBe('bar');
    });
  });

  describe('a dashed reference series', () => {
    const data = {
      categories: ['Mon', 'Tue'],
      series: [
        { name: 'Now', values: [1, 2] },
        { name: 'Reference', values: [2, null], dashed: true as const },
      ],
    };

    it('draws only that line dashed, with a legend that names it', () => {
      const option = build({ kind: 'line', data });
      expect(option['series'][0].lineStyle).toBeUndefined();
      expect(option['series'][1]).toMatchObject({
        name: 'Reference',
        data: [2, null],
        lineStyle: { type: 'dashed' },
      });
      expect(option['legend']).toBeDefined();
    });

    it('ignores the style on bars', () => {
      expect(build({ kind: 'bar', data })['series'][1].lineStyle).toBeUndefined();
    });
  });

  describe('labels next to the bars', () => {
    const data = {
      categories: ['A', 'B'],
      series: [{ name: 'Sold', values: [3, 1], labels: ['75%', '25%'] }],
    };

    it('shows the text of each bar at its end and leaves room for it', () => {
      const option = build({ kind: 'bar-horizontal', data });
      const { label } = option['series'][0];
      expect(label).toMatchObject({ show: true, position: 'right', color: '#555555' });
      expect(label.formatter({ dataIndex: 1 })).toBe('25%');
      expect(label.formatter({ dataIndex: 5 })).toBe('');
      expect(option['grid'].right).toBe(64);
    });

    it('shows no label and keeps the margin without them', () => {
      const option = build({ kind: 'bar-horizontal' });
      expect(option['series'][0].label).toBeUndefined();
      expect(option['grid'].right).toBe(16);
    });
  });

  describe('heatmap', () => {
    const data = {
      categories: ['Mon', 'Tue', 'Wed'],
      series: [
        { name: 'Morning', values: [1, null, 4] },
        { name: 'Evening', values: [null, 2, null] },
      ],
    };

    it('makes cells [column, row, value] without the nulls', () => {
      const option = build({ kind: 'heatmap', data });
      expect(option['series'][0].type).toBe('heatmap');
      expect(option['series'][0].data).toEqual([
        [0, 0, 1],
        [2, 0, 4],
        [1, 1, 2],
      ]);
      expect(option['xAxis']).toMatchObject({
        type: 'category',
        data: ['Mon', 'Tue', 'Wed'],
        splitArea: { show: true },
      });
      expect(option['yAxis']).toMatchObject({
        type: 'category',
        data: ['Morning', 'Evening'],
        inverse: true,
      });
    });

    it('scales the visual map on the maximum and labels its ends with the format', () => {
      const option = build({ kind: 'heatmap', data });
      expect(option['visualMap']).toMatchObject({
        min: 0,
        max: 4,
        text: ['€4', '€0'],
        inRange: { color: ['#ccccff', '#0000ff'] },
      });
      expect(option['tooltip'].trigger).toBe('item');
    });

    it('has no legend, even with several series, and a zero maximum without values', () => {
      const option = build({ kind: 'heatmap', data: { categories: [], series: [] } });
      expect(option['legend']).toBeUndefined();
      expect(option['visualMap'].max).toBe(0);
      expect(option['series'][0].data).toEqual([]);
    });
  });

  describe('heatmap tooltip', () => {
    const data = {
      categories: ['Sett. 1', 'Sett. 2'],
      series: [
        { name: 'lun', values: [5, null], labels: ['lun 1 nov', ''] },
        { name: 'mar', values: [null, 7] },
      ],
    };
    const tooltip = (cell: [number, number, number]) =>
      (build({ kind: 'heatmap', data })['tooltip'].formatter as (p: unknown) => string)({
        value: cell,
      });

    it('says the text of the cell when the series has one, else its row and column', () => {
      expect(tooltip([0, 0, 5])).toBe('<strong>lun 1 nov</strong><br/>€5');
      expect(tooltip([1, 1, 7])).toBe('<strong>mar Sett. 2</strong><br/>€7');
    });

    it('falls back to the row and column names for an empty text, and to the value alone without any', () => {
      expect(tooltip([1, 0, 1])).toBe('<strong>lun Sett. 2</strong><br/>€1');
      expect(tooltip([5, 9, 2])).toBe('<strong></strong><br/>€2');
    });
  });

  describe('area-100 (shares that add up to 100%)', () => {
    const data = {
      categories: ['1 nov', '2 nov', '3 nov'],
      series: [
        { name: 'Contanti', values: [0.25, null, 1], labels: ['10 €', '0 €', '5 €<b>'] },
        { name: 'Carte', values: [0.75, null, 0], labels: ['30 €', '0 €', '0 €'] },
        { name: 'Buoni', values: [0, null, 0] },
      ],
    };
    const percent = (value: number) => `${value * 100}%`;
    const option = () => build({ kind: 'area-100', data, format: percent });

    it('stacks filled areas on a value axis from 0 to 100%', () => {
      const built = option();
      expect(built['series'].map((one: Record<string, unknown>) => one['type'])).toEqual([
        'line',
        'line',
        'line',
      ]);
      expect(built['series'][0]).toMatchObject({
        stack: 'total',
        areaStyle: {},
        data: [0.25, null, 1],
      });
      expect(built['yAxis']).toMatchObject({ type: 'value', min: 0, max: 1 });
      expect(built['yAxis'].axisLabel.formatter(0.5)).toBe('50%');
      expect(built['grid'].right).toBe(16);
      expect(built['legend']).toMatchObject({ type: 'scroll' });
    });

    it('writes each share with its amount, escaped, and skips the series with no value', () => {
      const formatter = option()['tooltip'].formatter as (params: unknown) => string;
      const param = (seriesIndex: number, dataIndex: number, value: unknown) => ({
        seriesIndex,
        dataIndex,
        value,
        marker: '<i></i>',
        axisValueLabel: '3 nov',
      });
      expect(
        formatter([
          param(0, 2, 1),
          param(1, 2, 0),
          param(2, 2, 0),
          param(0, 1, null),
          param(9, 0, 1),
        ]),
      ).toBe(
        [
          '<strong>3 nov</strong>',
          '<i></i> Contanti: 100% (5 €&lt;b&gt;)',
          '<i></i> Carte: 0% (0 €)',
          '<i></i> Buoni: 0%',
        ].join('<br/>'),
      );
      expect(formatter([])).toBe('<strong></strong>');
    });
  });

  describe('a bar chart with a cumulative line (Pareto)', () => {
    const data = {
      categories: ['A', 'B'],
      series: [
        { name: 'Sold', values: [8, null] },
        {
          name: 'Cumulative',
          values: [80, 100],
          line: true as const,
          secondary: true as const,
          format: (value: number) => `${value}%`,
        },
      ],
    };

    it('draws the series as a line on a second axis from 0 to 100, with its own format', () => {
      const option = build({ kind: 'bar', data });
      expect(option['series'][0]).toMatchObject({ type: 'bar' });
      expect(option['series'][0].yAxisIndex).toBeUndefined();
      expect(option['series'][1]).toMatchObject({
        type: 'line',
        yAxisIndex: 1,
        name: 'Cumulative',
      });
      expect(option['yAxis']).toHaveLength(2);
      expect(option['yAxis'][0].axisLabel.formatter(3)).toBe('€3');
      expect(option['yAxis'][1]).toMatchObject({ min: 0, max: 100, splitLine: { show: false } });
      expect(option['yAxis'][1].axisLabel.formatter(50)).toBe('50%');
      expect(option['series'][1].tooltip.valueFormatter(80)).toBe('80%');
      expect(option['grid'].right).toBe(64);
      expect(option['legend']).toBeDefined();
    });

    it('does not stack the line with the bars', () => {
      expect(
        build({ kind: 'bar', data, stacked: true })['series'].map((s: any) => s.stack),
      ).toEqual(['total', undefined]);
    });
  });

  describe('reference lines', () => {
    const guides = [
      { axis: 'y' as const, value: 95, label: '95%', series: 1 },
      { axis: 'x' as const, value: 3, label: 'median' },
    ];

    it('draw a dashed line at the value of the series they belong to', () => {
      const data = {
        categories: ['A'],
        series: [
          { name: 'One', values: [1] },
          { name: 'Two', values: [2] },
        ],
      };
      const option = build({ kind: 'bar', data, guides });
      expect(option['series'][0].markLine.data).toEqual([{ xAxis: 3, label: expect.anything() }]);
      expect(option['series'][1].markLine.data).toEqual([{ yAxis: 95, label: expect.anything() }]);
      expect(option['series'][1].markLine).toMatchObject({ silent: true, symbol: 'none' });
      expect(option['series'][1].markLine.data[0].label.formatter()).toBe('95%');
    });

    it('leave a series without any alone', () => {
      expect(build({ guides: [] })['series'][0].markLine).toBeUndefined();
    });
  });

  describe('good and bad series', () => {
    const data = {
      categories: ['A', 'B'],
      series: [
        { name: 'Up', values: [5, null], tone: 'good' as const },
        { name: 'Down', values: [null, -3], tone: 'bad' as const },
      ],
    };

    it('take the color of a good or a bad change, bars and lines', () => {
      const bars = build({ kind: 'bar-horizontal', data, stacked: true });
      expect(bars['series'][0].itemStyle).toEqual({ color: '#00aa00' });
      expect(bars['series'][1].itemStyle).toEqual({ color: '#aa0000' });
      expect(bars['series'][0].lineStyle).toBeUndefined();
      const lines = build({ kind: 'line', data });
      expect(lines['series'][1].lineStyle).toEqual({ color: '#aa0000' });
      expect(lines['series'][0].lineStyle).toEqual({ color: '#00aa00' });
    });

    it('keep the names of the bars at the edge, not on the zero line, where bars can go below zero', () => {
      const option = build({ kind: 'bar-horizontal', data, stacked: true });
      expect(option['yAxis'].axisLine.onZero).toBe(false);
      expect(build({ kind: 'bar' })['xAxis'].axisLine.onZero).toBe(true);
    });
  });

  describe('scatter', () => {
    const data = {
      categories: ['Coffee', '<b>Tea</b>', 'Gap'],
      series: [
        { name: 'Sold', values: [10, 20, null] },
        {
          name: 'Marginality',
          values: [0.5, 0.25, 0.1],
          format: (value: number) => `${value * 100}%`,
          labels: ['Margin 5', 'Margin <5>', 'x'],
        },
      ],
    };

    it('plots a point per product that has both values, with the axes named and formatted', () => {
      const option = build({ kind: 'scatter', data });
      expect(option['series']).toHaveLength(1);
      expect(option['series'][0]).toMatchObject({ type: 'scatter' });
      expect(option['series'][0].data.map((point: any) => [point.name, ...point.value])).toEqual([
        ['Coffee', 10, 0.5],
        ['<b>Tea</b>', 20, 0.25],
      ]);
      expect(option['xAxis']).toMatchObject({ type: 'value', name: 'Sold', scale: true });
      expect(option['xAxis'].axisLabel.formatter(4)).toBe('€4');
      expect(option['yAxis']).toMatchObject({ name: 'Marginality' });
      expect(option['yAxis'].axisLabel.formatter(0.5)).toBe('50%');
      expect(option['tooltip'].trigger).toBe('item');
      expect(option['legend']).toBeUndefined();
    });

    it('writes a tooltip with the name, both values and the detail, escaped', () => {
      const { formatter } = build({ kind: 'scatter', data })['tooltip'];
      expect(formatter({ name: 'Coffee', value: [10, 0.5], dataIndex: 0 })).toBe(
        '<strong>Coffee</strong><br/>Sold: €10<br/>Marginality: 50%<br/>Margin 5',
      );
      expect(formatter({ name: '<b>Tea</b>', value: [20, 0.25], dataIndex: 1 })).toBe(
        '<strong>&lt;b&gt;Tea&lt;/b&gt;</strong><br/>Sold: €20<br/>Marginality: 25%<br/>Margin &lt;5&gt;',
      );
      expect(formatter({ name: `A&"'`, value: [1, 1], dataIndex: 9 })).toContain(
        'A&amp;&quot;&#39;',
      );
    });

    it('draws the reference lines on the points', () => {
      const guides = [{ axis: 'x' as const, value: 15, label: 'median' }];
      expect(build({ kind: 'scatter', data, guides })['series'][0].markLine.data).toHaveLength(1);
    });

    it('does not break without series', () => {
      const option = build({ kind: 'scatter', data: { categories: ['A'], series: [] } });
      expect(option['series'][0].data).toEqual([]);
      expect(option['xAxis'].name).toBe('');
      expect(option['series'][0].name).toBe('');
      expect(option['tooltip'].formatter({ name: 'A', value: [1, 2], dataIndex: 0 })).toBe(
        '<strong>A</strong><br/>: €1<br/>: €2',
      );
    });
  });

  describe('treemap', () => {
    const data = {
      categories: ['Drinks', 'Drinks › Coffee', 'Food'],
      series: [
        {
          name: 'Sold',
          values: [10, 4, 6],
          parents: [-1, 0, -1],
          labels: ['Drinks\n€10', 'Coffee\n€4', 'Food\n€6'],
        },
      ],
    };

    it('nests each category in the one that contains it, sized by its value, with its own text', () => {
      const option = build({ kind: 'treemap', data });
      const [series] = option['series'];
      expect(series).toMatchObject({ type: 'treemap', roam: false, leafDepth: 1 });
      expect(series.data.map((node: any) => [node.name, node.value])).toEqual([
        ['Drinks', 10],
        ['Food', 6],
      ]);
      const child = series.data[0].children[0];
      expect([child.name, child.value]).toEqual(['Drinks › Coffee', 4]);
      expect(child.label.formatter()).toBe('Coffee\n€4');
      expect(series.data[1].children).toBeUndefined();
      expect(option['tooltip'].trigger).toBe('item');
      expect(option['legend']).toBeUndefined();
    });

    it('uses the name as the text and puts everything on the first level without labels or parents', () => {
      const option = build({
        kind: 'treemap',
        data: { categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] },
      });
      const nodes = option['series'][0].data;
      expect(nodes.map((node: any) => node.label.formatter())).toEqual(['A', 'B']);
    });

    it('has no value without series', () => {
      const option = build({ kind: 'treemap', data: { categories: ['A'], series: [] } });
      expect(option['series'][0].data[0]).toMatchObject({ name: 'A', value: 0 });
    });
  });

  describe('waterfall', () => {
    const money = (value: number) => `${value} €`;
    const wf = (values: (number | null)[], categories?: string[]) =>
      build({
        kind: 'waterfall',
        format: money,
        data: {
          categories: categories ?? values.map((_, index) => `C${index}`),
          series: [{ name: 'Venduto', values }],
        },
      });
    const data = (option: Record<string, any>, index: number): number[] =>
      option['series'][index].data.map((item: any) =>
        typeof item === 'number' ? item : item.value,
      );

    it('draws the totals from zero and each change between the running totals', () => {
      const option = wf([100, 30, -50, 80]);
      expect(option['tooltip'].trigger).toBe('axis');
      expect(option['legend']).toBeUndefined();
      // bases (positive side), rises, bases (negative side), falls
      expect(data(option, 0)).toEqual([0, 100, 80, 0]);
      expect(data(option, 1)).toEqual([100, 30, 50, 80]);
      expect(data(option, 2)).toEqual([0, 0, 0, 0]);
      expect(data(option, 3)).toEqual([0, 0, 0, 0]);
      expect(
        option['series'].slice(0, 4).every((series: any) => series.stack === 'waterfall'),
      ).toBe(true);
    });

    it('hides the helper series and keeps the visible one named', () => {
      const option = wf([10, 5, 15]);
      expect(option['series'][0]).toMatchObject({
        silent: true,
        itemStyle: { color: 'transparent' },
      });
      expect(option['series'][2]).toMatchObject({
        silent: true,
        itemStyle: { color: 'transparent' },
      });
      expect(option['series'][1].name).toBe('Venduto');
      expect(option['series'][1].silent).toBe(false);
    });

    it('colors totals with the palette, rises good, falls bad and no change muted', () => {
      const option = wf([100, 10, -20, 0, 90]);
      const colors = option['series'][1].data.map((item: any) => item.itemStyle.color);
      expect(colors).toEqual(['#a', '#00aa00', '#aa0000', '#555555', '#a']);
    });

    it('splits a bar that crosses zero in a positive and a negative piece', () => {
      // 20 -> -30 (change -50): low -30, high 20
      const option = wf([20, -50, -30]);
      expect(data(option, 0)).toEqual([0, 0, 0]);
      expect(data(option, 1)).toEqual([20, 20, 0]);
      expect(data(option, 2)).toEqual([0, 0, 0]);
      expect(data(option, 3)).toEqual([0, -30, -30]);
    });

    it('draws a range below zero with a negative base', () => {
      // -10 -> -40 -> end -40
      const option = wf([-10, -30, -40]);
      expect(data(option, 0)).toEqual([0, 0, 0]);
      expect(data(option, 1)).toEqual([0, 0, 0]);
      expect(data(option, 2)).toEqual([0, -10, 0]);
      expect(data(option, 3)).toEqual([-10, -30, -40]);
    });

    it('writes the signed change above each bar and the totals without sign', () => {
      const option = wf([100, 30, -50, 0, 80]);
      const label = option['series'][4].label.formatter;
      expect([0, 1, 2, 3, 4].map((dataIndex) => label({ dataIndex }))).toEqual([
        '100 €',
        '+30 €',
        '−50 €',
        '0 €',
        '80 €',
      ]);
      expect(label({ dataIndex: 99 })).toBe('');
      expect(option['series'][4].data).toEqual([100, 130, 130, 80, 80]);
    });

    it('writes category and signed value in the tooltip, escaped', () => {
      const option = wf([100, -50, 50], ['Start', 'A <b>', 'End']);
      const tip = (dataIndex: number) => option['tooltip'].formatter([{ dataIndex }]);
      expect(tip(0)).toBe('<strong>Start</strong><br/>100 €');
      expect(tip(1)).toBe('<strong>A &lt;b&gt;</strong><br/>−50 €');
      expect(tip(2)).toBe('<strong>End</strong><br/>50 €');
      expect(option['tooltip'].formatter([])).toBe('<strong>Start</strong><br/>100 €');
    });

    it('treats a missing value as zero and sums without float noise', () => {
      const option = wf([0.1, 0.2, null, 0.3]);
      expect(data(option, 1)).toEqual([0.1, 0.2, 0, 0.3]);
      expect(option['series'][4].data[2]).toBe(0.3);
    });

    it('slants every name and truncates long ones', () => {
      expect(wf([1, 1, 1, 1])['xAxis'].axisLabel).toMatchObject({
        rotate: 30,
        interval: 0,
        overflow: 'truncate',
      });
    });

    it('labels the bars from points with no size, so ECharts draws the labels', () => {
      expect(wf([1, 1, 1, 1])['series'][4]).toMatchObject({
        symbol: 'circle',
        symbolSize: 0,
        labelLayout: { hideOverlap: true },
      });
    });

    it('uses the format of the series and survives having no series', () => {
      const option = build({
        kind: 'waterfall',
        data: {
          categories: ['A', 'B'],
          series: [{ name: 'S', values: [1, 2], format: (value) => `${value}!` }],
        },
      });
      expect(option['series'][4].label.formatter({ dataIndex: 1 })).toBe('2!');
      const empty = build({ kind: 'waterfall', data: { categories: [], series: [] } });
      expect(empty['series'][1]).toMatchObject({ name: '', data: [] });
      expect(empty['tooltip'].formatter([])).toBe('<strong></strong><br/>');
    });
  });

  describe('signedText', () => {
    it('signs a rise, a fall with the real minus sign, and not zero', () => {
      const text = (value: number) => signedText(value, (v) => `${v} €`);
      expect([text(3), text(-3), text(0)]).toEqual(['+3 €', '−3 €', '0 €']);
    });
  });

  describe('a series by day with headings and notes', () => {
    const formatter = (overrides: Partial<ChartSpec>) =>
      build(overrides)['tooltip'].formatter as (params: unknown) => string;
    const param = (seriesIndex: number, dataIndex: number, value: unknown) => ({
      seriesIndex,
      dataIndex,
      value,
      marker: '●',
      axisValueLabel: dataIndex === 0 ? 'Mon' : 'Tue',
    });

    it('heads the tooltip with the title of the day, then each series with its value and its note', () => {
      const tooltip = formatter({
        titles: ['Monday 1', 'Tuesday <2>'],
        data: {
          categories: ['Mon', 'Tue'],
          series: [
            { name: 'Sales', values: [1, 2] },
            {
              name: 'Before',
              values: [3, null],
              notes: ['Sun 1', null],
              format: (value) => `£${value}`,
            },
          ],
        },
      });
      expect(tooltip([param(0, 1, 2), param(1, 1, null)])).toBe(
        '<strong>Tuesday &lt;2&gt;</strong><br/>● Sales: €2',
      );
      expect(tooltip([param(0, 0, 1), param(1, 0, 3), param(2, 0, 9)])).toBe(
        '<strong>Monday 1</strong><br/>● Sales: €1<br/>● Before: £3 (Sun 1)',
      );
      expect(tooltip([])).toBe('<strong></strong>');
    });

    it('takes the label of the axis as the heading without titles', () => {
      const tooltip = formatter({
        data: {
          categories: ['Mon', 'Tue'],
          series: [{ name: 'Sales', values: [1, 2], notes: [null, 'Mon 2'] }],
        },
      });
      expect(tooltip([param(0, 1, 2)])).toBe('<strong>Tue</strong><br/>● Sales: €2 (Mon 2)');
    });

    it('keeps the plain tooltip without titles or notes', () => {
      expect(build()['tooltip'].formatter).toBeUndefined();
    });
  });

  describe('tooltip valueFormatter', () => {
    const formatter = (value: unknown): string => build()['tooltip'].valueFormatter(value);

    it('formats a number', () => {
      expect(formatter(7)).toBe('€7');
    });

    it('formats the value of a heat map cell', () => {
      expect(formatter([1, 2, 9])).toBe('€9');
    });

    it('turns anything else into text', () => {
      expect(formatter('n/a')).toBe('n/a');
      expect(formatter(null)).toBe('null');
      expect(formatter([1, 2, 'x'])).toBe('x');
    });
  });
});
