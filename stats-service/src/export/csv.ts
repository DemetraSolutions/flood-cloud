import { createFormatting } from './format.ts';
import { MAX_EXPORT_BYTES, ExportTooLargeError } from './model.ts';
import type { CellKind, ReportCell, ReportDocument } from './model.ts';
import { neutralizeFormula } from './xlsx/formula.ts';

/** The media type of a CSV export. */
export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

export const BOM = '﻿';
export const SEPARATOR = ';';
export const EOL = '\r\n';
const DECIMALS: Readonly<Record<Exclude<CellKind, 'text'>, number>> = { amount: 2, count: 0, quantity: 3 };

/** A text cell: neutralized against formulas and always quoted (quotes doubled), so a comma, a tab or a line break never splits or shapes a cell. */
export function textField(text: string): string {
  return `"${neutralizeFormula(text).replaceAll('"', '""')}"`;
}

/** The plain number of a numeric cell: no grouping, the decimal separator of the language, no `-0`. */
export function numberField(kind: Exclude<CellKind, 'text'>, value: number, decimalSeparator: string): string {
  let plain = value.toFixed(DECIMALS[kind]);
  if (kind === 'quantity' && plain.includes('.')) {
    plain = plain.replace(/\.?0+$/, '');
  }
  if (/^-0(\.0*)?$/.test(plain)) {
    plain = plain.slice(1);
  }
  return plain.replace('.', decimalSeparator);
}

/**
 * Writes the report as CSV: UTF-8 with a byte order mark, `;` as separator, CRLF line ends. The title, the header lines (`label;value`)
 * and the "generated" line come first, then an empty line and, for each section, its title, the header of its columns, its rows, the
 * totals and the note, with an empty line between sections. Numbers are the plain number in the decimal separator of the language
 * (amounts with 2 decimals, counts with none, quantities with up to 3); every text is quoted and neutralized against
 * formula injection (a leading `=`, `+`, `-`, `@`, tab or carriage return gets an apostrophe in front).
 *
 * @param doc The report.
 * @param maxBytes The largest file allowed, in bytes.
 * @returns The file.
 * @throws {ExportTooLargeError} If the file would be larger than `maxBytes`.
 */
export function renderCsv(doc: ReportDocument, maxBytes: number = MAX_EXPORT_BYTES): Buffer {
  const { decimalSeparator } = createFormatting(doc.lang);
  const cell = (value: ReportCell): string => {
    if (value.kind === 'text') {
      return textField(value.text);
    }
    return value.value === null ? '' : numberField(value.kind, value.value, decimalSeparator);
  };
  const line = (fields: readonly string[]): string => fields.join(SEPARATOR);
  const lines: string[] = [textField(doc.title), ...doc.header.map((entry) => line([textField(entry.label), textField(entry.value)])), textField(doc.generated), ''];
  doc.sections.forEach((section, position) => {
    if (position > 0) {
      lines.push('');
    }
    lines.push(textField(section.title), line(section.columns.map((column) => textField(column.label))));
    for (const row of section.rows) {
      lines.push(line(row.map(cell)));
    }
    if (section.totals !== null) {
      lines.push(line(section.totals.map(cell)));
    }
    if (section.note !== null) {
      lines.push(textField(section.note));
    }
  });
  const content = Buffer.from(`${BOM}${lines.join(EOL)}${EOL}`, 'utf8');
  if (content.length > maxBytes) {
    throw new ExportTooLargeError();
  }
  return content;
}
