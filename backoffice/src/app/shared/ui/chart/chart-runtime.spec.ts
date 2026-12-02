import { TestBed } from '@angular/core/testing';
import { buildChartOption } from './chart-options';
import { CHART_RUNTIME } from './chart-runtime';
import { readChartTheme } from './chart-theme';
import { ChartKind } from './chart.types';

/** A host with a size (jsdom does no layout), attached to the document. */
function makeHost(): HTMLElement {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: 400 });
  Object.defineProperty(host, 'clientHeight', { configurable: true, value: 300 });
  document.body.appendChild(host);
  return host;
}

const kinds: ChartKind[] = ['line', 'bar', 'bar-horizontal', 'pie', 'heatmap'];

describe('CHART_RUNTIME (ECharts)', () => {
  it('loads the real runtime by default and draws every kind of chart in SVG', async () => {
    const runtime = await TestBed.inject(CHART_RUNTIME)();
    for (const kind of kinds) {
      const host = makeHost();
      const instance = runtime.create(host);
      instance.setOption(
        buildChartOption({
          kind,
          data: {
            categories: ['A', 'B'],
            series: [
              { name: 'One', values: [1, 2] },
              { name: 'Two', values: [3, null] },
            ],
          },
          stacked: kind === 'bar',
          format: (value) => `${value}`,
          animate: false,
          theme: readChartTheme(host),
        }),
      );
      expect(host.querySelector('svg'), kind).not.toBeNull();
      instance.resize();
      expect(host.querySelector('svg'), kind).not.toBeNull();
      instance.dispose();
      expect(host.children.length, kind).toBe(0);
      host.remove();
    }
  });
});
