import { csvCell } from '../diagnostics/diagnostics.csv.ts';
import type { StockAtDateRow, StockRow } from './warehouse-reports.mapper.ts';
import type { MovementDetail, MovementLine } from './warehouse.mapper.ts';

export { CSV_BOM } from '../diagnostics/diagnostics.csv.ts';

/** The columns of the CSV of the current stock, in order: the ones of the legacy file (name, code, barcode, units, ratio, point of sale, storage, minimum, maximum, stock in the two units, cost, value). */
export const STOCK_CSV_COLUMNS: readonly string[] = Object.freeze(['NOME', 'CODICE', 'BARCODE', 'UMC', 'UMS', 'RAPPORTO', 'PUNTO VENDITA', 'DEPOSITO', 'QT MIN', 'QT MAX', 'QT UMC', 'QT UMS', 'COSTO', 'VALORE']);

/** The columns of the CSV of the stock at a date: the ones of the current stock without the minimum and the maximum, with the date. */
export const STOCK_AT_DATE_CSV_COLUMNS: readonly string[] = Object.freeze(['NOME', 'CODICE', 'BARCODE', 'UMC', 'UMS', 'RAPPORTO', 'PUNTO VENDITA', 'DEPOSITO', 'DATA', 'QT UMC', 'QT UMS', 'COSTO', 'VALORE']);

/** The columns of the CSV of the printed movements: a line for each line of each movement. */
export const MOVEMENT_LINES_CSV_COLUMNS: readonly string[] = Object.freeze([
  'DATA',
  'ORA',
  'TIPO',
  'CAUSALE',
  'PUNTO VENDITA',
  'DEPOSITO',
  'DOCUMENTO',
  'NOTE',
  'CODICE',
  'NOME',
  'BARCODE',
  'QUANTITÀ',
  'PREZZO',
  'SCONTO 1',
  'SCONTO 2',
  'SCONTO 3',
  'SCONTATO',
  'VALORE',
  'IMPORTO',
]);

/** The separator of the file (the Italian Excel), as the other exports. */
const SEPARATOR = ';';

/** The date and the time in the Italian time zone, as the legacy file. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** An amount as the Italian Excel reads it: two decimals with a comma, no thousands separator. It is made from a number, so it holds nothing a spreadsheet could run (a `-` is a sign). */
const AMOUNT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** A quantity: up to six decimals (the ones the stock keeps), with a comma. */
const QUANTITY = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 6, useGrouping: false });

const amount = (value: number | null): string => (value === null ? '' : AMOUNT.format(value));
const quantity = (value: number | null): string => (value === null ? '' : QUANTITY.format(value));

