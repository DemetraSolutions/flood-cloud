import { Component, computed, inject, input } from '@angular/core';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { StatsMeasure, StatsResult } from '../stats.types';
import { HEAT_WEEKDAYS, heatOf } from './heat-map';

/**
 * The heat map of weekday by hour of one measure (the sold, the sales, the average ticket…): the
 * body of the card of a heat map block, whose actions hold the choice of the measure. The hours
 * are the ones with data; a cell without data (or a ratio over no sales or covers) is empty, not 0.
 */
@Component({
  selector: 'fc-stats-heat',
  imports: [Chart],
  template: `<fc-chart
    kind="heatmap"
    [categories]="data().categories"
    [series]="data().series"
    [label]="caption()"
    [format]="formatValue()"
  />`,
  styleUrl: './stats-heat.css',
})
export class StatsHeat {
  private readonly format = inject(StatsFormat);

  /** The answer of the query by `weekday` and `hour`, `null` until there is one. */
  readonly result = input<StatsResult | null>(null);
  /** The measure drawn. */
  readonly measure = input.required<StatsMeasure>();
  /** Accessible name of the chart (already translated). */
  readonly caption = input.required<string>();

  protected readonly data = computed<ChartData>(() => {
    const result = this.result();
    if (result === null) {
      return { categories: [], series: [] };
    }
    const { hours, cell } = heatOf(result, this.measure());
    return {
      categories: hours.map((hour) => this.format.dimension('hour', { hour })),
      series: HEAT_WEEKDAYS.map((weekday) => ({
        name: this.format.dimension('weekday', { weekday }),
        values: hours.map((hour) => cell(weekday, hour)),
      })),
    };
  });

  protected readonly formatValue = computed(() => {
    const measure = this.measure();
    return (value: number) => this.format.measure(measure, value);
  });
}
