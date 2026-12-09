import { inject } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsExportApi } from './stats-export-api';
import { csvOf, CsvTable, fileNameOf } from './stats-export-csv';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';

/** The media type of a CSV made on the page. */
const CSV_TYPE = 'text/csv;charset=utf-8';

/** A line `label;value` the file says before its tables. */
export interface CardCsvLine {
  readonly label: string;
  readonly value: string;
}

/** What a card adds to the file of its tables. */
export interface CardCsvOptions {
  /** The file says the period and is named after it (`true` by default; `false` for a card that does not follow the period). */
  readonly period?: boolean;
  /** The days the card read, for a card that asks its own view; by default the days the page resolved. */
  readonly days?: { readonly from: string; readonly to: string };
  /** More lines `label;value` under the period (what the card was asked, for instance). */
  readonly header?: readonly CardCsvLine[];
}

/** What a card offers as its CSV: its tables and what else the file says. */
export interface CardCsv {
  readonly tables: readonly CsvTable[];
  readonly options?: CardCsvOptions;
}

/** Saves the CSV of a card: its title, its tables and what else the file says. */
export type CardCsvSaver = (
  title: string,
  tables: readonly CsvTable[],
  options?: CardCsvOptions,
) => void;

/**
 * The function a card calls to save its CSV ("Esporta CSV" of its header): the file is made here
 * from the tables the card hands over (no request to the server) with the same generator as the
 * rest of the statistics ({@link csvOf}: `;`, quoted and neutralized texts, plain numbers in the
 * decimal separator of the language) and saved by the browser, named after the title of the card
 * and the period of the page. It needs {@link StatsFilters} and {@link StatsFormat}, so it must be
 * called in the injection context of a card below the shell of the statistics.
 *
 * @example
 * private readonly saveCsv = injectStatsCardCsv();
 * protected exportCsv(): void {
 *   this.saveCsv(this.title(), [table]);
 * }
 */
export function injectStatsCardCsv(): CardCsvSaver {
  const filters = inject(StatsFilters);
  const format = inject(StatsFormat);
  const i18n = inject(I18nService);
  const api = inject(StatsExportApi);
  return (title, tables, options = {}) => {
    const days = options.period === false ? null : (options.days ?? filters.resolved());
    const header = [
      ...(days === null
        ? []
        : [{ label: i18n.t('STATS.CARD.CSV_PERIOD'), value: format.range(days) }]),
      ...(options.header ?? []),
    ];
    const text = csvOf({ title, header, tables }, format.decimalSeparator());
    api.saveText(text, CSV_TYPE, fileNameOf(title, 'csv', days));
  };
}
