import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { CUSTOMERS_TABS, CUSTOMERS_VIEWS, customersTabOf } from './customers-views';

/**
 * The customers page (`stats/customers`): the sold by customer (one row per customer, with the
 * number of different customers, what the sales with a customer sold and the ten best customers)
 * and by customer and store, one tab each (in the URL, `?tab=`), all under the shared filter bar.
 * The name of a customer is the one copied in the sale; the sales with no customer, with a
 * customer that has no registry entry and with a customer with no name have a row each.
 */
@Component({
  selector: 'fc-stats-customers',
  imports: [StatsView, TabList, TPipe],
  templateUrl: './customers.html',
  styleUrl: '../stats-tabs.css',
})
export class Customers {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the customers when it is missing or wrong). */
  readonly tab = input<string>();

  protected readonly active = computed(() => customersTabOf(this.tab()));
  protected readonly view = computed(() => CUSTOMERS_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    CUSTOMERS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.CUSTOMERS.TAB.${id}`) })),
  );

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
