import { buildChartOption, ChartSpec } from './chart-options';
import { ChartTheme } from './chart.types';

const theme: ChartTheme = {
  text: '#111111',
  textMuted: '#555555',
  border: '#dddddd',
  surface: '#ffffff',
  heatHigh: '#0000ff',
  heatLow: '#ccccff',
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
      expect(option['yAxis'].axisLabel.color).toBe('#555555');
      expect(option['tooltip'].trigger).toBe('axis');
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
