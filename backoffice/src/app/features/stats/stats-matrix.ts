import { NgTemplateOutlet } from '@angular/common';
import { Component, input } from '@angular/core';

/** A cell of {@link StatsMatrix}: the figure, a smaller line under it and how intense its colour is. */
export interface MatrixCell {
  /** The figure (already formatted). */
  readonly text: string;
  /** What is written under it (a share, a quantity), none when absent. */
  readonly detail?: string;
  /** Intensity of the colour behind the cell, 0 to 1 (never outside it); none for a plain cell. */
  readonly level?: number;
}

/** A line of {@link StatsMatrix}: its name, a cell per column (`null` where there is no figure) and its total. */
export interface MatrixRow {
  readonly label: string;
  readonly cells: ReadonlyArray<MatrixCell | null>;
  readonly total: MatrixCell;
}

/** The totals line of {@link StatsMatrix}: its name, the total of each column and the grand total. */
export interface MatrixTotals {
  readonly label: string;
  readonly cells: readonly MatrixCell[];
  readonly total: MatrixCell;
}

/**
 * A table of figures with a dimension down the side and another across the top, the total of each
 * line at its end and, optionally, a totals line. A cell has its figure, an optional line under it
 * and a background whose intensity follows `level`: the intensity only reinforces what the text
 * already says. A cell with no figure shows a dash. The table has the headers of its columns and
 * rows (`scope`), so a screen reader reads each figure with its row and its column, and it scrolls
 * sideways inside its own box when it does not fit.
 *
 * @example
 * <fc-stats-matrix caption="Venduto" corner="Prodotto" totalLabel="Totale" [columns]="['Roma']" [rows]="rows" />
 */
@Component({
  selector: 'fc-stats-matrix',
  imports: [NgTemplateOutlet],
  templateUrl: './stats-matrix.html',
  styleUrl: './stats-matrix.css',
})
export class StatsMatrix {
  /** Accessible name of the table. */
  readonly caption = input.required<string>();
  /** Header of the column of the names of the lines. */
  readonly corner = input.required<string>();
  /** Header of the column of the totals of the lines. */
  readonly totalLabel = input.required<string>();
  /** Headers of the columns (already translated). */
  readonly columns = input.required<readonly string[]>();
  /** The lines. */
  readonly rows = input.required<readonly MatrixRow[]>();
  /** The totals line (its `label` names it), `null` for none. */
  readonly totals = input<MatrixTotals | null>(null);

  /** What a cell with no figure shows. */
  protected readonly none = '–';

  /** The intensity of a cell, kept between 0 and 1. */
  protected levelOf(cell: MatrixCell): number {
    return Math.min(1, Math.max(0, cell.level ?? 0));
  }
}
