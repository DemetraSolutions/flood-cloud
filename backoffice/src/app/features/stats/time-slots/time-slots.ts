import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsView } from '../stats-view';
import { StatsResult } from '../stats.types';
import { HeatMeasure, heatMeasureOf } from './heat-map';
import { StatsHeat } from './stats-heat';
import { StatsPlaceHours } from './stats-place-hours';
import { TIME_SLOTS_TABS, TIME_SLOTS_VIEWS, timeSlotsTabOf } from './time-slots-views';

/**
 * The time slots page (`stats/time-slots`): the sold by hour (from the opening of the first
 * store), by the time slots of the group (the sales outside every slot are "Fuori fascia") and as
 * a heat map of weekday by hour (of the sold, the sales, the average ticket, the covers or the
 * average per cover: `?heat=`), one tab each (in the URL, `?tab=`), under the shared filter bar.
 * The hours also have a chart per store (the 12 that sold the most) on a common scale. Each tab is
 * one request.
 */
@Component({
  selector: 'fc-stats-time-slots',
  imports: [StatsHeat, StatsPlaceHours, StatsView, TabList, TPipe],
  templateUrl: './time-slots.html',
  styleUrl: '../stats-tabs.css',
})
export class TimeSlots {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the hours when it is missing or wrong). */
  readonly tab = input<string>();

  /** The measure of the heat map (`?heat=`): the sold when it is missing or wrong. */
  readonly heat = input<string>();

  protected readonly active = computed(() => timeSlotsTabOf(this.tab()));
  protected readonly view = computed(() => TIME_SLOTS_VIEWS[this.active()]);
  protected readonly measure = computed(() => heatMeasureOf(this.heat()));
  /** The answers of the tab, for what the page draws itself (none while the tab is read). */
  protected readonly answers = linkedSignal<Readonly<Record<string, StatsResult>> | null>(() => {
    this.view();
    return null;
  });
  protected readonly heatAnswer = computed(() => this.answers()?.['heat'] ?? null);
  protected readonly tabs = computed<TabItem[]>(() =>
    TIME_SLOTS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.TIME_SLOTS.TAB.${id}`) })),
  );

  protected select(tab: string): void {
    this.go({ tab });
  }

  protected pickMeasure(measure: HeatMeasure): void {
    this.go({ heat: measure === 'revenue' ? null : measure });
  }

  private go(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
