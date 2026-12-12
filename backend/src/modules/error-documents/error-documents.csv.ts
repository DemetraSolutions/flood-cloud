import { csvHeaderOf, csvLinesOf, decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { ErrorDocumentView } from './error-documents.mapper.ts';

export { CSV_BOM } from '../../shared/http/csv.ts';

/** The columns of the table of the export, in order: the ones of the table, then the status of the send and the description of the error. The CSV and the XLSX are both made from it; the amount is a number. */
export const EXPORT_COLUMNS: readonly ExportColumn[] = Object.freeze([
  { header: 'NUMERO' },
  { header: 'DATA' },
  { header: 'TIPO DOCUMENTO' },
  { header: 'TIPO FE' },
  { header: 'CLIENTE' },
  { header: 'IMPORTO', format: decimalFormat(2) },
  { header: 'AZIENDA' },
  { header: 'GRUPPO' },
  { header: 'STATO INVIO' },
  { header: 'CODICE ERRORE' },
  { header: 'DESCRIZIONE ERRORE' },
]);

/** The headers of {@link EXPORT_COLUMNS}. */
export const CSV_COLUMNS: readonly string[] = Object.freeze(EXPORT_COLUMNS.map((column) => column.header));

/** `dd-mm-yyyy` in the Italian time zone, as the legacy page; empty for a missing date. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' });
function dateCell(iso: string | null): string {
  if (iso === null) {
    return '';
  }
  const part = Object.fromEntries(ITALY.formatToParts(new Date(iso)).map((entry) => [entry.type, entry.value]));
  return `${part['day']!}-${part['month']!}-${part['year']!}`;
}

const DOCUMENT_TYPES = { invoice: 'Fattura', creditNote: 'Nota di credito' } as const;

/** The header line, with its line end. */
export function csvHeader(): string {
  return csvHeaderOf(EXPORT_COLUMNS);
}

/**
 * The rows of the table of some documents in error: texts as they are (the CSV makes them safe with `csvCell`), the amount a number or empty when missing.
 *
 * @param rows The rows of the documents in error.
 */
export function exportRows(rows: readonly ErrorDocumentView[]): ExportRow[] {
  return rows.map((row) => [
    row.number ?? '',
    dateCell(row.date),
    row.documentType === null ? '' : DOCUMENT_TYPES[row.documentType],
    row.eInvoiceType ?? '',
    row.customer ?? '',
    row.total ?? '',
    row.companyName ?? '',
    row.groupName ?? '',
    row.sendStatus ?? '',
    row.error?.code ?? '',
    row.error?.description ?? '',
  ]);
}

/**
 * The lines of some rows as a CSV, each with its line end (CRLF): the rows of {@link exportRows}, with every text cell through `csvCell` (a cell that could be read as a formula gets a leading apostrophe and a cell that holds the separator, a quotation mark or a line
 * break is quoted) and the amount with its decimal comma.
 *
 * @param rows The rows of the documents in error.
 */
export function csvLines(rows: readonly ErrorDocumentView[]): string {
  return csvLinesOf(EXPORT_COLUMNS, exportRows(rows));
}
