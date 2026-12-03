import { Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { StatsFormat } from '../stats-format';
import { StatsResult } from '../stats.types';
import { HEAT_WEEKDAYS, HeatMeasure, heatMeasureOf, heatOf } from './heat-map';
import { HEAT_MEASURES } from './time-slots-views';

/**
 * The heat map of weekday by hour of one measure of the sold (the sold, the sales, the average
 * ticket, the covers, the average per cover), chosen in a list that the page keeps in the URL.
 * The hours are the ones with data; a cell without data (or a ratio over no sales or covers) is
 * empty, not 0.
 */
@Component({
  selector: 'fc-stats-heat',
  imports: [Chart, Select, TPipe],
  templateUrl: './stats-heat.html',
  styleUrl: './stats-heat.css',
})
export class StatsHeat {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The answer of the query by `weekday` and `hour` with every measure of the list. */
  readonly result = input.required<StatsResult>();
  /** The measure drawn. */
  readonly measure = input.required<HeatMeasure>();
  /** Accessible name of the chart (already translated). */
  readonly caption = input.required<string>();
  /** The user chose another measure. */
  readonly measureChange = output<HeatMeasure>();

  protected readonly options = computed<SelectOption[]>(() =>
    HEAT_MEASURES.map((value) => ({ value, label: this.i18n.t(`STATS.COLUMN.${value}`) })),
  );

  protected readonly data = computed<ChartData>(() => {
    const { hours, cell } = heatOf(this.result(), this.measure());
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

  protected pick(value: string): void {
    this.measureChange.emit(heatMeasureOf(value));
  }
}
