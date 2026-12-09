import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardSpan } from '../../../shared/ui/widget-card/widget-card';
import { StatsExportApi } from '../stats-export-api';
import { csvOf, fileNameOf } from '../stats-export-csv';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { DayRange } from '../stats-period';
import { StatsTable } from '../stats-table';
import {
  itemGuide,
  itemSpans,
  itemTable,
  itemTitle,
  ReportItem,
  ReportTexts,
} from './advanced-report-views';

/** Items that have a one-line explanation under the title (dictionary key). */
const NOTES: Readonly<Partial<Record<string, string>>> = {
  channels: 'STATS.ADVANCED.NOTE.channels',
  settlement: 'STATS.ADVANCED.NOTE.settlement',
};

/** The media type of a CSV made on the page. */
const CSV_TYPE = 'text/csv;charset=utf-8';

/** One item of the report as it is shown. */
interface Shown {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  /** The guide of the item, `null` when this version does not know the item. */
  readonly guide: string | null;
  readonly span: WidgetCardSpan;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * The items of one block of the advanced report, each a card of a grid: the title with, under it,
 * the subject and the period it is for, the info button of its guide (when this version knows the
 * item), an explanation when it has one, a table and "Esporta CSV" of that table. An item of one
 * row of values is a table of measure and value and goes two by two with its neighbour; an item by
 * a dimension has a line per value and a column per measure and takes the row. Every text is the
 * one of the other pages of the statistics (names, coded values, "none" texts), in the currency of
 * the group; the CSV has the same texts the table shows.
 */
@Component({
  selector: 'fc-stats-advanced-items',
  imports: [StatsGuide, StatsTable, TPipe, WidgetCard],
  templateUrl: './advanced-items.html',
  styleUrl: './advanced-items.css',
})
export class AdvancedItems {
  private readonly i18n = inject(I18nService);
  private readonly format = inject(StatsFormat);
  private readonly exportApi = inject(StatsExportApi);

  /** The items of the block, in the order of the server. */
  readonly items = input.required<readonly ReportItem[]>();
  /** What the items are for (the grand total, a company, a place, a day), under the title of each card; `null` for none. */
  readonly subject = input<string | null>(null);
  /** The days the report covers, under the title of each card and in its CSV; `null` when unknown. */
  readonly period = input<DayRange | null>(null);

  private readonly texts: ReportTexts = {
    t: (key, params) => this.i18n.t(key, params),
    dimension: (dimension, row) => this.format.dimension(dimension, row),
    money: (value) => this.format.money(value),
    quantity: (value) => this.format.quantity(value),
  };

  protected readonly shown = computed<readonly Shown[]>(() => {
    const spans = itemSpans(this.items());
    return this.items().map((item, position) => {
      const note = NOTES[item.id];
      return {
        id: item.id,
        title: itemTitle(item.id, this.texts),
        note: note ?? null,
        guide: itemGuide(item.id),
        span: spans[position]!,
        ...itemTable(item, this.texts),
      };
    });
  });

  /** The line under every title: the subject and the days. */
  protected readonly subtitle = computed(() => {
    const period = this.period();
    const parts = [this.subject(), period === null ? null : this.format.range(period)].filter(
      (part): part is string => part !== null,
    );
    return parts.length === 0 ? null : parts.join(' · ');
  });

  /** Saves the CSV of one item: its table as the card shows it, with the days and the subject above. */
  protected exportItem(item: Shown): void {
    const period = this.period();
    const header = [
      ...(period === null
        ? []
        : [{ label: this.i18n.t('STATS.CARD.CSV_PERIOD'), value: this.format.range(period) }]),
      ...(this.subject() === null
        ? []
        : [{ label: this.i18n.t('STATS.ADVANCED.SUBJECT'), value: this.subject()! }]),
    ];
    const text = csvOf(
      {
        title: item.title,
        header,
        tables: [{ title: item.title, columns: item.headers, rows: item.rows }],
      },
      this.format.decimalSeparator(),
    );
    this.exportApi.saveText(text, CSV_TYPE, fileNameOf(item.title, 'csv', period));
  }
}
