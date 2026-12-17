import { Component, computed, inject, input } from '@angular/core';
import { GroupContext } from '../../core/groups/group-context';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { LatestRelease } from '../releases/latest-release';
import { Dashboard } from '../stats/dashboard/dashboard';
import { HomeActivations } from './home-activations';
import { HomeCounters } from './home-counters';
import { HomeIntegratorAlert } from './home-integrator-alert';
import { HomeRecentActivity } from './home-recent-activity';
import { HomeStatsFilters } from './home-stats-filters';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';

/**
 * Home page, in this order: the welcome, the alert about the integrators authorized on behalf of
 * a group administrator (SA only), the counters, the trend of the activations (platform
 * administrators and dealers), the statistics dashboard (users who can read the statistics and
 * work on a group, opened on today; the tab is in the URL, `?tab=`), the recent activity (users
 * who can read the activity log) and, for platform administrators and dealers, the latest
 * release. Every box loads, fails and is empty on its own.
 */
@Component({
  selector: 'fc-home',
  imports: [
    Dashboard,
    HomeActivations,
    HomeCounters,
    HomeIntegratorAlert,
    HomeRecentActivity,
    LatestRelease,
    TPipe,
  ],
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
