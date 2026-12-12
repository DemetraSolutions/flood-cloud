import { decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { DeferredSource } from './deferred-invoices.schemas.ts';
import type { CandidateRow } from './deferred-invoices.repository.ts';

/**
 * The table of the export of the candidates of the deferred invoices (`candidates.csv` and `candidates.xlsx`): one row for each customer and company, with the same figures as the list. The CSV and the XLSX are two ways of writing this one table.
 *
 * @module
 */

/** The label of the customer of the rows of the sales that have none. */
export const NO_CUSTOMER_LABEL = 'Senza cliente';

/** The name of the worksheet of the customers (XLSX). */
export const CUSTOMERS_SHEET = 'Clienti';

/** The columns of the table, in Italian: money has two decimals in the CSV and is a number in the XLSX. */
export const CANDIDATES_EXPORT_COLUMNS: readonly ExportColumn[] = Object.freeze([
  { header: 'Cliente' },
  { header: 'Azienda' },
  { header: 'Numero documenti' },
  { header: 'Totale', format: decimalFormat(2) },
  { header: 'Non riscosso', format: decimalFormat(2) },
  { header: 'Primo documento' },
  { header: 'Ultimo documento' },
  { header: 'Punti vendita' },
]);

/** The names a batch of rows needs, by hexadecimal id. */
export interface CandidatesExportNames {
  readonly companies: ReadonlyMap<string, string>;
  readonly places: ReadonlyMap<string, string>;
}

const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' });

/** A date as `gg-mm-aaaa` in the Italian time zone. */
const dateCell = (date: Date): string => ITALY.format(date).replaceAll('/', '-');

const money = (value: number): number => Math.round(value * 100) / 100;

/**
 * One row of the table.
 *
 * @param row The group as the repository reads it.
 * @param source The kind of source: the delivery notes have no amount to collect, so the cell is empty.
 * @param customer The name of the customer, or the label of the rows without a customer; empty when the copy has none.
 * @param names The names of the companies and of the points of sale.
 * @returns The cells, in the order of {@link CANDIDATES_EXPORT_COLUMNS}.
 */
export function candidateExportRow(row: CandidateRow, source: DeferredSource, customer: string | null, names: CandidatesExportNames): ExportRow {
  const places = row.placeIds.flatMap((id) => names.places.get(id) ?? []).sort((a, b) => a.localeCompare(b, 'it'));
  return [customer ?? '', names.companies.get(row.company) ?? '', row.count, money(row.total), source === 'deliveries' ? '' : money(row.unpaid), dateCell(row.firstDate), dateCell(row.lastDate), places.join(', ')];
}
