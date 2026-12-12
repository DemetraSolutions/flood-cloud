import { csvHeaderOf, csvLinesOf, decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { StockAtDateRow, StockRow } from './warehouse-reports.mapper.ts';
import type { MovementDetail, MovementLine } from './warehouse.mapper.ts';

export { CSV_BOM } from '../../shared/http/csv.ts';

/** An amount of the CSV: two decimals with a comma, no thousands separator. */
const AMOUNT = decimalFormat(2);

/** A quantity of the CSV: up to six decimals (the ones the stock keeps), with a comma. */
const QUANTITY = decimalFormat(0, 6);

const text = (header: string): ExportColumn => ({ header });
const amountColumn = (header: string): ExportColumn => ({ header, format: AMOUNT });
const quantityColumn = (header: string): ExportColumn => ({ header, format: QUANTITY });

/** The columns of the table of the current stock, in order: the ones of the legacy file (name, code, barcode, units, ratio, point of sale, storage, minimum, maximum, stock in the two units, cost, value). Numbers are numbers (the CSV writes them with the format of the column). */
export const STOCK_CSV_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('NOME'),
  text('CODICE'),
  text('BARCODE'),
  text('UMC'),
  text('UMS'),
  quantityColumn('RAPPORTO'),
  text('PUNTO VENDITA'),
  text('DEPOSITO'),
  quantityColumn('QT MIN'),
  quantityColumn('QT MAX'),
  quantityColumn('QT UMC'),
  quantityColumn('QT UMS'),
  amountColumn('COSTO'),
  amountColumn('VALORE'),
]);

/** The columns of the table of the stock at a date: the ones of the current stock without the minimum and the maximum, with the date (a text, in the Italian time zone). */
export const STOCK_AT_DATE_CSV_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('NOME'),
  text('CODICE'),
  text('BARCODE'),
  text('UMC'),
  text('UMS'),
  quantityColumn('RAPPORTO'),
  text('PUNTO VENDITA'),
  text('DEPOSITO'),
  text('DATA'),
  quantityColumn('QT UMC'),
  quantityColumn('QT UMS'),
  amountColumn('COSTO'),
  amountColumn('VALORE'),
]);

/** The columns of the table of the printed movements: a row for each line of each movement. */
export const MOVEMENT_LINES_CSV_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('DATA'),
  text('ORA'),
  text('TIPO'),
  text('CAUSALE'),
  text('PUNTO VENDITA'),
  text('DEPOSITO'),
  text('DOCUMENTO'),
  text('NOTE'),
  text('CODICE'),
  text('NOME'),
  text('BARCODE'),
  quantityColumn('QUANTITÀ'),
  amountColumn('PREZZO'),
  amountColumn('SCONTO 1'),
  amountColumn('SCONTO 2'),
  amountColumn('SCONTO 3'),
  amountColumn('SCONTATO'),
  quantityColumn('VALORE'),
  amountColumn('IMPORTO'),
]);

