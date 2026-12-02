import { MAX_EXPORT_BYTES } from '../model.ts';
import type { CellKind, ReportCell, ReportDocument } from '../model.ts';
import { neutralizeFormula } from './formula.ts';
import { columnLetters, escapeXml, stripInvalid } from './xml.ts';
import { zipEntries } from './zip.ts';
import type { ZipEntry } from './zip.ts';

/** The media type of an XLSX file. */
export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The longest name of a worksheet, in characters (the limit of Excel). */
export const MAX_SHEET_NAME_CHARS = 31;

const MIN_WIDTH = 14;
const MAX_WIDTH = 40;
export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const MAIN_NAMESPACE = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const RELATIONSHIP_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Indexes of `cellXfs` in {@link STYLES}: normal text, bold text, then the numbers (normal, bold). */
export const STYLE = { text: 0, bold: 1, amount: 2, count: 3, quantity: 4, boldAmount: 5, boldCount: 6, boldQuantity: 7 } as const;

/**
 * The styles: one font and one bold font; the number formats `#,##0.00` (built-in 4), `#,##0` (built-in 3) and the custom 164
 * `#,##0.###`, each one plain and bold.
 */
const STYLES =
  `${XML_DECLARATION}<styleSheet xmlns="${MAIN_NAMESPACE}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.###"/></numFmts>` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="8">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** A cell of a worksheet: a text (inline string) or a number with a style. */
export type SheetCell = { readonly text: string; readonly style: number } | { readonly value: number; readonly style: number };

/** One row of a worksheet; `null` is an empty row. */
type SheetRow = readonly (SheetCell | null)[] | null;

/** The style of a numeric cell of a kind. */
export function numberStyle(kind: Exclude<CellKind, 'text'>, bold: boolean): number {
  const styles = bold ? { amount: STYLE.boldAmount, count: STYLE.boldCount, quantity: STYLE.boldQuantity } : { amount: STYLE.amount, count: STYLE.count, quantity: STYLE.quantity };
  return styles[kind];
}

/** A cell of the table: a number when it has one, else its text (empty text is no cell). */
function tableCell(cell: ReportCell, bold: boolean): SheetCell | null {
  if (cell.kind !== 'text' && cell.value !== null) {
    return { value: cell.value, style: numberStyle(cell.kind, bold) };
  }
  return cell.text === '' ? null : { text: cell.text, style: bold ? STYLE.bold : STYLE.text };
}

