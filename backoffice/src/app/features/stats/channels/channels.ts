import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsHourMatrix } from '../stats-hour-matrix';
import { StatsView } from '../stats-view';
import { StatsResult } from '../stats.types';
import {
  CHANNELS_TABS,
  CHANNELS_VIEWS,
  channelsTabOf,
  ORDER_TYPE_HOUR_QUERY,
} from './channels-views';

/**
 * The channels page (`stats/channels`), one tab each (in the URL, `?tab=`), all under the shared
 * filter bar: the sold by how the order came in (counter, table, reservation, delivery, pickup, eat
 * in) with the sales and the average ticket of each (the rows by store and channel summed by
 * channel) and, by store and channel, the sales, the average ticket and the sold; and the
 * deliveries, by delivery user and by type of order and hour. Each sale counts in exactly one
 * channel. The sold by type of order and hour is a card the page draws itself in the tab of the
 * deliveries, from the answer of a query of the page.
 */
@Component({
  selector: 'fc-stats-channels',
  imports: [StatsHourMatrix, StatsView, TabList, TPipe],
  templateUrl: './channels.html',
  styleUrl: '../stats-tabs.css',
})
export class Channels {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the mix of the channels when it is missing or wrong). */
  readonly tab = input<string>();

  protected readonly active = computed(() => channelsTabOf(this.tab()));
  protected readonly view = computed(() => CHANNELS_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    CHANNELS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.CHANNELS.TAB.${id}`) })),
  );

  /** The answer of the query of the sold by type of order and hour, `null` while there is none. */
  protected readonly hours = signal<StatsResult | null>(null);

  /** An answer arrived: the card of the hours draws its query. */
  protected answered(results: Readonly<Record<string, StatsResult>>): void {
    this.hours.set(results[ORDER_TYPE_HOUR_QUERY] ?? null);
  }

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
