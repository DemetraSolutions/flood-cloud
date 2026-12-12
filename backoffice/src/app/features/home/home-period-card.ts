import { Component, computed, inject, input } from '@angular/core';
import { formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { formatCents } from '../activations/activations.types';
import { StatsChange, StatsDelta } from '../stats/stats-delta';
import { uniqueId } from '../../shared/ui/unique-id';
import { changeOf } from './home-change';
import { ActivationFigure } from './home.types';

/**
 * The activations of one period as a card: how many, split into places and fLite accounts, and
 * the monthly fee they bring. With a reference the change against it is shown for both figures,
 * as arrow, percentage and words (never by colour alone); a reference of zero shows the absolute
 * difference instead of a percentage.
 */
@Component({
  selector: 'fc-home-period-card',
  imports: [StatsDelta, TPipe],
  templateUrl: './home-period-card.html',
  styleUrl: './home-period-card.css',
})
export class HomePeriodCard {
  private readonly i18n = inject(I18nService);

  /** Name of the period ("Mese in corso"). */
  readonly title = input.required<string>();
  /** The exact period ("dicembre 2026, fino al 12"). */
  readonly subtitle = input.required<string>();
  /** The activations of the period. */
  readonly figure = input.required<ActivationFigure>();
  /** What the period is compared with, `null` for a period that is not (a whole past month). */
  readonly reference = input<ActivationFigure | null>(null);
  /** What the reference is ("lo stesso periodo di novembre 2026"). */
  readonly referenceName = input<string | null>(null);

  protected readonly headingId = uniqueId('fc-home-period');
  private readonly t = (key: string, params?: Record<string, string | number>): string =>
    this.i18n.t(key, params);

  protected readonly total = computed(() => formatNumber(this.figure().total, this.i18n.locale()));
  protected readonly places = computed(() => formatNumber(this.figure().places, this.i18n.locale()));
  protected readonly flite = computed(() =>
    formatNumber(this.figure().fliteAccounts, this.i18n.locale()),
  );
  protected readonly fee = computed(() => formatCents(this.figure().monthlyCents, this.i18n.locale()));

  protected readonly totalChange = computed<StatsChange | null>(() => {
    const reference = this.reference();
    return reference === null
      ? null
      : changeOf(
          this.figure().total,
          reference.total,
          'count',
          this.t,
          this.i18n.locale(),
        );
  });
  protected readonly feeChange = computed<StatsChange | null>(() => {
    const reference = this.reference();
    return reference === null
      ? null
      : changeOf(
          this.figure().monthlyCents,
          reference.monthlyCents,
          'money',
          this.t,
          this.i18n.locale(),
        );
  });
}
