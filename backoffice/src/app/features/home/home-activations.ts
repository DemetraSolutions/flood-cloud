import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { QuickHelpButton } from '../../shared/ui/quick-help/quick-help';
import { WidgetCard } from '../../shared/ui/widget-card/widget-card';
import { HomeActivationCharts } from './home-activation-charts';
import { boxError, boxState } from './home-box';
import { HomeLatestActivations } from './home-latest-activations';
import { HomePeriodCard } from './home-period-card';
import { ActivationsOverview, DataResponse } from './home.types';

/**
 * "Andamento delle attivazioni" of the Home, for platform administrators and dealers who can read
 * the activations: this month against the previous one up to the same day, last month, this year
 * against the previous one up to the same day, the charts and the latest activations. It loads,
 * fails (with a retry) and is empty on its own. A dealer sees only his own activations.
 */
@Component({
  selector: 'fc-home-activations',
  imports: [
    HomeActivationCharts,
    HomeLatestActivations,
    HomePeriodCard,
    QuickHelpButton,
    RouterLink,
    TPipe,
    WidgetCard,
  ],
  templateUrl: './home-activations.html',
  styleUrl: './home-activations.css',
})
export class HomeActivations {
  private readonly session = inject(SessionService);
  private readonly i18n = inject(I18nService);

  /** Only platform administrators and dealers who can read the activations see the box. */
  readonly visible = computed(() => {
    const role = this.session.me()?.role;
    return (role === 'PSA' || role === 'D') && this.session.can('activations:read');
  });
  protected readonly isDealer = computed(() => this.session.me()?.role === 'D');

  protected readonly resource = httpResource<DataResponse<ActivationsOverview>>(() =>
    this.visible() ? '/v1/activations/overview' : undefined,
  );
  protected readonly overview = computed(() => this.resource.value()!.data);

  /** Nothing was activated in the window the overview covers. */
  private readonly nothing = computed(() => {
    const { year, latest } = this.overview();
    return year.current.total === 0 && year.previous.total === 0 && latest.length === 0;
  });
  protected readonly state = boxState(this.resource, () => this.nothing());
  protected readonly error = boxError(this.resource, this.i18n);

  private text(value: string, options: Intl.DateTimeFormatOptions): string {
    return formatDate(`${value}T12:00:00Z`, this.i18n.locale(), { ...options, timeZone: 'UTC' });
  }

  /** The labels of the periods, from the day of the server (Italy). */
  protected readonly periods = computed(() => {
    const { today, daily, monthly } = this.overview();
    const monthName = (month: string) => this.text(`${month}-15`, { month: 'long', year: 'numeric' });
    const day = Number(today.slice(8));
    const dayOfYear = this.text(today, { day: 'numeric', month: 'long' });
    return {
      month: this.i18n.t('HOME.ACTIVATIONS.TO_DAY', { period: monthName(daily.currentMonth), day }),
      previousMonth: monthName(daily.previousMonth),
      monthReference: this.i18n.t('HOME.ACTIVATIONS.SAME_PERIOD', {
        period: monthName(daily.previousMonth),
      }),
      year: this.i18n.t('HOME.ACTIVATIONS.TO_DATE', {
        period: String(monthly.currentYear),
        date: dayOfYear,
      }),
      yearReference: this.i18n.t('HOME.ACTIVATIONS.SAME_PERIOD_YEAR', {
        period: String(monthly.previousYear),
      }),
    };
  });

  /** When the figures were computed, in Italy. */
  protected readonly generated = computed(() =>
    formatDate(this.overview().generatedAt, this.i18n.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Rome',
    }),
  );
}
