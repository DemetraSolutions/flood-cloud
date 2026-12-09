import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { StatsResult } from '../stats.types';
import {
  PAYMENTS_TABS,
  PAYMENTS_VIEWS,
  paymentsTabOf,
  POS_TERMINALS_QUERY,
} from './payments-views';
import { StatsCommissionSimulator } from './stats-commission-simulator';

/**
 * The payments page (`stats/payments`): the methods of payment (by type of document, channel and
 * specific payment), the payments of the electronic invoices by method, the POS terminals, what is
 * left unpaid and the sales whose payments do not add up, and the credit notes and deferred invoices,
 * one tab each (in the URL, `?tab=`), all under the shared filter bar. Each tab is one request. The
 * commission simulator is a card the page draws itself in the tab of the terminals, from the answer
 * of a query of the page.
 */
@Component({
  selector: 'fc-stats-payments',
  imports: [StatsCommissionSimulator, StatsView, TabList, TPipe],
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

  /** The answer of the query of the terminals, `null` while there is none. */
  protected readonly terminals = signal<StatsResult | null>(null);

  /** An answer arrived: the simulator draws the terminals. */
  protected answered(results: Readonly<Record<string, StatsResult>>): void {
    this.terminals.set(results[POS_TERMINALS_QUERY] ?? null);
  }

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
