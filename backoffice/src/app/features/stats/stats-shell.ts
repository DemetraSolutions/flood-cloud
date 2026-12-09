import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TPipe } from '../../core/i18n/t-pipe';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatsFilterBar } from './stats-filter-bar';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';

/**
 * Shell of the statistics (`groups/:groupId/stats`): the title, the filter bar and the area where
 * each page appears (the links between the pages are the children of "Statistiche" in the side
 * menu). It provides the services the pages share ({@link StatsFilters}, and {@link StatsFormat}),
 * so they live exactly as long as the section does.
 */
@Component({
  selector: 'fc-stats-shell',
  imports: [PageHeader, RouterOutlet, StatsFilterBar, TPipe],
  providers: [StatsFilters, StatsFormat],
  templateUrl: './stats-shell.html',
  styleUrl: './stats-shell.css',
})
export class StatsShell {}
