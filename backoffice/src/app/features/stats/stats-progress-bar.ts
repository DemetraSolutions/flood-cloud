import { Component, computed, input, output } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { StatsProgress as Progress } from './stats-stream';

/**
 * Progress of a statistics extraction: a progress bar, "Elaborazione: blocco n di m" and an
 * "Annulla" button (`cancel`). `n` is the block being computed (the completed ones plus one,
 * never above `m`). Before the server has said how many blocks there are (`progress` is `null`
 * or has no blocks) the bar is indeterminate. Hidden on paper.
 *
 * @example
 * <fc-stats-progress-bar [progress]="stats.progress()" (cancel)="stats.cancel()" />
 */
@Component({
  selector: 'fc-stats-progress-bar',
  imports: [Button, TPipe],
  templateUrl: './stats-progress-bar.html',
  styleUrl: './stats-progress-bar.css',
  host: { role: 'status' },
})
export class StatsProgressBar {
  /** How far the extraction is, `null` before the first line of the server. */
  readonly progress = input<Progress | null>(null);
  /** The user asks to stop. */
  readonly cancel = output();

  /** Blocks done, block in course and number of blocks, `null` while unknown. */
  protected readonly block = computed(() => {
    const progress = this.progress();
    return progress === null || progress.total <= 0
      ? null
      : {
          done: progress.done,
          current: Math.min(progress.done + 1, progress.total),
          total: progress.total,
        };
  });
}
