import { csvHeaderOf, csvLinesOf, decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { RoomsLogMoveTable, RoomsLogRow } from './rooms-log.mapper.ts';
import type { RoomsLogExportRow } from './rooms-log.service.ts';

export { CSV_BOM } from '../../shared/http/csv.ts';

/** The columns of the CSV, in order, with the headings of the legacy file. */
export const ROOMS_LOG_CSV_COLUMNS: readonly string[] = Object.freeze(['Data', 'Azienda', 'Punto vendita', 'Operatore', 'Evento', 'Sala', 'Tavolo', 'Stato tavolo', 'Dettagli', 'Totale', 'Cliente', 'Motivazione']);

/** The Italian label of each operation the point of sale writes; an operation that is not here is shown as it is. */
export const ROOMS_LOG_OPERATION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  move_products: 'Spostamento prodotti',
  delete_table: 'Cancellazione tavolo',
  auto_delete_table: 'Cancellazione automatica tavolo',
  delete_product: 'Cancellazione prodotto',
  quantity_change: 'Cambio quantità',
  price_change: 'Cambio prezzo',
  request_prebilling: 'Richiesta preconto',
  print_prebilling: 'Stampa preconto',
  discount_on_total: 'Sconto sul totale',
  unlock_table: 'Sblocco tavolo',
  closing_table: 'Chiusura tavolo',
  rework_sale: 'Rielaborazione vendita',
  rework_sale_table: 'Rielaborazione vendita del tavolo',
  delete_saved_checkout: 'Cancellazione conto salvato',
  delivery_takeaway_delete: 'Cancellazione consegna o asporto',
  delivery_takeaway_delete_product: 'Cancellazione prodotto di consegna o asporto',
  table_reservation_delete: 'Cancellazione prenotazione',
});

/** Longest text of the `Dettagli` column. */
const MAX_DETAILS_LENGTH = 2000;

/** An amount as the Italian Excel reads it: two decimals with a comma, no thousands separator. */
const AMOUNT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** The columns of the table (CSV and XLSX): the headings of the legacy file; the total is a number, written in the CSV with two decimals. */
export const ROOMS_LOG_TABLE_COLUMNS: readonly ExportColumn[] = Object.freeze(ROOMS_LOG_CSV_COLUMNS.map((header) => (header === 'Totale' ? { header, format: decimalFormat(2) } : { header })));

/** A quantity or a percentage: up to three decimals with a comma, no thousands separator. */
const QUANTITY = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3, useGrouping: false });

/** The header line, with its line end. */
export function csvHeader(): string {
  return csvHeaderOf(ROOMS_LOG_TABLE_COLUMNS);
}

/** A table as the details name it: its name (else its id) and, in brackets, its room. */
function tableText(table: RoomsLogMoveTable | null): string {
  const name = table?.name ?? table?.id ?? '?';
  return table?.roomName == null ? name : `${name} (${table.roomName})`;
}

/** The details of an event: what it was about, in the order the product, the new value, the move, the discount, the reservation and the delivery. */
function detailsOf(row: RoomsLogRow): string {
  const parts: string[] = [];
  if (row.product !== null) {
    const { name, quantity, price, sent } = row.product;
    const state = row.operation === 'delete_product' ? (sent ? ', inviato' : ', non inviato') : '';
    parts.push(`${name ?? '?'}${quantity === null ? '' : ` x${QUANTITY.format(quantity)}`}${price === null ? '' : ` a ${AMOUNT.format(price)}`}${state}`);
  }
  if (row.modification !== null) {
    parts.push(`Nuovo valore: ${QUANTITY.format(row.modification)}`);
  }
  if (row.move !== null) {
    parts.push(`Da ${tableText(row.move.from)} a ${tableText(row.move.to)}`);
    if (row.move.productsCount > 0) {
      const shown = row.move.products.map((line) => `${line.name ?? '?'}${line.quantity === null ? '' : ` x${QUANTITY.format(line.quantity)}`}`).join(', ');
      parts.push(`Prodotti (${String(row.move.productsCount)}): ${shown}`);
    }
  }
  if (row.discountPercentage !== null || row.discountValue !== null) {
    const discount = [row.discountPercentage === null ? null : `${QUANTITY.format(row.discountPercentage)}%`, row.discountValue === null ? null : AMOUNT.format(row.discountValue)];
    parts.push(`Sconto: ${discount.filter((part) => part !== null).join(' ')}`);
  }
  if (row.reservation !== null) {
    parts.push(`Prenotazione: ${row.reservation.dateFrom ?? '?'}${row.reservation.seats === null ? '' : `, ${String(row.reservation.seats)} coperti`}`);
  }
  if (row.delivery !== null) {
    parts.push(`Consegna: ${row.delivery.date ?? '?'}${row.delivery.orderNumber === null ? '' : `, ordine ${String(row.delivery.orderNumber)}`}`);
  }
  return parts.join(' | ').slice(0, MAX_DETAILS_LENGTH);
}

/**
 * The rows of the table of the export. The total is a number (an empty cell when there is none); the dates and the details are texts.
 *
 * @param rows The rows of the export.
 */
export function roomsLogRows(rows: readonly RoomsLogExportRow[]): ExportRow[] {
  return rows.map(({ row, companyName }) => {
    const table = row.table ?? (row.move?.from === null || row.move === null ? null : { ...row.move.from, status: null });
    return [
      row.date ?? '',
      companyName ?? '',
      row.placeName ?? '',
      row.operator?.name ?? '',
      row.operation === null ? '' : (ROOMS_LOG_OPERATION_LABELS[row.operation] ?? row.operation),
      table?.roomName ?? '',
      table?.name ?? '',
      row.table?.status ?? '',
      detailsOf(row),
      row.total ?? '',
      row.customerName ?? '',
      row.message ?? '',
    ];
  });
}

/**
 * The CSV lines of some rows, each with its line end (CRLF). Every text cell goes through `csvCell`: a cell that could be read as a formula gets a leading apostrophe and a cell that holds the separator, a quotation mark or a line break is
 * quoted. The total is built from a number, so it holds nothing a spreadsheet could run.
 *
 * @param rows The rows of the export.
 */
export function csvLines(rows: readonly RoomsLogExportRow[]): string {
  return csvLinesOf(ROOMS_LOG_TABLE_COLUMNS, roomsLogRows(rows));
}
