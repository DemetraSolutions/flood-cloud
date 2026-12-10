/** The byte order mark that makes Excel read a CSV file as UTF-8. */
export const CSV_BOM = '﻿';

/** The characters a spreadsheet reads as the start of a formula, or that it strips: a cell that starts with one is made text. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One cell of a CSV file separated by semicolons (the Italian Excel): a cell that could be read as a formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage return) gets a leading apostrophe, then a cell that holds
 * the separator, a quotation mark or a line break is quoted, with the quotation marks doubled.
 *
 * @param value The text of the cell.
 * @returns The text to write in the file.
 */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
