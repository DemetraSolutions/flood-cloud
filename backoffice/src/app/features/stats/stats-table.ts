import { Component, input, output } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';

/**
 * A table of the statistics whose cells are already text: the first column names the row, the
 * others are numbers (aligned to the end), and the last line can be the totals. It shows a
 * skeleton while the data is read and an empty state when there are no rows. It scrolls
 * sideways inside its own box when it does not fit. A row with a key shows its name as a button
 * that emits the key (what it opens is up to the page).
 */
@Component({
  selector: 'fc-stats-table',
  imports: [EmptyState, Skeleton, TPipe],
  templateUrl: './stats-table.html',
  styleUrl: './stats-table.css',
})
export class StatsTable {
  /** Accessible name of the table. */
  readonly caption = input.required<string>();
  /** Headers of the columns (already translated). */
  readonly headers = input.required<readonly string[]>();
  /** The rows, one text per column. */
  readonly rows = input.required<readonly (readonly string[])[]>();
  /** The totals line, one text per column, `null` for none. */
  readonly totals = input<readonly string[] | null>(null);
  /** The data is being read. */
  readonly loading = input(false);
  /**
   * What each row opens: one value per row, `null` for a row that cannot be opened. Without it no
   * row can be opened.
   */
  readonly openKeys = input<readonly (string | null)[] | null>(null);
  /** The key of the row whose name the user activated. */
  readonly open = output<string>();

  /** The key of a row, `null` when it cannot be opened. */
  protected keyOf(index: number): string | null {
    return this.openKeys()?.[index] ?? null;
  }
}
