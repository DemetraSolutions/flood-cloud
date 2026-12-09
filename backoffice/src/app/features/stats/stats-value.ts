import { Component, input } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';

/**
 * A number of the statistics, already formatted, or a dash when the data cannot tell it (with
 * "Non disponibile" for screen readers): never a 0 that is not one.
 *
 * @example
 * <fc-stats-value [text]="figure.value" />
 */
@Component({
  selector: 'fc-stats-value',
  imports: [TPipe],
  template: `@if (text(); as value) {
      <span>{{ value }}</span>
    } @else {
      <span aria-hidden="true">–</span>
      <span class="visually-hidden">{{ 'STATS.CARD.NOT_AVAILABLE' | t }}</span>
    }`,
  styles: ':host { display: inline; }',
})
export class StatsValue {
  /** The formatted value, `null` when it is not known. */
  readonly text = input<string | null>(null);
}
