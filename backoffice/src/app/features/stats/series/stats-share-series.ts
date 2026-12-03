import { Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { StatsDimension, StatsMeasure, StatsResult } from '../stats.types';
import { shareModel } from './series-model';

/**
 * The mix of a measure by a dimension over time as a 100% stacked area (see {@link shareModel}):
 * each period adds up to 100%, the tooltip and the data table give each share with its amount, and
 * a period with nothing to share is a gap. It draws the page's period only: a comparison with a
 * reference period is not added to it (a dashed line on a stack of shares would say nothing).
 */
@Component({
  selector: 'fc-stats-share-series',
  imports: [Chart, TPipe],
  templateUrl: './stats-share-series.html',
  styleUrl: './stats-share-series.css',
})
export class StatsShareSeries {
  private readonly format = inject(StatsFormat);

  /** Accessible name of the chart and the table (already translated). */
  readonly caption = input.required<string>();
  /** The answer (rows by a calendar dimension and the dimension of the mix), `null` until there is one. */
  readonly result = input<StatsResult | null>(null);
  /** The calendar dimension of the rows (`day`, `week`, `month`). */
  readonly time = input.required<string>();
  /** The dimension the mix is made of. */
  readonly dimension = input.required<StatsDimension>();
  /** The measure the shares are of. */
  readonly measure = input.required<StatsMeasure>();
  /** The data is being read. */
  readonly loading = input(false);

  private readonly model = computed(() =>
    shareModel(this.result(), this.time(), this.dimension(), this.measure()),
  );
  protected readonly cut = computed(() => this.model()?.cut === true);
  protected readonly percent = this.format.percent;

  protected readonly chart = computed<ChartData>(() => {
    const model = this.model();
    if (model === null) {
      return { categories: [], series: [] };
    }
    const time = this.time();
    const dimension = this.dimension();
    const measure = this.measure();
    return {
      categories: model.times.map((value) =>
        this.format.dimension(time as StatsDimension, { [time]: value }),
      ),
      series: model.lines.map((line) => ({
        name: this.format.dimension(dimension, line.row),
        values: line.shares,
        labels: line.amounts.map((amount) => this.format.measure(measure, amount)),
      })),
    };
  });
}
