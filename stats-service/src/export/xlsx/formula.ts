/**
 * What a spreadsheet may read as the start of a formula: `=`, `+`, `-`, `@` and their full-width forms, after any white space, and a
 * tab or a carriage return, with or without what follows. Apostrophes before all of it are part of the prefix.
 */
const FORMULA_START = /^'*(?:[\t\r]|\s*[=+\-@＝＋－＠])/;

/**
 * Makes a text safe to be written in a cell of a spreadsheet or of a CSV file: a text that could be read as a formula gets one more
 * leading apostrophe. Numbers are never passed through this function: a negative number is a number, not a formula.
 *
 * @param value The text of the cell.
 * @returns The text to write.
 */
export function neutralizeFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}
