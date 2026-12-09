import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { QUICK_HELP } from '../../../core/help/quick-help';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { InfoContent } from '../info-tooltip/info-content';
import { InfoTooltip } from '../info-tooltip/info-tooltip';

/** Router link of a chapter of the manual. */
const MANUAL_ROUTE = '/manual';

/**
 * The "?" button of a function: a short explanation in the same anchored panel as the "Come
 * leggere" of the statistics ({@link InfoTooltip} with {@link InfoContent}), from the registry
 * {@link QUICK_HELP}. It shows the title and the paragraphs and, when the help names a chapter of
 * the manual, an "Approfondisci nel manuale" link.
 *
 * The button is placed only on pages and tabs the user is already on, so it needs no visibility
 * check. An id without a help renders nothing.
 *
 * ```html
 * <fc-quick-help entryId="trash" />
 * ```
 */
@Component({
  selector: 'fc-quick-help',
  imports: [InfoContent, InfoTooltip, RouterLink, TPipe],
  templateUrl: './quick-help.html',
  styleUrl: './quick-help.css',
})
export class QuickHelpButton {
  private readonly i18n = inject(I18nService);

  /** Id of the search entry whose help is shown. */
  readonly entryId = input.required<string>();

  /** The help of the entry, ready to draw; `undefined` when the entry has none. */
  protected readonly view = computed(() => {
    const help = QUICK_HELP[this.entryId()];
    if (help === undefined) {
      return undefined;
    }
    return {
      title: this.i18n.t(help.titleKey),
      text: help.bodyKeys.map((key) => this.i18n.t(key)).join('\n'),
      link: help.manual === undefined ? undefined : `${MANUAL_ROUTE}/${help.manual.chapter}`,
      fragment: help.manual?.section,
    };
  });
}