/** The date and the time of an ISO instant in the Italian time zone; empty cells for a movement with no valid date. */
function stampOf(iso: string | null): { readonly date: string; readonly time: string } {
  if (iso === null) {
    return { date: '', time: '' };
  }
  const parts = Object.fromEntries(ITALY.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return { date: `${parts['day']!}-${parts['month']!}-${parts['year']!}`, time: `${parts['hour']!}:${parts['minute']!}:${parts['second']!}` };
}

/** The header of a file, with its line end. */
const headerOf = (columns: readonly string[]): string => `${columns.map(csvCell).join(SEPARATOR)}\r\n`;

/** A line of a file: the cells (already written) joined, with the line end. */
const lineOf = (cells: readonly string[]): string => `${cells.join(SEPARATOR)}\r\n`;

/** The header line of the CSV of the current stock. */
export const stockCsvHeader = (): string => headerOf(STOCK_CSV_COLUMNS);

/** The header line of the CSV of the stock at a date. */
export const stockAtDateCsvHeader = (): string => headerOf(STOCK_AT_DATE_CSV_COLUMNS);

/** The header line of the CSV of the printed movements. */
export const movementLinesCsvHeader = (): string => headerOf(MOVEMENT_LINES_CSV_COLUMNS);

/** Where a stock was read: the names the file shows for the point of sale and the storage. */
export interface StockPlace {
  readonly place: string;
  readonly storage: string;
}

/**
 * The lines of some rows of the current stock, each with its line end. A text cell that could be read as a formula (it starts with `=`, `+`, `-`, `@`) is made text; the stock and the value of a stock that is not a number are empty.
 *
 * @param rows The rows.
 * @param where The names of the point of sale and of the storage.
 */
export function stockCsvLines(rows: readonly StockRow[], where: StockPlace): string {
  return rows
    .map((row) =>
      lineOf([
        csvCell(row.name ?? ''),
        csvCell(row.code ?? ''),
        csvCell(row.barcode ?? ''),
        csvCell(row.loadUnit ?? ''),
        csvCell(row.saleUnit ?? ''),
        quantity(row.ratio),
        csvCell(where.place),
        csvCell(where.storage),
        quantity(row.min),
        quantity(row.max),
        quantity(row.quantityLoad),
        quantity(row.quantitySale),
        amount(row.unitCost),
        amount(row.value),
      ]),
    )
    .join('');
}

/**
 * The lines of some rows of the stock at a date, each with its line end.
 *
 * @param rows The rows.
 * @param where The names of the point of sale and of the storage.
 * @param date The instant the stock was computed at, ISO 8601.
 */
export function stockAtDateCsvLines(rows: readonly StockAtDateRow[], where: StockPlace, date: string): string {
  const stamp = stampOf(date);
  return rows
    .map((row) =>
      lineOf([
        csvCell(row.name ?? ''),
        csvCell(row.code ?? ''),
        csvCell(row.barcode ?? ''),
        csvCell(row.loadUnit ?? ''),
        csvCell(row.saleUnit ?? ''),
        quantity(row.ratio),
        csvCell(where.place),
        csvCell(where.storage),
        `${stamp.date} ${stamp.time}`,
        quantity(row.quantityLoad),
        quantity(row.quantitySale),
        amount(row.unitCost),
        amount(row.value),
      ]),
    )
    .join('');
}

/** The name of a product in a language: a text, or the one of the names by language the caller reads (the first of them when there is none in his language), `''` for none. */
function nameIn(name: MovementLine['product']['name'], language: string): string {
  if (typeof name === 'string') {
    return name;
  }
  if (name === null) {
    return '';
  }
  return name[language] ?? Object.values(name)[0] ?? '';
}

/**
 * The lines of some movements, one for each line of each movement (a movement with no line has none), each with its line end. The names of the points of sale and of the storages come from the group; a name that is not known is an empty cell.
 *
 * @param movements The movements as the printout shows them.
 * @param places The names of the points of sale, by hexadecimal id.
 * @param storages The names of the storages, by hexadecimal id.
 * @param language The language the names of the products are shown in.
 */
export function movementLinesCsvLines(movements: readonly MovementDetail[], places: ReadonlyMap<string, string>, storages: ReadonlyMap<string, string>, language: string): string {
  return movements
    .flatMap((movement) => {
      const stamp = stampOf(movement.date);
      const document = [movement.documentType, movement.documentNumber].filter((part) => part !== null).join(' ');
      return movement.lines.map((line) =>
        lineOf([
          stamp.date,
          stamp.time,
          csvCell(movement.type ?? ''),
          csvCell(movement.rule?.name ?? ''),
          csvCell((movement.placeId === null ? undefined : places.get(movement.placeId)) ?? ''),
          csvCell((movement.storageId === null ? undefined : storages.get(movement.storageId)) ?? ''),
          csvCell(document),
          csvCell(movement.note ?? ''),
          csvCell(line.product.code ?? line.code ?? ''),
          csvCell(nameIn(line.product.name, language) || (line.name ?? '')),
          csvCell(line.barcode ?? ''),
          quantity(line.quantity),
          amount(line.price),
          amount(line.discount1),
          amount(line.discount2),
          amount(line.discount3),
          amount(line.discountedPrice),
          quantity(line.value),
          amount(line.amount),
        ]),
      );
    })
    .join('');
}
