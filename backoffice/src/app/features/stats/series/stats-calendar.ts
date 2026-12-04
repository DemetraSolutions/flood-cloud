import { Component, computed, inject, input } from '@angular/core';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { DailyCalendar } from '../stats-views';
import { StatsMeasure } from '../stats.types';

/**
 * A calendar of the days of the period as a heat map: one column per week, one row per weekday
 * (Monday first), the colour being what the day sold. It draws the calendar of the result of the
 * view `salesByDay` of the server: a day with no row sold nothing and shows 0; the days of the
 * first and last week outside the period are empty. The data table of the chart has the same
 * numbers.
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
  />`,
})
export class StatsCalendar {
  private readonly format = inject(StatsFormat);

  /** Accessible name of the chart and the table (already translated). */
  readonly caption = input.required<string>();
  /** The calendar the server derived, `null` until there is an answer (or it has no day). */
  readonly calendar = input<DailyCalendar | null>(null);
  /** The measure each day shows. */
  readonly measure = input.required<StatsMeasure>();

  protected readonly formatValue = computed(() => {
    const measure = this.measure();
    return (value: number) => this.format.measure(measure, value);
  });

  protected readonly chart = computed<ChartData>(() => {
    const model = this.calendar();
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
