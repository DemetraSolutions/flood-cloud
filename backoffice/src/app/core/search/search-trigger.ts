import { Component, inject } from '@angular/core';
import { Icon } from '../../shared/ui/icon/icon';
import { TPipe } from '../i18n/t-pipe';
import { SearchLauncher } from './search-launcher';

/**
 * The button of the header that opens the global search: it looks like a search field (an icon
 * button on small screens) and shows the keyboard shortcut. It only uses {@link SearchLauncher},
 * so it can live in the eagerly loaded shell without pulling in the search index.
 */
@Component({
  selector: 'fc-search-trigger',
  imports: [Icon, TPipe],
  templateUrl: './search-trigger.html',
  styleUrl: './search-trigger.css',
})
export class SearchTrigger {
  protected readonly search = inject(SearchLauncher);
}
