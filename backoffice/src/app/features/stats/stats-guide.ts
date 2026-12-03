import { Component, computed, effect, inject, input } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { InfoContent } from '../../shared/ui/info-tooltip/info-content';
import { InfoTooltip } from '../../shared/ui/info-tooltip/info-tooltip';
import { Guide, StatsGuides } from './stats-guides';

/**
 * The info button of a statistic, to put next to its title: `<fc-stats-guide guide="dashboard.sales" />`.
 * It opens the guide (title and text) in the info panel and, at the bottom, the guides it
 * relates to as a list of native disclosures (`<details>`): each entry expands in place with its
 * own text. That is the simplest accessible option (no navigation state inside the panel, the
 * keyboard and screen readers get it for free). Draws nothing while the guide is absent (the
 * guides are loading, could not be read, or there is none with that id).
 *
 * It asks {@link StatsGuides} (a root service) to load the guides when it is drawn, which also
 * retries after a failed read.
 */
@Component({
  selector: 'fc-stats-guide',
  imports: [InfoContent, InfoTooltip, TPipe],
  templateUrl: './stats-guide.html',
  styleUrl: './stats-guide.css',
})
export class StatsGuide {
  private readonly guides = inject(StatsGuides);

  /** Id of the guide. */
  readonly guide = input.required<string>();

  constructor() {
    effect(() => this.guides.load());
  }

  protected readonly current = computed(() => this.guides.guide(this.guide()));

  /**
   * The guides related to one that exist (an id that is not among the guides is skipped).
   *
   * @param guide The guide whose glossary entries are wanted.
   */
  protected relatedOf(guide: Guide): Guide[] {
    return guide.related
      .map((id) => this.guides.guide(id))
      .filter((entry): entry is Guide => entry !== undefined);
  }
}
