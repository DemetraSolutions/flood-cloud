import { InjectionToken } from '@angular/core';
import type { EChartsCoreOption } from 'echarts/core';

/** A chart drawn on an element. */
export interface ChartInstance {
  /** Replaces what the chart shows with a new option (nothing of the previous one is merged). */
  setOption(option: EChartsCoreOption): void;
  /** Fits the chart to the current size of its element. */
  resize(): void;
  /** Releases the chart: listeners, timers and the drawing. */
  dispose(): void;
}

/** The chart library, behind the smallest surface the application uses. */
export interface ChartRuntime {
  /** Creates a chart on an element. */
  create(host: HTMLElement): ChartInstance;
}

/**
 * Loader of the chart library. The default one imports it on demand, so ECharts is a separate
 * chunk that only the pages that draw a chart download; a test provides a double instead.
 */
export const CHART_RUNTIME = new InjectionToken<() => Promise<ChartRuntime>>('CHART_RUNTIME', {
  providedIn: 'root',
  factory: () => () => import('./echarts-runtime').then((module) => module.echartsRuntime),
});
