import { Component, input } from '@angular/core';

/** A change against the reference: its text (with its sign), the arrow before it and whether it is for the better. */
export interface StatsChange {
  readonly text: string;
  readonly glyph: string;
  readonly tone: 'good' | 'bad' | 'none';
}

/**
 * The change of a number against the period of comparison, on the element it is put on: the arrow
 * (hidden from screen readers: the sign is in the text) and the percentage, coloured by whether it
 * is for the better (`data-tone`). The colour only reinforces what the text already says.
 *
 * @example
 * <dd fc-stats-delta [change]="figure.change"></dd>
 */
@Component({
  selector: '[fc-stats-delta]',
  template: `@if (change().glyph; as glyph) {
      <span aria-hidden="true">{{ glyph }}</span>
    }
    {{ change().text }}`,
  styleUrl: './stats-delta.css',
  host: { '[attr.data-tone]': 'change().tone' },
})
export class StatsDelta {
  /** The change to show. */
  readonly change = input.required<StatsChange>();
}
