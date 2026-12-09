import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ManualNode } from './manual-visibility';

/** The chapter index of the manual: top level chapters with their children; the open one is marked as the current page. */
@Component({
  selector: 'fc-manual-nav',
  imports: [RouterLink],
  templateUrl: './manual-nav.html',
  styleUrl: './manual-nav.css',
})
export class ManualNav {
  /** The chapters the user may read, as a tree. */
  readonly tree = input.required<readonly ManualNode[]>();
  /** Id of the chapter being read. */
  readonly activeId = input<string | undefined>(undefined);
}