/** The XML of a cell; empty texts and the `null` cell write nothing. */
export function cellXml(row: number, column: number, cell: SheetCell | null): string {
  if (cell === null) {
    return '';
  }
  const reference = `${columnLetters(column)}${String(row)}`;
  const style = cell.style === STYLE.text ? '' : ` s="${String(cell.style)}"`;
  if ('value' in cell) {
    return `<c r="${reference}"${style}><v>${String(cell.value)}</v></c>`;
  }
  const clean = stripInvalid(cell.text);
  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(neutralizeFormula(clean))}</t></is></c>`;
}

/** The width of a column in characters: the longest text, within bounds. */
export function widthOf(texts: Iterable<string>): number {
  let longest = 0;
  for (const text of texts) {
    longest = Math.max(longest, text.length);
  }
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2));
}

/** The rows of the worksheet of a section, and the texts of each column (for the widths). */
function sheetRows(doc: ReportDocument, index: number): SheetRow[] {
  const section = doc.sections[index] as ReportDocument['sections'][number];
  const rows: SheetRow[] = [[{ text: doc.title, style: STYLE.bold }]];
  for (const line of doc.header) {
    rows.push([{ text: line.label, style: STYLE.text }, { text: line.value, style: STYLE.text }]);
  }
  rows.push([{ text: doc.generated, style: STYLE.text }], null);
  rows.push(section.columns.map((column) => ({ text: column.label, style: STYLE.bold })));
  for (const cells of section.rows) {
    rows.push(cells.map((cell) => tableCell(cell, false)));
  }
  if (section.totals !== null) {
    rows.push(section.totals.map((cell) => tableCell(cell, true)));
  }
  if (section.note !== null) {
    rows.push([{ text: section.note, style: STYLE.text }]);
  }
  return rows;
}

/** The XML of a worksheet from its rows. */
function sheetXml(rows: readonly SheetRow[]): string {
  const texts: string[][] = [];
  rows.forEach((row) => {
    row?.forEach((cell, column) => {
      if (cell !== null && 'text' in cell) {
        (texts[column] ??= []).push(cell.text);
      }
    });
  });
  const cols = texts.map((column, position) => `<col min="${String(position + 1)}" max="${String(position + 1)}" width="${String(widthOf(column))}" customWidth="1"/>`).join('');
  const data = rows
    .map((row, position) => {
      const number = position + 1;
      return row === null ? `<row r="${String(number)}"/>` : `<row r="${String(number)}">${row.map((cell, column) => cellXml(number, column, cell)).join('')}</row>`;
    })
    .join('');
  return `${XML_DECLARATION}<worksheet xmlns="${MAIN_NAMESPACE}"><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${data}</sheetData></worksheet>`;
}

/**
 * Names the worksheets from the titles of the sections: the characters Excel forbids (`[ ] : * ? / \`) become `_`, apostrophes at the
 * ends are removed, the name is cut to {@link MAX_SHEET_NAME_CHARS} characters, an empty name becomes `Sheet n` and a name already used
 * (without regard to case) gets ` (2)`, ` (3)`... so that the names are unique.
 *
 * @param titles The titles of the sections.
 * @returns One valid, unique name per title.
 */
export function sheetNames(titles: readonly string[]): string[] {
  const used = new Set<string>();
  return titles.map((title, index) => {
    const clean = (value: string): string => value.replace(/^'+|'+$/g, '');
    const base = clean(stripInvalid(title).replace(/[[\]:*?/\\]/g, '_').slice(0, MAX_SHEET_NAME_CHARS).toWellFormed()) || `Sheet ${String(index + 1)}`;
    let name = base;
    for (let attempt = 2; used.has(name.toLowerCase()); attempt += 1) {
      const suffix = ` (${String(attempt)})`;
      name = clean(base.slice(0, MAX_SHEET_NAME_CHARS - suffix.length)) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/**
 * Writes the report as an `.xlsx` file: one worksheet per section with the title in `A1` (bold), the header lines, the "generated" line,
 * an empty row, the table (bold header, numbers as numeric cells with the number format of their kind, bold totals) and the note. Text
 * cells are inline strings, never formulas, and a text a spreadsheet could read as a formula gets a leading apostrophe.
 *
 * @param doc The report.
 * @param maxBytes The largest file allowed, in bytes.
 * @returns The file.
 * @throws {ExportTooLargeError} If the file would be larger than `maxBytes`.
 */
export function renderXlsx(doc: ReportDocument, maxBytes: number = MAX_EXPORT_BYTES): Buffer {
  const names = sheetNames(doc.sections.map((section) => section.title));
  return packXlsx(names, names.map((_, index) => sheetXml(sheetRows(doc, index))), maxBytes);
}

/**
 * Packs worksheets (their XML) into an `.xlsx` file.
 *
 * @param names The valid, unique names of the worksheets ({@link sheetNames}).
 * @param sheets The XML of each worksheet, in the same order.
 * @param maxBytes The largest file allowed, in bytes.
 * @returns The file.
 * @throws {ExportTooLargeError} If the file would be larger than `maxBytes`.
 */
export function packXlsx(names: readonly string[], sheets: readonly string[], maxBytes: number): Buffer {
  const text = (content: string): Buffer => Buffer.from(content, 'utf8');
  return zipEntries([...workbookParts(names), ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${String(index + 1)}.xml`, data: text(sheet) }))], maxBytes);
}

/**
 * The entries of an `.xlsx` that are not worksheets (types, relationships, workbook, styles).
 *
 * @param names The valid, unique names of the worksheets ({@link sheetNames}); sheet `n` is `xl/worksheets/sheet<n>.xml`.
 * @returns The entries, to be written before the worksheets.
 */
export function workbookParts(names: readonly string[]): ZipEntry[] {
  const numbers = names.map((_, index) => index + 1);
  const text = (content: string): Buffer => Buffer.from(content, 'utf8');
  return [
      {
        name: '[Content_Types].xml',
        data: text(
          `${XML_DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
            numbers.map((number) => `<Override PartName="/xl/worksheets/sheet${String(number)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
        ),
      },
      { name: '_rels/.rels', data: text(`${XML_DECLARATION}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}"><Relationship Id="rId1" Type="${RELATIONSHIP_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
      {
        name: 'xl/workbook.xml',
        data: text(
          `${XML_DECLARATION}<workbook xmlns="${MAIN_NAMESPACE}" xmlns:r="${RELATIONSHIPS_NAMESPACE}"><sheets>` +
            names.map((name, index) => `<sheet name="${escapeXml(name)}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`).join('') +
            '</sheets></workbook>',
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: text(
          `${XML_DECLARATION}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">` +
            numbers.map((number) => `<Relationship Id="rId${String(number)}" Type="${RELATIONSHIP_TYPE}/worksheet" Target="worksheets/sheet${String(number)}.xml"/>`).join('') +
            `<Relationship Id="rId${String(names.length + 1)}" Type="${RELATIONSHIP_TYPE}/styles" Target="styles.xml"/></Relationships>`,
        ),
      },
      { name: 'xl/styles.xml', data: text(STYLES) },
  ];
}
