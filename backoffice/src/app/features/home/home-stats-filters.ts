import { computed, inject, Injectable } from '@angular/core';
import { GroupContext } from '../../core/groups/group-context';
import { StatsFilters } from '../stats/stats-filters';

/**
 * The filters of the statistics for a page outside `groups/:groupId` (the home): the group is the
 * working group of the user, not one of the URL.
 */
@Injectable()
export class HomeStatsFilters extends StatsFilters {
  private readonly context = inject(GroupContext);
  override readonly groupId = computed(() => this.routeGroupId() ?? this.context.groupId());
}
