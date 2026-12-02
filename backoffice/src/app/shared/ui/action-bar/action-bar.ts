import { Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { IconName } from '../icon/icons';

/**
 * Nature of the message shown at the start of the {@link ActionBar}:
 * - `info`: neutral note;
 * - `success`: the operation succeeded;
 * - `error`: the operation failed and the operator must notice it.
 */
export type ActionBarMessageKind = 'info' | 'success' | 'error';

/**
 * Action bar of a page: the outcome of the last operation at the start, the buttons that conclude
 * the work on the page (save, cancel…) at the end. It is the one place of the save buttons of the
 * whole backoffice (ported from flood-ai's `app-action-bar`).
 *
 * The bar sticks to the bottom of the scrolling area (`position: sticky`) and, on a short page,
 * is pushed to the bottom of the visible area by `margin-top: auto`: the containers that lead to
 * it become growing flex columns through the `:has(fc-action-bar)` rules of `styles/base.css`.
 *
 * The message is an input (it always has the same shape: icon, short text, colored pill) and the
 * buttons are projected (they differ in every page). The `[actionBarStatus]` slot allows a start
 * area that is not a plain message. The message region (`role="status"`, `aria-live="polite"`)
 * is always in the DOM, so a screen reader announces the outcome of a save even when the focus
 * is elsewhere.
 *
 * ```html
 * <fc-action-bar [message]="outcome.message()" [messageKind]="outcome.kind()">
 *   <button fc-button type="submit" form="my-form">Salva</button>
 * </fc-action-bar>
 * ```
 */
@Component({
  selector: 'fc-action-bar',
  imports: [Icon],
  templateUrl: './action-bar.html',
  styleUrl: './action-bar.css',
})
export class ActionBar {
  /** Outcome message, already translated; `null` or blank means no message. */
  readonly message = input<string | null>(null);

  /** Nature of the message: decides the icon and the colors of the pill. */
  readonly messageKind = input<ActionBarMessageKind>('info');

  /** True when there is a text to show. */
  protected readonly hasMessage = computed(() => (this.message() ?? '').trim().length > 0);

  /** Icon of the pill, coherent with the kind (an outcome is never told by color alone). */
  protected readonly icon = computed<IconName>(() => {
    switch (this.messageKind()) {
      case 'success':
        return 'check';
      case 'error':
        return 'error';
      default:
        return 'info';
    }
  });
}
