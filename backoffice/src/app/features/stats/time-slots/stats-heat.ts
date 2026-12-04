import { Component, computed, inject, input } from '@angular/core';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { HeatResult } from '../stats-views';
import { HEAT_WEEKDAYS, HeatMeasure } from './time-slots-views';

/**
 * The heat map of weekday by hour of one measure (the sold, the sales, the average ticket…): the
 * body of the card of a heat map block, whose actions hold the choice of the measure. It draws the
 * result of the view `weekdayHourHeat` of the server: the hours are the ones with data; a cell
 * without data (or a ratio over no sales or covers) is empty, not 0.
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

  /** What the server derived (the cells of every measure by weekday and hour), `null` until there is an answer. */
  readonly result = input<HeatResult | null>(null);
  /** The measure drawn. */
  readonly measure = input.required<HeatMeasure>();
  /** Accessible name of the chart (already translated). */
  readonly caption = input.required<string>();

  protected readonly data = computed<ChartData>(() => {
    const result = this.result();
    if (result === null) {
      return { categories: [], series: [] };
    }
    const cells = result.cells[this.measure()];
    return {
      categories: result.hours.map((hour) => this.format.dimension('hour', { hour })),
      series: HEAT_WEEKDAYS.map((weekday, index) => ({
        name: this.format.dimension('weekday', { weekday }),
        values: cells[index],
      })),
    };
  });

  protected readonly formatValue = computed(() => {
    const measure = this.measure();
    return (value: number) => this.format.measure(measure, value);
  });
}
