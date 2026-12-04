import { NgTemplateOutlet } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { StatsChange, StatsDelta } from './stats-delta';

/**
 * A cell with more than its text: a bar that shows the share it stands for, a change with its
 * direction, or a value with its change against the reference under it.
 */
export interface TableCell {
  /** The text of the cell. */
  readonly text: string;
  /** The share of a whole the text stands for, 0 to 1: drawn as a bar behind the text (the text carries the number, the bar is only a picture). */
  readonly bar?: number;
  /** A change: the mark before the text (an arrow, empty for none) and whether it is for the better or the worse. */
  readonly change?: { readonly glyph: string; readonly tone: 'good' | 'bad' | 'none' };
  /** The change of the value against the reference, written under it (comparing, on a measure other than the main one). */
  readonly delta?: StatsChange;
}

/**
 * A table of the statistics whose cells are already text: the first column names the row, the
 * others are numbers (aligned to the end), and the last line can be the totals. It shows a
 * skeleton while the data is read and an empty state when there are no rows. It scrolls
 * sideways inside its own box when it does not fit. A value can carry its change against the
 * reference under it, so a compared table keeps one column per measure. A row with a key shows its name as a button
 * that emits the key (what it opens is up to the page).
 */
@Component({
  selector: 'fc-stats-table',
  imports: [EmptyState, NgTemplateOutlet, Skeleton, StatsDelta, TPipe],
  templateUrl: './stats-table.html',
  styleUrl: './stats-table.css',
})
export class StatsTable {
  /** Accessible name of the table. */
  readonly caption = input.required<string>();
  /** Headers of the columns (already translated). */
  readonly headers = input.required<readonly string[]>();
  /** The rows, one text (or {@link TableCell}) per column. */
  readonly rows = input.required<readonly (readonly (string | TableCell)[])[]>();
  /** The totals line, one text (or {@link TableCell}) per column, `null` for none. */
  readonly totals = input<readonly (string | TableCell)[] | null>(null);
  /** The data is being read. */
  readonly loading = input(false);
  /**
   * What each row opens: one value per row, `null` for a row that cannot be opened. Without it no
   * row can be opened.
   */
  readonly openKeys = input<readonly (string | null)[] | null>(null);
  /** The key of the row whose name the user activated. */
  readonly open = output<string>();

  /** A cell as a {@link TableCell}. */
  protected cellOf(cell: string | TableCell): TableCell {
    return typeof cell === 'string' ? { text: cell } : cell;
  }

  /** The width of the bar of a cell, in percent of the cell (never outside 0 to 100). */
  protected barWidth(bar: number): number {
    return Math.min(1, Math.max(0, bar)) * 100;
  }

  /** The key of a row, `null` when it cannot be opened. */
  protected keyOf(index: number): string | null {
    return this.openKeys()?.[index] ?? null;
  }
}
