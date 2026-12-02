import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { GroupFeatures } from '../../core/groups/group-features';
import { TPipe } from '../../core/i18n/t-pipe';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatsFilterBar } from './stats-filter-bar';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';

/**
 * Shell of the statistics (`groups/:groupId/stats`): the title, the links between the pages of the
 * section (the filters travel with them; the tobaccos, games and monopoly page only for the groups
 * with that module), the filter bar and the area where each page appears. It provides the services the pages share ({@link StatsFilters}
 * and {@link StatsFormat}), so they live exactly as long as the section does.
 */
@Component({
  selector: 'fc-stats-shell',
  imports: [PageHeader, RouterLink, RouterLinkActive, RouterOutlet, StatsFilterBar, TPipe],
  providers: [StatsFilters, StatsFormat],
  templateUrl: './stats-shell.html',
  styleUrl: './stats-shell.css',
})
export class StatsShell {
  protected readonly filters = inject(StatsFilters);
  private readonly features = inject(GroupFeatures);

  /** The group has the tobaccos, games and monopoly module: its page is in the links. */
  protected readonly tgm = computed(() =>
    this.features.enabledFor(this.filters.groupId(), 'tobaccosGamesMonopoly'),
  );
}
