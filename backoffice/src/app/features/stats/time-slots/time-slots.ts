import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { TIME_SLOTS_TABS, TIME_SLOTS_VIEWS, timeSlotsTabOf } from './time-slots-views';

/**
 * The time slots page (`stats/time-slots`): the sold by hour (from the opening of the first
 * store), by the time slots of the group (the sales outside every slot are "Fuori fascia") and as
 * a heat map of weekday by hour, one tab each (in the URL, `?tab=`), under the shared filter bar.
 * Each tab is one request.
 */
@Component({
  selector: 'fc-stats-time-slots',
  imports: [StatsView, TabList, TPipe],
  templateUrl: './time-slots.html',
  styleUrl: '../stats-tabs.css',
})
export class TimeSlots {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the hours when it is missing or wrong). */
  readonly tab = input<string>();

  protected readonly active = computed(() => timeSlotsTabOf(this.tab()));
  protected readonly view = computed(() => TIME_SLOTS_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    TIME_SLOTS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.TIME_SLOTS.TAB.${id}`) })),
  );

  protected select(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
