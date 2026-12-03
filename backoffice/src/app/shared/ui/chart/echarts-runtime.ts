import { BarChart, HeatmapChart, LineChart, ScatterChart, TreemapChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { init, use } from 'echarts/core';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import { ChartRuntime } from './chart-runtime';

// Only what the charts use (tree shaking keeps the rest of the library out of the build).
use([
  BarChart,
  GridComponent,
  HeatmapChart,
  LabelLayout,
  LegendComponent,
  LineChart,
  MarkLineComponent,
  ScatterChart,
  SVGRenderer,
  TooltipComponent,
  TreemapChart,
  VisualMapComponent,
]);

/**
 * ECharts with the SVG renderer: crisp at any size and zoom, text that screen readers and print
 * reach, no canvas to size by hand, and the same renderer the server uses for the PDF export, so
 * a chart looks the same in both. The charts the application draws are small (a few hundred
 * marks), where SVG is as fast as canvas.
 */
export const echartsRuntime: ChartRuntime = {
  create(host) {
    const chart = init(host, undefined, { renderer: 'svg' });
    return {
      setOption: (option) => chart.setOption(option, { notMerge: true }),
      resize: () => chart.resize(),
      dispose: () => chart.dispose(),
    };
  },
};
