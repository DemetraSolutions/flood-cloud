import { Component, computed, DestroyRef, effect, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsFilters } from '../stats-filters';
import { StatsView } from '../stats-view';
import { SALES_TABS, SALES_VIEWS, salesTabOf, SEASONALITY_TAB } from './sales-views';
import { StatsAnomalies } from './stats-anomalies';
import { StatsItemsPerSale } from './stats-items-per-sale';
import { StatsPlacesScatter } from './stats-places-scatter';
import { StatsSeasonality } from './stats-seasonality';
import { StatsTypesOverTime } from './stats-types-over-time';
import { StatsWeekdayProfile } from './stats-weekday-profile';

/**
 * The sales page (`stats/sales`): the sold seen by store, by day, by document type, by payment,
 * by discount, by season and by room, one tab each (in the URL, `?tab=`), all under the shared
 * filter bar (period, hours and stores). Each tab is one request; credit notes and TD24 deferred
 * invoices are shown apart, never added to or taken from the sold. The cards of the stores
 * (scatter, articles per sale) and of the days (average weekday, anomalous days) are projected in
 * the page of their tab: they draw what the view of the server derived. The seasonality is a card
 * of its own with a request of its own (the last twelve months): while it is open the filter bar
 * only keeps the stores.
 */
@Component({
  selector: 'fc-stats-sales',
  imports: [
    StatsAnomalies,
    StatsItemsPerSale,
    StatsPlacesScatter,
    StatsSeasonality,
    StatsTypesOverTime,
    StatsView,
    StatsWeekdayProfile,
    TabList,
    TPipe,
  ],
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
  /** What the tab asks and shows; none for the seasonality, which has a card of its own. */
  protected readonly view = computed(() => {
    const tab = this.active();
    return tab === SEASONALITY_TAB ? null : SALES_VIEWS[tab];
  });
  protected readonly tabs = computed<TabItem[]>(() =>
    SALES_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.SALES.TAB.${id}`) })),
  );

  constructor() {
    const filters = inject(StatsFilters);
    // The seasonality reads the last twelve months: the filter bar keeps only the stores.
    effect(() => filters.scope.set(this.active() === SEASONALITY_TAB ? 'places' : 'full'));
    inject(DestroyRef).onDestroy(() => filters.scope.set('full'));
  }

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
