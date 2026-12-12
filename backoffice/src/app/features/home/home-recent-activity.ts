import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { WidgetCard } from '../../shared/ui/widget-card/widget-card';
import {
  activityActionLabel,
  activityActorName,
  activityOutcomeLabel,
  OUTCOME_TONES,
} from '../activity-log/activity-labels';
import { ActivityEntry } from '../activity-log/activity-log.types';
import { boxError, boxState } from './home-box';

/** How many entries the box shows. */
export const RECENT_ACTIVITY_LIMIT = 10;

/**
 * "Attività recenti" of the Home, for users who can read the activity log: its latest entries
 * with when, who, what and the outcome, labelled as the log page does, and a link to the whole
 * log. It loads, fails (with a retry) and is empty on its own.
 */
@Component({
  selector: 'fc-home-recent-activity',
  imports: [RouterLink, StatusBadge, TPipe, WidgetCard],
  templateUrl: './home-recent-activity.html',
  styleUrl: './home-recent-activity.css',
})
export class HomeRecentActivity {
  private readonly session = inject(SessionService);
  private readonly i18n = inject(I18nService);

  /** Whether the user can read the activity log. */
  readonly visible = computed(() => this.session.can('activityLog:read'));

  protected readonly resource = httpResource<ApiPage<ActivityEntry>>(() =>
    this.visible()
      ? { url: '/v1/activity-log', params: { limit: RECENT_ACTIVITY_LIMIT } }
      : undefined,
  );
  protected readonly state = boxState(
    this.resource,
    () => this.resource.value()!.data.length === 0,
  );
  protected readonly error = boxError(this.resource, this.i18n);

  protected readonly rows = computed(() =>
    this.resource.hasValue()
      ? this.resource.value()!.data.map((entry) => ({
          id: entry.id,
          at: entry.at,
          when: formatDate(entry.at, this.i18n.locale(), {
            dateStyle: 'short',
            timeStyle: 'medium',
          }),
          actor: activityActorName(this.i18n, entry.actor),
          action: activityActionLabel(this.i18n, entry.action),
          outcome: activityOutcomeLabel(this.i18n, entry.outcome),
          tone: OUTCOME_TONES[entry.outcome],
        }))
      : [],
  );
}
