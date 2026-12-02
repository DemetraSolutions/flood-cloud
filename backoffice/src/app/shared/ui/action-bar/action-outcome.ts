import { DestroyRef, inject, Service, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { ActionBarMessageKind } from './action-bar';

/**
 * Outcome of the last save, shown by the {@link ActionBar} of the current page (replaces the
 * toast for the saves). One message for the whole application: only one page is visible at a time.
 *
 * - The message is cleared when a new save starts and when the operator edits the form again
 *   (`(input)` and `(change)` of the form call {@link ActionOutcome.clear}).
 * - A message survives exactly one navigation when it is set with `carry` (a creation that moves
 *   to the page of the new record); any other navigation clears it.
 *
 * ```html
 * <fc-action-bar [message]="outcome.message()" [messageKind]="outcome.kind()"> … </fc-action-bar>
 * ```
 */
@Service()
export class ActionOutcome {
  private readonly text = signal<string | null>(null);
  private readonly nature = signal<ActionBarMessageKind>('info');
  private carried = false;

  /** Text to show, already translated; `null` when there is none. */
  readonly message = this.text.asReadonly();

  /** Nature of the text. */
  readonly kind = this.nature.asReadonly();

  constructor() {
    const subscription = inject(Router).events.subscribe((event) => {
      if (!(event instanceof NavigationEnd)) {
        return;
      }
      if (this.carried) {
        this.carried = false;
      } else {
        this.clear();
      }
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  /**
   * Shows a success outcome.
   *
   * @param message Text to show (already translated).
   * @param carry Keep it through the next navigation (a creation that opens the new record).
   */
  success(message: string, carry = false): void {
    this.set('success', message, carry);
  }

  /** Shows a failure outcome. */
  error(message: string): void {
    this.set('error', message, false);
  }

  /** Shows a neutral note. */
  info(message: string): void {
    this.set('info', message, false);
  }

  /** Removes the message. */
  clear(): void {
    this.text.set(null);
    this.carried = false;
  }

  private set(kind: ActionBarMessageKind, message: string, carry: boolean): void {
    this.nature.set(kind);
    this.text.set(message);
    this.carried = carry;
  }
}
