import { CSV_BOM } from '../../shared/http/csv.ts';
import { csvHeaderOf, csvLinesOf } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow, ExportSheet } from '../../shared/export/export-table.ts';
import type { LineFlag, Line, Product } from './activations.types.ts';

export { CSV_BOM };

/** What each flag says in the file. */
const FLAG_TEXT: Readonly<Record<LineFlag, string>> = Object.freeze({
  unpricedPlan: 'Piano senza prezzo',
  activationDateFromId: 'Data di attivazione dall’id',
  expired: 'Scaduto',
  groupSuspended: 'Gruppo sospeso',
  companyDisabled: 'Azienda disattivata',
  fliteDisabled: 'Account fLite disattivato',
  fliteExpired: 'Abbonamento fLite scaduto',
});

/** What the product of a line is called in the file. */
const PRODUCT_TEXT: Readonly<Record<Product, string>> = Object.freeze({ cloud: 'Flood Cloud', flite: 'fLite' });

/** An amount in cents as euro with the decimal comma (`1250` is `12,50`). */
export function euro(cents: number): string {
  return `${String(Math.floor(cents / 100))},${String(cents % 100).padStart(2, '0')}`;
}

const ITALY_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' });

/** `dd-mm-yyyy` in the Italian time zone. */
function dayCell(date: Date): string {
  const part = Object.fromEntries(ITALY_DAY.formatToParts(date).map((entry) => [entry.type, entry.value]));
  return `${part['day']!}-${part['month']!}-${part['year']!}`;
}

/** The euro of a numeric cell, written as the CSV always wrote it (`12,50`): the cell holds `cents / 100`, the format goes back to the cents. */
const euroFormat = (value: number): string => euro(Math.round(value * 100));

/** An amount in cents as a numeric cell (euro, two decimals). */
const euroCell = (cents: number): number => cents / 100;

/**
 * The columns of the table of a statement or of the detail view, in order: the one table both formats derive from (CSV and XLSX). The amounts are numbers (euro) written in the CSV with the decimal comma and two decimals; the months
 * are a number; every other cell is text. The last, `Prodotto`, says whether the line is a place of Flood Cloud or an fLite account; for an fLite account `Gruppo` holds the e-mail of the account, `Azienda` its company name and
 * `Punto vendita` the name of its store.
 */
export const ACTIVATIONS_COLUMNS: readonly ExportColumn[] = Object.freeze([
  { header: 'Rivenditore' },
  { header: 'Gruppo' },
  { header: 'Azienda' },
  { header: 'Punto vendita' },
  { header: 'Attivato il' },
  { header: 'Piano' },
  { header: 'Dettaglio voci' },
  { header: 'Canone mensile', format: euroFormat },
  { header: 'Mesi' },
  { header: 'Importo', format: euroFormat },
  { header: 'Proiezione 12 mesi', format: euroFormat },
  { header: 'Segnalazioni' },
  { header: 'Prodotto' },
]);

/** The headers of the table, in order. */
export const CSV_COLUMNS: readonly string[] = Object.freeze(ACTIVATIONS_COLUMNS.map((column) => column.header));

/** A line with the name of its dealer (the detail view has several dealers in one file). */
export interface ActivationEntry {
  readonly dealerName: string;
  readonly line: Line;
}

/**
 * The rows of some entries, in the order of {@link ACTIVATIONS_COLUMNS}.
 *
 * @param entries The lines with their dealers' names.
 */
export function activationRows(entries: readonly ActivationEntry[]): ExportRow[] {
  return entries.map(({ dealerName, line }) => [
    dealerName,
    line.groupName,
    line.companyName,
    line.placeName,
    dayCell(line.activatedAt),
    line.plan ?? '',
    line.items.map((item) => `${item.key}${item.providers === undefined ? '' : ` (${item.providers.join(', ')})`}${item.quantity === 1 ? '' : ` x${String(item.quantity)}`} ${item.unitCents === null ? '-' : euro(item.amountCents)}`).join(', '),
    euroCell(line.monthlyCents),
    line.months,
    euroCell(line.amountCents),
    euroCell(line.monthlyCents * 12),
    line.flags.map((flag) => FLAG_TEXT[flag]).join(', '),
    PRODUCT_TEXT[line.product ?? 'cloud'],
  ]);
}

/** How many entries one batch of the table holds. */
const BATCH_SIZE = 500;

/**
 * The table of some entries, for `sendExport`: one worksheet (`name`), the entries read in batches of 500.
 *
 * @param name The name of the worksheet.
 * @param entries The lines with their dealers' names, already read and checked by the service.
 */
export function activationsSheet(name: string, entries: readonly ActivationEntry[]): ExportSheet {
  return {
    name,
    columns: ACTIVATIONS_COLUMNS,
    batches: async function* () {
      for (let start = 0; start < entries.length; start += BATCH_SIZE) {
        yield activationRows(entries.slice(start, start + BATCH_SIZE));
      }
    },
  };
}

/** The header line of the CSV, with its line end. */
export function csvHeader(): string {
  return csvHeaderOf(ACTIVATIONS_COLUMNS);
}

/**
 * The CSV lines of some statement lines, each with its line end (CRLF). Texts go through `csvCell`, which makes a cell that a spreadsheet could read as a formula plain text.
 *
 * @param dealerName The name of the dealer, the first column of every line.
 * @param lines The lines of the statement.
 */
export function csvLines(dealerName: string, lines: readonly Line[]): string {
  return csvEntries(lines.map((line) => ({ dealerName, line })));
}

/**
 * The CSV lines of some entries, each a line with the name of its dealer. Same format and protections as {@link csvLines}.
 *
 * @param entries The lines with their dealers' names.
 */
export function csvEntries(entries: readonly ActivationEntry[]): string {
  return csvLinesOf(ACTIVATIONS_COLUMNS, activationRows(entries));
}
