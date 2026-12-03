import { Component, computed, inject, input } from '@angular/core';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { DayRange } from '../stats-period';
import { StatsMeasure, StatsResult } from '../stats.types';
import { calendarModel } from './series-model';

/**
 * A calendar of the days of the period as a heat map: one column per week, one row per weekday
 * (Monday first), the colour being what the day sold. A day with no row in the answer sold nothing
 * and shows 0; the days of the first and last week outside the period are empty. The data table of
 * the chart has the same numbers.
 */
@Component({
  selector: 'fc-stats-calendar',
  imports: [Chart],
  template: `<fc-chart
    kind="heatmap"
    height="16rem"
    [categories]="chart().categories"
    [series]="chart().series"
    [label]="caption()"
    [format]="formatValue()"
    [loading]="loading()"
  />`,
})
export class StatsCalendar {
  private readonly format = inject(StatsFormat);

  /** Accessible name of the chart and the table (already translated). */
  readonly caption = input.required<string>();
  /** The answer (rows by `day`), `null` until there is one. */
  readonly result = input<StatsResult | null>(null);
  /** The measure each day shows. */
  readonly measure = input.required<StatsMeasure>();
  /** First and last day of the period, `null` until the answer says them. */
  readonly range = input<DayRange | null>(null);
  /** The data is being read. */
  readonly loading = input(false);

  protected readonly formatValue = computed(() => {
    const measure = this.measure();
    return (value: number) => this.format.measure(measure, value);
  });

  protected readonly chart = computed<ChartData>(() => {
    const range = this.range();
    const model = range === null ? null : calendarModel(this.result(), range, this.measure());
    if (model === null) {
      return { categories: [], series: [] };
    }
    return {
      categories: model.weeks.map((monday) => this.format.dimension('week', { week: monday })),
      series: model.rows.map((cells, weekday) => ({
        name: this.format.dimension('weekday', { weekday: weekday + 1 }),
        values: cells.map((cell) => cell?.value ?? null),
        labels: cells.map((cell) =>
          cell === null ? '' : this.format.dimension('day', { day: cell.day }),
        ),
      })),
    };
  });
}
