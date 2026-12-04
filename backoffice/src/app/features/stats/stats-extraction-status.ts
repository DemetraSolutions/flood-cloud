import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { blockOf } from './stats-progress-bar';
import { StatsProgress } from './stats-stream';

/** Seconds of waiting after which the card explains why the extraction takes long. */
export const LONG_WAIT_SECONDS = 5;

/**
 * Elapsed time as `m:ss`.
 *
 * @param seconds Whole seconds elapsed.
 */
export function clockOf(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * The wait of a statistics extraction, in the body of the card of a block in place of its content:
 * "Calcolo in corso" with the time elapsed, the blocks of the server ("Elaborazione: blocco n di
 * m", an indeterminate bar before the server says how many), after {@link LONG_WAIT_SECONDS}
 * seconds why it takes long, a skeleton of what will come and "Annulla" (`cancel`). A cancelled
 * extraction shows that it was cancelled, with "Riprova" (`retry`). It only draws what it is given:
 * the page has one extraction, and every card shows the same one.
 *
 * Accessibility: the sentence and the explanation are `role="status"` regions (announced once);
 * the clock stays out of them, so a screen reader does not announce every second. A page with
 * many cards announces the wait in one of them only (`announce`): the others show the same words
 * without a live region.
 *
 * @example
 * <fc-stats-extraction-status [progress]="progress()" [cancelled]="cancelled()" (cancel)="…" (retry)="…" />
 */
@Component({
  selector: 'fc-stats-extraction-status',
  imports: [Button, TPipe],
  templateUrl: './stats-extraction-status.html',
  styleUrl: './stats-extraction-status.css',
})
export class StatsExtractionStatus {
  /** How far the extraction is, `null` before the first line of the server. */
  readonly progress = input<StatsProgress | null>(null);
  /** The user cancelled the extraction. */
  readonly cancelled = input(false);
  /** The words are live regions (`role="status"`): `false` for every card of a page but one. */
  readonly announce = input(true);
  /** The user asks to stop the extraction. */
  readonly cancel = output();
  /** The user asks to start it again after a cancel. */
  readonly retry = output();

  /** Seconds of the current wait (back to 0 while cancelled). */
  protected readonly elapsed = signal(0);
  protected readonly clock = computed(() => clockOf(this.elapsed()));
  protected readonly longWait = computed(() => this.elapsed() >= LONG_WAIT_SECONDS);
  protected readonly block = computed(() => blockOf(this.progress()));

  constructor() {
    const timer = setInterval(
      () => (this.cancelled() ? this.elapsed.set(0) : this.elapsed.update((value) => value + 1)),
      1000,
    );
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