/** The date and the time in the Italian time zone, as the legacy file. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** The date and the time of an ISO instant in the Italian time zone; empty cells for a movement with no valid date. */
function stampOf(iso: string | null): { readonly date: string; readonly time: string } {
  if (iso === null) {
    return { date: '', time: '' };
  }
  const parts = Object.fromEntries(ITALY.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return { date: `${parts['day']!}-${parts['month']!}-${parts['year']!}`, time: `${parts['hour']!}:${parts['minute']!}:${parts['second']!}` };
}

/** A number that may be missing: a missing one is an empty cell. */
const numberOrEmpty = (value: number | null): string | number => value ?? '';

/** The header line of the CSV of the current stock. */
export const stockCsvHeader = (): string => csvHeaderOf(STOCK_CSV_COLUMNS);

/** The header line of the CSV of the stock at a date. */
export const stockAtDateCsvHeader = (): string => csvHeaderOf(STOCK_AT_DATE_CSV_COLUMNS);

/** The header line of the CSV of the printed movements. */
export const movementLinesCsvHeader = (): string => csvHeaderOf(MOVEMENT_LINES_CSV_COLUMNS);

/** Where a stock was read: the names the file shows for the point of sale and the storage. */
export interface StockPlace {
  readonly place: string;
  readonly storage: string;
}

/**
 * The rows of the table of the current stock. The stock and the value of a stock that is not a number are empty cells.
 *
 * @param rows The stock rows.
 * @param where The names of the point of sale and of the storage.
 */
export function stockRows(rows: readonly StockRow[], where: StockPlace): ExportRow[] {
  return rows.map((row) => [
    row.name ?? '',
    row.code ?? '',
    row.barcode ?? '',
    row.loadUnit ?? '',
    row.saleUnit ?? '',
    numberOrEmpty(row.ratio),
    where.place,
    where.storage,
    numberOrEmpty(row.min),
    numberOrEmpty(row.max),
    numberOrEmpty(row.quantityLoad),
    numberOrEmpty(row.quantitySale),
    numberOrEmpty(row.unitCost),
    numberOrEmpty(row.value),
  ]);
}

/**
 * The CSV lines of some rows of the current stock, each with its line end. A text cell that could be read as a formula (it starts with `=`, `+`, `-`, `@`) is made text.
 *
 * @param rows The rows.
 * @param where The names of the point of sale and of the storage.
 */
export function stockCsvLines(rows: readonly StockRow[], where: StockPlace): string {
  return csvLinesOf(STOCK_CSV_COLUMNS, stockRows(rows, where));
}

/**
 * The rows of the table of the stock at a date.
 *
 * @param rows The rows.
 * @param where The names of the point of sale and of the storage.
 * @param date The instant the stock was computed at, ISO 8601.
 */
export function stockAtDateRows(rows: readonly StockAtDateRow[], where: StockPlace, date: string): ExportRow[] {
  const stamp = stampOf(date);
  return rows.map((row) => [
    row.name ?? '',
    row.code ?? '',
    row.barcode ?? '',
    row.loadUnit ?? '',
    row.saleUnit ?? '',
    numberOrEmpty(row.ratio),
    where.place,
    where.storage,
    `${stamp.date} ${stamp.time}`,
    numberOrEmpty(row.quantityLoad),
    numberOrEmpty(row.quantitySale),
    numberOrEmpty(row.unitCost),
    numberOrEmpty(row.value),
  ]);
}

/** The CSV lines of some rows of the stock at a date, each with its line end. */
export function stockAtDateCsvLines(rows: readonly StockAtDateRow[], where: StockPlace, date: string): string {
  return csvLinesOf(STOCK_AT_DATE_CSV_COLUMNS, stockAtDateRows(rows, where, date));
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
 * The rows of some movements, one for each line of each movement (a movement with no line has none). The names of the points of sale and of the storages come from the group; a name that is not known is an empty cell.
 *
 * @param movements The movements as the printout shows them.
 * @param places The names of the points of sale, by hexadecimal id.
 * @param storages The names of the storages, by hexadecimal id.
 * @param language The language the names of the products are shown in.
 */
export function movementLinesRows(movements: readonly MovementDetail[], places: ReadonlyMap<string, string>, storages: ReadonlyMap<string, string>, language: string): ExportRow[] {
  return movements.flatMap((movement) => {
    const stamp = stampOf(movement.date);
    const document = [movement.documentType, movement.documentNumber].filter((part) => part !== null).join(' ');
    return movement.lines.map((line): ExportRow => [
      stamp.date,
      stamp.time,
      movement.type ?? '',
      movement.rule?.name ?? '',
      (movement.placeId === null ? undefined : places.get(movement.placeId)) ?? '',
      (movement.storageId === null ? undefined : storages.get(movement.storageId)) ?? '',
      document,
      movement.note ?? '',
      line.product.code ?? line.code ?? '',
      nameIn(line.product.name, language) || (line.name ?? ''),
      line.barcode ?? '',
      numberOrEmpty(line.quantity),
      numberOrEmpty(line.price),
      numberOrEmpty(line.discount1),
      numberOrEmpty(line.discount2),
      numberOrEmpty(line.discount3),
      numberOrEmpty(line.discountedPrice),
      numberOrEmpty(line.value),
      numberOrEmpty(line.amount),
    ]);
  });
}

/** The CSV lines of some movements, one for each line of each movement, each with its line end. */
export function movementLinesCsvLines(movements: readonly MovementDetail[], places: ReadonlyMap<string, string>, storages: ReadonlyMap<string, string>, language: string): string {
  return csvLinesOf(MOVEMENT_LINES_CSV_COLUMNS, movementLinesRows(movements, places, storages, language));
}
