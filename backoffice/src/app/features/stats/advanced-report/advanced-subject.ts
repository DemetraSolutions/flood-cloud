import { Component, input, linkedSignal } from '@angular/core';
import { DayRange } from '../stats-period';
import { AdvancedItems } from './advanced-items';
import { ReportItem } from './advanced-report-views';

/**
 * One subject of the advanced report (the grand total, a company, a place, a day of a place): a
 * disclosure with the cards of its items (see {@link AdvancedItems}; each carries the name of the
 * subject and the days). The cards are drawn the first time it is opened, so a report with many
 * places and days stays light; what the subject projects with the attribute `notice` (the
 * warnings about the whole report) goes before its cards, anything else (the days of a place)
 * after them.
 */
@Component({
  selector: 'fc-stats-advanced-subject',
  imports: [AdvancedItems],
  templateUrl: './advanced-subject.html',
  styleUrl: './advanced-subject.css',
})
export class AdvancedSubject {
  /** Name of the subject (already translated). */
  readonly title = input.required<string>();
  /** Its items. */
  readonly items = input.required<readonly ReportItem[]>();
  /** The days the report covers, shown under the title of each card; `null` when unknown. */
  readonly period = input<DayRange | null>(null);
  /** Whether it starts open. */
  readonly opened = input(false);

  /** Whether the tables have been asked for (the subject was opened once). */
  protected readonly drawn = linkedSignal(() => this.opened());

  protected onToggle(event: Event): void {
    if ((event.target as HTMLDetailsElement).open) {
      this.drawn.set(true);
    }
  }
}
