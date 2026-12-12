import { Component, computed, inject, input, signal } from '@angular/core';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { planText, singleSeries } from '../activations/activations-stats.types';
import { formatCents } from '../activations/activations.types';
import { ActivationsOverview } from './home.types';

/** What the year chart measures. */
export type YearMeasure = 'count' | 'fee';

/**
 * The charts of the activations: day by day this month against the previous one, month by month
 * this year against the previous one (activations or monthly fee, with a switch), the places
 * activated this year by plan and, for platform administrators, the dealers of the year. A day or
 * a month still to come is a gap in the line or the bars, never a zero. Every chart has its data
 * table, as the other charts of the backoffice.
 */
@Component({
  selector: 'fc-home-activation-charts',
  imports: [Button, Chart, TPipe],
  templateUrl: './home-activation-charts.html',
  styleUrl: './home-activation-charts.css',
})
export class HomeActivationCharts {
  private readonly i18n = inject(I18nService);

  /** The overview the charts draw. */
  readonly overview = input.required<ActivationsOverview>();

  /** What the year chart measures now. */
  protected readonly measure = signal<YearMeasure>('count');

  protected readonly countFormat = (value: number): string =>
    formatNumber(value, this.i18n.locale());
  protected readonly moneyFormat = (cents: number): string =>
    formatCents(cents, this.i18n.locale());

  private month(value: string): string {
    return formatDate(`${value}-15T12:00:00Z`, this.i18n.locale(), {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  /** Name of the current month ("dicembre 2026"). */
  protected readonly currentMonthName = computed(() => this.month(this.overview().daily.currentMonth));

  protected readonly daily = computed<ChartData>(() => {
    const { daily } = this.overview();
    return {
      categories: daily.points.map((point) => String(point.day)),
      series: [
        {
          name: this.currentMonthName(),
          values: daily.points.map((point) => point.current),
        },
        {
          name: this.month(daily.previousMonth),
          values: daily.points.map((point) => point.previous),
          dashed: true,
        },
      ],
    };
  });

  protected readonly monthly = computed<ChartData>(() => {
    const { monthly } = this.overview();
    const fee = this.measure() === 'fee';
    const value = (figure: { places: number; fliteAccounts: number; monthlyCents: number }) =>
      fee ? figure.monthlyCents : figure.places + figure.fliteAccounts;
    return {
      categories: monthly.points.map((point) =>
        formatDate(`2000-${String(point.month).padStart(2, '0')}-15T12:00:00Z`, this.i18n.locale(), {
          month: 'short',
          timeZone: 'UTC',
        }),
      ),
      series: [
        {
          name: String(monthly.currentYear),
          values: monthly.points.map((point) => (point.current === null ? null : value(point.current))),
        },
        { name: String(monthly.previousYear), values: monthly.points.map((point) => value(point.previous)) },
      ],
    };
  });
  protected readonly monthlyFormat = computed(() =>
    this.measure() === 'fee' ? this.moneyFormat : this.countFormat,
  );
  protected readonly monthlyLabel = computed(() =>
    this.i18n.t(this.measure() === 'fee' ? 'HOME.ACTIVATIONS.MONTHLY_FEE' : 'HOME.ACTIVATIONS.MONTHLY_COUNT'),
  );

  protected readonly plans = computed<ChartData>(() => {
    const plans = this.overview().plans;
    return singleSeries(
      plans.map((plan) => planText((key, params) => this.i18n.t(key, params), plan.plan)),
      this.i18n.t('HOME.ACTIVATIONS.PLACES'),
      plans.map((plan) => plan.places),
      plans.map((plan) => this.moneyFormat(plan.monthlyCents)),
    );
  });

  protected readonly dealers = computed<ChartData>(() => {
    // Read only while the chart is shown, that is when the breakdown is there.
    const dealers = this.overview().byDealer!;
    return singleSeries(
      dealers.map((dealer) => dealer.dealerName),
      this.i18n.t('HOME.ACTIVATIONS.ACTIVATIONS'),
      dealers.map((dealer) => dealer.places + dealer.fliteAccounts),
      dealers.map((dealer) => this.moneyFormat(dealer.monthlyCents)),
    );
  });

  /** The year of the plans and of the dealers. */
  protected readonly year = computed(() => String(this.overview().monthly.currentYear));

  protected choose(measure: YearMeasure): void {
    this.measure.set(measure);
  }
}
