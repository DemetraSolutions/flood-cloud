import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { PAYMENTS_TABS, PAYMENTS_VIEWS, paymentsTabOf } from './payments-views';

/**
 * The payments page (`stats/payments`): the methods of payment (by type of document, channel and
 * specific payment), the payments of the electronic invoices by method and the POS terminals, one
 * tab each (in the URL, `?tab=`), all under the shared filter bar. Each tab is one request.
 */
@Component({
  selector: 'fc-stats-payments',
  imports: [StatsView, TabList, TPipe],
  templateUrl: './payments.html',
  styleUrl: '../stats-tabs.css',
})
export class Payments {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the methods when it is missing or wrong). */
  readonly tab = input<string>();

  protected readonly active = computed(() => paymentsTabOf(this.tab()));
  protected readonly view = computed(() => PAYMENTS_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    PAYMENTS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.PAYMENTS.TAB.${id}`) })),
  );

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
