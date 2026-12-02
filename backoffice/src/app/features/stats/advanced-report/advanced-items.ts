import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { StatsFormat } from '../stats-format';
import { StatsTable } from '../stats-table';
import { itemTable, itemTitle, ReportItem, ReportTexts } from './advanced-report-views';

/** Items that have a one-line explanation under the title (dictionary key). */
const NOTES: Readonly<Partial<Record<string, string>>> = {
  channels: 'STATS.ADVANCED.NOTE.channels',
  settlement: 'STATS.ADVANCED.NOTE.settlement',
};

/** One item of the report as it is shown. */
interface Shown {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * The items of one block of the advanced report, each a title, an explanation when it has one and
 * a table: an item of one row of values is a table of measure and value, an item by a dimension
 * has a line per value and a column per measure. Every text is the one of the other pages of the
 * statistics (names, coded values, "none" texts), in the currency of the group.
 */
@Component({
  selector: 'fc-stats-advanced-items',
  imports: [StatsTable, TPipe],
  templateUrl: './advanced-items.html',
  styleUrl: './advanced-items.css',
})
export class AdvancedItems {
  private readonly i18n = inject(I18nService);
  private readonly format = inject(StatsFormat);

  /** The items of the block, in the order of the server. */
  readonly items = input.required<readonly ReportItem[]>();

  private readonly texts: ReportTexts = {
    t: (key, params) => this.i18n.t(key, params),
    dimension: (dimension, row) => this.format.dimension(dimension, row),
    money: (value) => this.format.money(value),
    quantity: (value) => this.format.quantity(value),
  };

  protected readonly shown = computed<readonly Shown[]>(() =>
    this.items().map((item) => {
      const note = NOTES[item.id];
      return {
        id: item.id,
        title: itemTitle(item.id, this.texts),
        note: note ?? null,
        ...itemTable(item, this.texts),
      };
    }),
  );
}
