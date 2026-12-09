import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { isDailyGrain } from '../stats-grain';
import { StatsModelCard } from '../stats-model-card';
import { STATS_REQUEST } from '../stats-request';
import { StatsTable } from '../stats-table';
import { weekdayProfileOf } from '../stats-views';

/** The text of a figure that is not there (a weekday with no sales). */
const NONE = '–';

/**
 * The average weekday of the sold by day (the card "Giorno medio della settimana"): the average
 * sold of each weekday of the period, as bars Monday to Sunday and as a table with the days
 * counted, the average sold, the average sales and the average ticket. It draws what the server
 * derived (`weekdays` of the view `salesByDay`, the `model` of the request of the page it is
 * projected in), so it is only there by day and when the answer has it. The days without sales
 * are closures: they are not in the averages.
 */
@Component({
  selector: 'fc-stats-weekday-profile',
  imports: [Chart, StatsModelCard, StatsTable, TPipe],
  templateUrl: './stats-weekday-profile.html',
  styleUrl: './sales-cards.css',
})
export class StatsWeekdayProfile {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly request = inject(STATS_REQUEST);

  /** The page reads its days one by one: the view only exists by day. */
  protected readonly daily = computed(() =>
    isDailyGrain(this.filters.body(), this.filters.grain()),
  );
  /** The seven weekdays of the answer, `null` when it has none (an older server, nothing to show). */
  protected readonly profile = computed(() => weekdayProfileOf(this.request.model()));
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.WEEKDAY_PROFILE'));
  protected readonly money = (value: number): string => this.format.money(value);

  private readonly names = computed(() =>
    this.profile()!.map((one) => this.format.code('weekday', String(one.weekday))),
  );

  protected readonly chart = computed<ChartData>(() => ({
    categories: this.names(),
    series: [
      {
        name: this.i18n.t('STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE'),
        values: this.profile()!.map((one) => one.revenue),
      },
    ],
  }));

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.weekday'),
    this.i18n.t('STATS.WEEKDAY_PROFILE.DAYS'),
    this.i18n.t('STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE'),
    this.i18n.t('STATS.WEEKDAY_PROFILE.AVERAGE_SALES'),
    this.i18n.t('STATS.COLUMN.averageTicket'),
  ]);

  protected readonly rows = computed(() => {
    const names = this.names();
    return this.profile()!.map((one, index) => [
      names[index]!,
      this.format.quantity(one.days),
      one.revenue === null ? NONE : this.format.money(one.revenue),
      // An average number of sales is read in whole sales.
      one.salesCount === null ? NONE : this.format.quantity(Math.round(one.salesCount)),
      one.averageTicket === null ? NONE : this.format.money(one.averageTicket),
    ]);
  });
}
