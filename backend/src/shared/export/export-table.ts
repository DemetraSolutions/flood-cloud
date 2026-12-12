import type { Response } from 'express';
import { csvCell, CSV_BOM } from '../http/csv.ts';
import { CSV_CONTENT_TYPE, sendAttachment } from '../http/download.ts';
import { XLSX_CONTENT_TYPE, xlsxChunks } from '../xlsx/writer.ts';
import type { XlsxSheet } from '../xlsx/writer.ts';

/**
 * The common shape of the tabular exports. An export is described once, as one or more {@link ExportSheet} (typed columns and batches of typed rows), and both formats derive from it: the CSV (semicolons, UTF-8 with BOM, CRLF, the cells of the Italian
 * Excel) and the XLSX (one worksheet for each table, numbers as real numbers). The reading of the database, the perimeter, the size limit and the one-export-at-a-time gate belong to the module, and are the same for the two formats.
 *
 * @module
 */

/** The formats an export is offered in. */
export type ExportFormat = 'csv' | 'xlsx';

/** One cell: a text (a date is a text, already formatted in the Italian time zone) or a finite number (written as a number in the XLSX and with the format of its column in the CSV). */
export type ExportCell = string | number;

/** One row of an export. */
export type ExportRow = readonly ExportCell[];

/** A column of an export. */
export interface ExportColumn {
  /** The header, in Italian: row 1 of the worksheet and the first line of the CSV. */
  readonly header: string;
  /** How the CSV writes a number of this column (the XLSX keeps the number): by default a decimal comma and up to six decimals, no thousands separator. It is applied to numbers only, so what it returns is never read as a formula. */
  readonly format?: (value: number) => string;
}

/** A table of an export: the CSV is one table, the XLSX has a worksheet for each. */
export interface ExportSheet {
  /** The name of the worksheet (XLSX only; the rules of {@link xlsxChunks}: at most 31 characters, unique in the file). */
  readonly name: string;
  readonly columns: readonly ExportColumn[];
  /** The rows, in batches: the module reads the database a batch at a time, as it is consumed. It is called once for each file written. */
  readonly batches: () => AsyncIterable<readonly ExportRow[]>;
}

/** The longest default CSV number: the decimals a number keeps. */
const DEFAULT_NUMBER = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 6, useGrouping: false });

/**
 * A number formatter for the CSV: the decimal comma of the Italian Excel, no thousands separator, between `min` and `max` decimals.
 *
 * @param min Fewest decimals, always written.
 * @param max Most decimals (default `min`).
 * @returns A function for {@link ExportColumn.format}.
 */
export function decimalFormat(min: number, max: number = min): (value: number) => string {
  const formatter = new Intl.NumberFormat('it-IT', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: false });
  return (value) => formatter.format(value);
}

/** The file name of an export: the base name and the extension of the format. */
export function exportFileName(baseName: string, format: ExportFormat): string {
  return `${baseName}.${format}`;
}

/** The content type of the file of a format. */
export function exportContentType(format: ExportFormat): string {
  return format === 'csv' ? CSV_CONTENT_TYPE : XLSX_CONTENT_TYPE;
}

/** The header line of a CSV, with its line end. */
export function csvHeaderOf(columns: readonly ExportColumn[]): string {
  return `${columns.map((column) => csvCell(column.header)).join(';')}\r\n`;
}

/**
 * The lines of some rows of a CSV, each with its line end (CRLF). A text goes through `csvCell` (a cell that could be read as a formula gets a leading apostrophe, a cell with the separator, a quotation mark or a line break is quoted); a number is written
 * with the `format` of its column.
 *
 * @param columns The columns of the table.
 * @param rows The rows.
 * @throws {RangeError} A number that is not finite.
 */
export function csvLinesOf(columns: readonly ExportColumn[], rows: readonly ExportRow[]): string {
  return rows
    .map((row) => {
      const cells = row.map((cell, index) => {
        if (typeof cell === 'string') {
          return csvCell(cell);
        }
        if (!Number.isFinite(cell)) {
          throw new RangeError('A numeric cell must be a finite number');
        }
        return (columns[index]?.format ?? DEFAULT_NUMBER.format.bind(DEFAULT_NUMBER))(cell);
      });
      return `${cells.join(';')}\r\n`;
    })
    .join('');
}

/** The whole CSV of a table as it is read: the BOM and the header, then the lines of each batch. */
async function* csvChunks(sheet: ExportSheet): AsyncGenerator<string> {
  yield `${CSV_BOM}${csvHeaderOf(sheet.columns)}`;
  for await (const batch of sheet.batches()) {
    yield csvLinesOf(sheet.columns, batch);
  }
}

/** The worksheet of a table: the rows of its batches, one at a time. */
function xlsxSheetOf(sheet: ExportSheet): XlsxSheet {
  return {
    name: sheet.name,
    columns: sheet.columns.map((column) => column.header),
    rows: (async function* () {
      for await (const batch of sheet.batches()) {
        yield* batch;
      }
    })(),
  };
}

/**
 * Sends a table, or the tables, of an export as a download in the format asked for: the same {@link sendAttachment} of every export (headers of a file never stored, backpressure, time limit, a client that leaves is not an error).
 * The rows are read as the file is written, so nothing is held in memory.
 *
 * @param res The response, with nothing sent yet.
 * @param format `csv` (exactly one table) or `xlsx` (one worksheet for each table).
 * @param baseName The name of the file without the extension (a name the server made).
 * @param sheets The tables.
 * @param timeoutMs Longest the whole download may take.
 * @throws {RangeError} A CSV with more than one table, or the refusals of the XLSX writer.
 */
export async function sendExport(res: Response, format: ExportFormat, baseName: string, sheets: readonly ExportSheet[], timeoutMs: number): Promise<void> {
  const file = { contentType: exportContentType(format), fileName: exportFileName(baseName, format) };
  if (format === 'xlsx') {
    await sendAttachment(res, file, xlsxChunks(sheets.map(xlsxSheetOf)), timeoutMs);
    return;
  }
  if (sheets.length !== 1) {
    throw new RangeError('A CSV file has exactly one table');
  }
  await sendAttachment(res, file, csvChunks(sheets[0]!), timeoutMs);
}
