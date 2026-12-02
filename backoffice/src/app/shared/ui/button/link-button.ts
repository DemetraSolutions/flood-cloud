import { Component, input } from '@angular/core';
import { ButtonVariant } from './button';

/**
 * Link styled as a button, for navigation actions in page headers:
 * `<a fc-button variant="secondary" routerLink="..">Indietro</a>`.
 * It shares the stylesheet of {@link Button}, so links and buttons look identical; being a link
 * it has no `loading` or `disabled` state.
 */
@Component({
  selector: 'a[fc-button]',
  template: '<ng-content />',
  styleUrl: './button.css',
  host: {
    '[attr.data-variant]': 'variant()',
  },
})
export class LinkButton {
  /** Visual variant. */
  readonly variant = input<ButtonVariant>('primary');
}
