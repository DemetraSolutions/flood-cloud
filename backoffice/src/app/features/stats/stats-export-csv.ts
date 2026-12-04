import { COUNT_MEASURES } from './stats-format';
import { StatsMeasure } from './stats.types';

/** How a number of a CSV cell is written: money (2 decimals), a count (none) or a quantity (up to 3). */
export type CsvNumberKind = 'amount' | 'count' | 'quantity';

/** A number of a CSV cell, `null` for an empty cell. */
export interface CsvNumber {
  readonly kind: CsvNumberKind;
  readonly value: number | null;
}

/** A cell of a CSV: a text, or a number written the way the server writes it. */
export type CsvCell = string | CsvNumber;

/** A table of a CSV: its title, the headers of its columns, its rows and, when it has one, its totals line. */
export interface CsvTable {
  readonly title: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CsvCell[])[];
  readonly totals?: readonly CsvCell[];
}

/** A CSV made on the page: a title, lines `label;value` that say what was read, and the tables. */
export interface CsvDocument {
  readonly title: string;
  readonly header: readonly { readonly label: string; readonly value: string }[];
  readonly tables: readonly CsvTable[];
}

/** The byte order mark the file starts with (spreadsheets read it as UTF-8). */
export const CSV_BOM = '﻿';
/** The separator of the cells. */
export const CSV_SEPARATOR = ';';
/** The end of a line. */
export const CSV_EOL = '\r\n';

const DECIMALS: Readonly<Record<CsvNumberKind, number>> = { amount: 2, count: 0, quantity: 3 };

/** What a spreadsheet may read as the start of a formula (the rule of the file of the server). */
const FORMULA_START = /^'*(?:[\t\r]|\s*[=+\-@＝＋－＠])/;

/**
 * How the numbers of a measure are written: counts with no decimals, the quantity with up to 3,
 * every other measure as money.
 *
 * @param measure The measure.
 */
export function csvKindOf(measure: StatsMeasure): CsvNumberKind {
  if (measure === 'quantity') {
    return 'quantity';
  }
  return COUNT_MEASURES.has(measure) ? 'count' : 'amount';
}

/**
 * A number cell of a measure.
 *
 * @param measure The measure.
 * @param value Its value, `null` for an empty cell.
 */
export function csvMeasure(measure: StatsMeasure, value: number | null): CsvNumber {
  return { kind: csvKindOf(measure), value };
}

/**
 * A ratio as a percentage cell (`0.125` is 12.50), the way the file of the server writes a percent.
 *
 * @param ratio The ratio, 1 being 100%; `null` for an empty cell.
 */
export function csvPercent(ratio: number | null): CsvNumber {
  return { kind: 'amount', value: ratio === null ? null : ratio * 100 };
}

/** A text cell: neutralized against formulas, always quoted (quotes doubled). */
function textField(text: string): string {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** A number in the decimal separator of the language: no grouping, no `-0`. */
function numberField(cell: CsvNumber, decimalSeparator: string): string {
  if (cell.value === null) {
    return '';
  }
  let plain = cell.value.toFixed(DECIMALS[cell.kind]);
  if (cell.kind === 'quantity' && plain.includes('.')) {
    plain = plain.replace(/\.?0+$/, '');
  }
  if (/^-0(\.0*)?$/.test(plain)) {
    plain = plain.slice(1);
  }
  return plain.replace('.', decimalSeparator);
}

/**
 * Writes a CSV in the same shape as the file the server makes ("Esporta CSV" of a block the server
 * cannot export): a byte order mark, `;` between cells, CRLF line ends; the title, the header lines
 * and an empty line, then each table with its title, the headers, the rows and the totals, an empty
 * line between tables. Numbers are plain (no grouping) in the decimal separator of the language,
 * texts are quoted and neutralized against formula injection.
 *
 * @param doc What the file says.
 * @param decimalSeparator The decimal separator of the language of the user.
 * @returns The text of the file.
 */
export function csvOf(doc: CsvDocument, decimalSeparator: string): string {
  const cell = (value: CsvCell): string =>
    typeof value === 'string' ? textField(value) : numberField(value, decimalSeparator);
  const line = (cells: readonly CsvCell[]): string => cells.map(cell).join(CSV_SEPARATOR);
  const lines = [
    textField(doc.title),
    ...doc.header.map((entry) => line([entry.label, entry.value])),
    '',
  ];
  doc.tables.forEach((table, position) => {
    if (position > 0) {
      lines.push('');
    }
    lines.push(textField(table.title), line(table.columns), ...table.rows.map(line));
    if (table.totals !== undefined) {
      lines.push(line(table.totals));
    }
  });
  return `${CSV_BOM}${lines.join(CSV_EOL)}${CSV_EOL}`;
}

/**
 * The name of a file from a title: lower case letters and digits joined by hyphens (accents
 * dropped), then the period when there is one, and the extension. A title with no letter or digit
 * gives `stats`.
 *
 * @param title The title (of the block).
 * @param extension The extension, without the dot.
 * @param period First and last day of the period, when known.
 */
export function fileNameOf(
  title: string,
  extension: string,
  period: { readonly from: string; readonly to: string } | null = null,
): string {
  const base =
    title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'stats';
  return period === null
    ? `${base}.${extension}`
    : `${base}-${period.from}_${period.to}.${extension}`;
}
