import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { inlineText } from './manual-visibility';
import { ManualService } from './manual.service';
import { ManualHeading } from './manual.types';

/** The link a section heading carries to itself (`#`): it puts the section in the URL, to copy or share. */
@Component({
  selector: 'fc-manual-anchor',
  imports: [RouterLink],
  template: `<a
    class="anchor"
    [routerLink]="[]"
    [fragment]="heading().id"
    [attr.aria-label]="label()"
    (click)="manual.jump()"
  ></a>`,
  styles: `
    :host {
      display: inline;
    }

    .anchor {
      margin-inline-start: var(--space-2);
      color: var(--color-text-muted);
      text-decoration: none;
      opacity: 0;
    }

    .anchor::before {
      content: '#';
    }

    :host-context(h2:hover) .anchor,
    :host-context(h3:hover) .anchor,
    :host-context(h4:hover) .anchor,
    .anchor:focus-visible {
      opacity: 1;
    }

    /* Touch screens have no hover: the anchor stays visible. */
    @media (hover: none) {
      .anchor {
        opacity: 1;
      }
    }
  `,
})
export class ManualAnchor {
  private readonly i18n = inject(I18nService);
  protected readonly manual = inject(ManualService);

  /** The heading the link points at. */
  readonly heading = input.required<ManualHeading>();

  protected readonly label = computed(() =>
    this.i18n.t('MANUAL.SECTION_LINK', { title: inlineText(this.heading().inlines) }),
  );
}
