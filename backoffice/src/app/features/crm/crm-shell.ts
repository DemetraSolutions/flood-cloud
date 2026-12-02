import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatsFilterBar } from '../stats/stats-filter-bar';
import { StatsFilters } from '../stats/stats-filters';
import { StatsFormat } from '../stats/stats-format';
import { CrmDefinitions } from './crm-definitions';

/**
 * Shell of the CRM (`groups/:groupId/crm`): the title, the links between its pages (overview,
 * customers, the tags, the segments and, for who may read contacts, the upcoming birthdays), the filter bar (period and
 * stores, no hours) and the area where each page appears. It provides the services the pages
 * share ({@link StatsFilters} and {@link StatsFormat}, the ones of the statistics) and the
 * definitions of the CRM ({@link CrmDefinitions}: catalog, tags and segments, in memory only), so
 * they live exactly as long as the section does and are dropped on logout. Nothing of the customers is kept here: every page reads
 * its own data and drops it when it is left.
 */
@Component({
  selector: 'fc-crm-shell',
  imports: [PageHeader, RouterLink, RouterLinkActive, RouterOutlet, StatsFilterBar, TPipe],
  providers: [StatsFilters, StatsFormat, CrmDefinitions],
  templateUrl: './crm-shell.html',
  styleUrl: './crm-shell.css',
})
export class CrmShell {
  protected readonly filters = inject(StatsFilters);
  private readonly session = inject(SessionService);

  /**
   * The birthdays are personal data of the contacts: the link is there only for who may read
   * contacts (the server decides, and answers `403` to anyone else).
   */
  protected readonly birthdays = computed(() => this.session.can('contacts:read'));

  constructor() {
    // The CRM has its own filters: the period and the stores, never the hours of a day.
    this.filters.scope.set('period');
  }
}
