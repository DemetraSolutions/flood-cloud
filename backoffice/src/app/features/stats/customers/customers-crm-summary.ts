import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Sparkline } from '../../../shared/ui/sparkline/sparkline';
import { CrmState } from '../../crm/crm-state';
import { CrmOverviewAnswer } from '../../crm/crm.types';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';

/** The customers of the overview shown in the summary, in order. */
const FIGURES = ['active', 'new', 'returning'] as const;

/**
 * The summary of the CRM on the customers page of the statistics: how many customers were active,
 * new and returning, and how many sales and how much of the takings carry an identified customer
 * (with the sales whose customer was typed at the till without a registry entry, and the trend of
 * the share of the takings month by month). It reads the overview of the CRM
 * (`POST …/crm/overview/stream`, the same request as the CRM page) with the period and the stores
 * of the filters of the statistics, and shows only aggregates: no name, contact or id of a customer.
 *
 * The page must draw it only for who holds `crm:read` (`*fcCan`): without it the component is never
 * created, so nothing is requested. The overview takes whole days and stores only: with an hour in
 * the filters the card says so and asks nothing. It needs {@link StatsFilters} and
 * {@link StatsFormat} from the shell of the statistics.
 */
@Component({
  selector: 'fc-customers-crm-summary',
  imports: [CrmState, RouterLink, Sparkline, StatsGuide, TPipe],
  templateUrl: './customers-crm-summary.html',
  styleUrl: './customers-crm-summary.css',
})
export class CustomersCrmSummary {
  protected readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The overview cannot take an hour of the day: with one in the filters the summary is not read. */
  protected readonly hours = computed(
    () => this.filters.fromTime() !== '' || this.filters.toTime() !== '',
  );

  protected readonly stats = injectStatsRequest<CrmOverviewAnswer>('crm/overview/stream', () =>
    this.hours() ? null : this.filters.body(),
  );
  protected readonly answer = this.stats.response;
  protected readonly loading = this.stats.loading;

  private readonly percent = (value: number | null): string =>
    value === null ? '–' : this.format.percent(value);

  /** The answer has no sale in the period: there is nothing to share out. */
  protected readonly empty = computed(() => this.answer()!.identification.totals.sales === 0);

  protected readonly figures = computed(() => {
    const { customers } = this.answer()!;
    return FIGURES.map((id) => ({
      id,
      value: this.format.quantity(id === 'active' ? customers.active : customers[id].customers),
    }));
  });

  protected readonly identification = computed(() => {
    const { totals } = this.answer()!.identification;
    return {
      salesShare: this.percent(totals.salesShare),
      revenueShare: this.percent(totals.revenueShare),
      sales: this.i18n.t('STATS.CUSTOMERS.CRM_SUMMARY.OF_SALES', {
        identified: this.format.quantity(totals.identifiedSales),
        total: this.format.quantity(totals.sales),
      }),
      copies: this.format.quantity(totals.copiesWithoutId),
    };
  });

  /** The share of the takings of each month, for the sparkline (a month with no sale is a gap); `null` below two months. */
  protected readonly trend = computed(() => {
    const { months } = this.answer()!.identification;
    return months.length < 2
      ? null
      : {
          values: months.map((month) => month.revenueShare),
          label: this.i18n.t('STATS.CUSTOMERS.CRM_SUMMARY.TREND', { months: months.length }),
        };
  });
}
