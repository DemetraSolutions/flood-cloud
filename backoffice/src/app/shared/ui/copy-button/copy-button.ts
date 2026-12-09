import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../button/button';
import { Icon } from '../icon/icon';

/** Milliseconds after which the button shows "Copia" again. */
const FEEDBACK_MS = 2000;

/**
 * "Copia" button for a text shown on screen (a token, a command, a configuration block):
 * `<fc-copy-button [value]="command()" />`. The outcome (copied or not) is always stated in words,
 * on the button and in a polite live region, never by the icon alone; the accessible name is the
 * visible text (plus the optional hidden context); a refused clipboard is
 * therefore visible and announced, not silent. After two seconds the button goes back to "Copia".
 */
@Component({
  selector: 'fc-copy-button',
  imports: [Button, Icon, TPipe],
  templateUrl: './copy-button.html',
  styleUrl: './copy-button.css',
})
export class CopyButton {
  /** Text to put in the clipboard. */
  readonly value = input.required<string>();
  /**
   * Context appended to "Copia" for assistive technology only (already translated, for example
   * "il comando"): the accessible name is the visible text plus this, so it always contains it.
   */
  readonly label = input<string | null>(null);
  /** Emitted after a successful copy. */
  readonly copied = output<void>();

  protected readonly state = signal<'idle' | 'done' | 'failed'>('idle');
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearTimer());
  }

  /** Copies {@link value}, shows the outcome for two seconds and emits {@link copied} on success. */
  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.value());
      this.state.set('done');
      this.copied.emit();
    } catch {
      // The clipboard can be refused (permissions, insecure context): the state tells the user.
      this.state.set('failed');
    }
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.state.set('idle');
      this.timer = null;
    }, FEEDBACK_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
