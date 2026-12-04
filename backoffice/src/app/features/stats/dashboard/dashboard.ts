import { Component, computed, DestroyRef, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../../core/i18n/language';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsFilters } from '../stats-filters';
import { StatsView } from '../stats-view';
import { DASHBOARD_TABS, DASHBOARD_VIEWS, DashboardTab, dashboardTabOf } from './dashboard-views';
import { TodayPace } from './today-pace';

const PANEL = 'stats-dashboard-panel';

/** The name of a month with a capital letter ("novembre" is "Novembre"). */
function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The dashboard (`stats`, the first page of the statistics, also shown on the home page):
 * a tab per period (today, yesterday, this week, the current and the previous month, the year),
 * each one read with one request whose period the server resolves per store (today also shows
 * {@link TodayPace}: its figures and chart by hour against the last four weeks). The tab is in the
 * URL (`?tab=`); the filter bar only keeps the stores (the period is the tab's). While the
 * page is open the bar hides the dates and hours. It needs {@link StatsFilters} and
 * {@link StatsFormat}: the statistics shell or the home page provide them.
 */
@Component({
  selector: 'fc-stats-dashboard',
  imports: [StatsView, TabList, TodayPace, TPipe],
  templateUrl: './dashboard.html',
  styleUrl: '../stats-tabs.css',
})
export class Dashboard {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The tab of the URL (the default tab when it is missing or wrong). */
  readonly tab = input<string>();
  /** The tab shown when the URL names none: the current month on the statistics page, today on the home. */
  readonly defaultTab = input<DashboardTab>('thisMonth');

  protected readonly active = computed(() => dashboardTabOf(this.tab(), this.defaultTab()));
  protected readonly view = computed(() => DASHBOARD_VIEWS[this.active()]);
  protected readonly panelId = PANEL;
  protected readonly tabs = computed<TabItem[]>(() => {
    const language = this.i18n.language() ?? DEFAULT_LANGUAGE;
    const now = new Date();
    const month = (offset: number) =>
      capitalized(
        formatDate(new Date(now.getFullYear(), now.getMonth() + offset, 1), language, {
          month: 'long',
        }),
      );
    const label: Record<(typeof DASHBOARD_TABS)[number], string> = {
      today: this.i18n.t('STATS.PERIOD.TODAY'),
      yesterday: this.i18n.t('STATS.PERIOD.YESTERDAY'),
      thisWeek: this.i18n.t('STATS.DASHBOARD.WEEK'),
      thisMonth: month(0),
      previousMonth: month(-1),
      thisYear: this.i18n.t('STATS.DASHBOARD.YEAR', { year: now.getFullYear() }),
    };
    return DASHBOARD_TABS.map((id) => ({ id, label: label[id] }));
  });

  constructor() {
    const filters = inject(StatsFilters);
    filters.scope.set('places');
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
