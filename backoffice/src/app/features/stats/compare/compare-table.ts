import { Component, input } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { EmptyState } from '../../../shared/ui/empty-state/empty-state';
import { Skeleton } from '../../../shared/ui/skeleton/skeleton';
import { CompareLine, DeltaCell, TREND_GLYPHS } from './compare-views';

/**
 * A table of the comparison: the name of each row, then A, B, the difference `B − A` and the
 * change in percent. Differences carry their sign and a glyph (up, down, equal) besides the colour
 * (green for the better, red for the worse), so they read the same without colour. It shows a
 * skeleton while the data is read and an empty state when there are no rows; it scrolls sideways
 * inside its own box when it does not fit.
 */
@Component({
  selector: 'fc-stats-compare-table',
  imports: [EmptyState, Skeleton, TPipe],
  templateUrl: './compare-table.html',
  styleUrl: './compare-table.css',
})
export class CompareTable {
  /** Accessible name of the table. */
  readonly caption = input.required<string>();
  /** Header of the first column. */
  readonly heading = input.required<string>();
  /** The rows. */
  readonly lines = input.required<readonly CompareLine[]>();
  /** The data is being read. */
  readonly loading = input(false);

  protected glyph(cell: DeltaCell): string {
    return TREND_GLYPHS[cell.trend];
  }
}
