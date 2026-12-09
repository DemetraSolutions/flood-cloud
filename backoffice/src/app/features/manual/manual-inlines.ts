import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ManualHref, ManualService } from './manual.service';
import { ManualInline, ManualLinkTarget } from './manual.types';

/**
 * Draws inline content of the manual (text, emphasis, code, line breaks and internal links)
 * with templates only, never as HTML. A link to something the user may not see is drawn as its
 * plain text. Each inline type has its own case and the `switch` is closed with `default never`,
 * so a new type fails to compile until it is drawn.
 */
@Component({
  selector: 'fc-manual-inlines',
  imports: [RouterLink],
  templateUrl: './manual-inlines.html',
  styleUrl: './manual-inlines.css',
})
export class ManualInlines {
  private readonly manual = inject(ManualService);

  /** The inline content to draw. */
  readonly inlines = input.required<readonly ManualInline[]>();

  /** Where each link of this level leads, `undefined` when the user may not follow it. */
  protected readonly hrefs = computed(() => {
    const map = new Map<ManualLinkTarget, ManualHref | undefined>();
    for (const inline of this.inlines()) {
      if (inline.type === 'link') {
        map.set(inline.target, this.manual.resolve(inline.target));
      }
    }
    return map;
  });

  /** A click on a link to a section: the page scrolls to it even if the URL does not change. */
  protected followed(href: ManualHref): void {
    if (href.fragment !== undefined) {
      this.manual.jump();
    }
  }
}
