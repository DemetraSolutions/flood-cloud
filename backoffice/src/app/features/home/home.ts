import { Component, computed, inject, input } from '@angular/core';
import { GroupContext } from '../../core/groups/group-context';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { LatestRelease } from '../releases/latest-release';
import { Dashboard } from '../stats/dashboard/dashboard';
import { HomeStatsFilters } from './home-stats-filters';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';

/**
 * Home page: users who can read the statistics and work on a group see the statistics dashboard
 * (opened on today; the tab is in the URL, `?tab=`); platform administrators and dealers also see
 * the latest release.
 */
@Component({
  selector: 'fc-home',
  imports: [Dashboard, LatestRelease, TPipe],
  providers: [{ provide: StatsFilters, useClass: HomeStatsFilters }, StatsFormat],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  private readonly session = inject(SessionService);
  private readonly context = inject(GroupContext);

  /** The dashboard tab of the URL. */
  readonly tab = input<string>();

  protected readonly showRelease = computed(() => {
    const role = this.session.me()?.role;
    return role === 'PSA' || role === 'D';
  });

  /** The user can read the statistics and has a working group: the dashboard is shown. */
  protected readonly showStats = computed(
    () => this.context.groupId() !== null && this.session.can('stats:read'),
  );
}
