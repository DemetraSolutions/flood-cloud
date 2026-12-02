import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { SALES_TABS, SALES_VIEWS, salesTabOf } from './sales-views';

/**
 * The sales page (`stats/sales`): the sold seen by store, by day, by document type, by payment
 * and by discount, one tab each (in the URL, `?tab=`), all under the shared filter bar (period,
 * hours and stores). Each tab is one request; credit notes and TD24 deferred invoices are shown
 * apart, never added to or taken from the sold.
 */
@Component({
  selector: 'fc-stats-sales',
  imports: [StatsView, TabList, TPipe],
  templateUrl: './sales.html',
  styleUrl: '../stats-tabs.css',
})
export class Sales {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the stores when it is missing or wrong). */
  readonly tab = input<string>();

  protected readonly active = computed(() => salesTabOf(this.tab()));
  protected readonly view = computed(() => SALES_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    SALES_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.SALES.TAB.${id}`) })),
  );

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
