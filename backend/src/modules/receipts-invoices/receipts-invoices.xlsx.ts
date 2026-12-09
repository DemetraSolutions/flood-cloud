import { INVOICE_KEYS } from './receipts-invoices.documents.ts';
import type { InvoiceBucket, InvoiceKey } from './receipts-invoices.documents.ts';
import { MAX_SHEET_NAME_CHARS } from '../../shared/xlsx/writer.ts';
import type { XlsxSheet } from '../../shared/xlsx/writer.ts';
import type { Block, Report } from './receipts-invoices.compute.ts';
import { compareVat, vatKey } from './receipts-invoices.vat.ts';
import type { VatLine } from './receipts-invoices.vat.ts';

/**
 * The workbook of the report "receipts and invoices" (step DOC11a): one worksheet per place with a row per day, a row of totals and the numbers the invoices used. It is built only from the report the server calculated; the amounts are numeric cells in euros.
 *
 * @module
 */

/** The name of the worksheet of the invoices that have no place. */
export const NO_PLACE_SHEET = 'Senza punto vendita';

/** The name of the only worksheet of a month that has no data. */
export const EMPTY_SHEET = 'Totale';

const INVOICE_LABELS: Readonly<Record<InvoiceKey, string>> = Object.freeze({ TD01: 'TD01', TD02: 'TD02', TD03: 'TD03', TD06: 'TD06', TD25: 'TD25', TD26: 'TD26', 'TD24-ddt': 'TD24 da DDT', 'TD24-receipts': 'TD24 da scontrini', other: 'Altre' });

/** The label of a line of VAT: `22%`, `N6`, or the unknown rate. */
export function vatLabel(line: Pick<VatLine, 'rate' | 'nature'>): string {
  if (line.nature !== null) {
    return line.nature;
  }
  return line.rate === null ? 'senza aliquota' : `${String(line.rate)}%`;
}

/** Euros of an amount in cents. */
const euros = (cents: number): number => cents / 100;

/** Removes the spaces and apostrophes at the ends of a name (Excel refuses a name that starts or ends with an apostrophe). */
const trimEnds = (text: string): string => text.replace(/^[\s']+|[\s']+$/g, '');

/** Cuts a name to `chars` UTF-16 units without leaving half a surrogate pair, then trims its ends again. */
const cut = (text: string, chars: number): string => trimEnds(text.slice(0, chars).replace(/[\uD800-\uDBFF]$/, ''));

/**
 * The name of a worksheet from the name of a place: the characters Excel forbids (`[ ] : * ? / \`), the control characters and the lone surrogates become spaces, the spaces and apostrophes at the ends are removed (again after the cut), it is cut to {@link MAX_SHEET_NAME_CHARS} and made unique
 * (without regard to case) with a number. A name stored by a user can never make the workbook fail.
 *
 * @param raw The name of the place.
 * @param used The names already taken, in lower case; the new one is added.
 */
export function sheetName(raw: string, used: Set<string>): string {
  const clean = trimEnds(raw.toWellFormed().replace(/[\u0000-\u001F\u007F[\]:*?/\\\uFFFD\uFFFE\uFFFF]/g, ' ').replace(/\s+/g, ' '));
  const base = cut(clean === '' ? 'Punto vendita' : clean, MAX_SHEET_NAME_CHARS);
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) {
    const suffix = ` (${String(n)})`;
    name = `${cut(base, MAX_SHEET_NAME_CHARS - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

/** The columns of the report, from the lines of VAT found anywhere in it, so that every sheet has the same ones. */
function columnsOf(lines: readonly VatLine[]): { readonly header: string[]; readonly vat: readonly VatLine[] } {
  const vat = lines.map((line) => ({ ...line, taxableCents: 0, taxCents: 0 }));
  const header = ['Giorno', 'Lordo chiusure', 'Annullati', 'Resi', 'Corrispettivi netti', 'Scontrini', 'Scontrini annullati'];
  for (const line of vat) {
    header.push(`Imponibile ${vatLabel(line)}`, `Imposta ${vatLabel(line)}`);
  }
  header.push('Non ripartito', 'Non riscossi poi fatturati', 'Ricostruito dagli scontrini');
  for (const key of INVOICE_KEYS) {
    header.push(`Fatture ${INVOICE_LABELS[key]} (n)`, `Fatture ${INVOICE_LABELS[key]} (importo)`);
  }
  header.push('Totale fatture', 'Note di credito TD04 (n)', 'Note di credito TD04 (importo)', 'Totale combinato');
  return { header, vat };
}

/** A row of the sheet: the label, then the figures of a block in the order of the columns. */
function rowOf(label: string, block: Block, vat: readonly VatLine[]): (string | number)[] {
  const byKey = new Map(block.rt.vat.map((line) => [vatKey(line.rate, line.nature), line]));
  const cells: (string | number)[] = [label, euros(block.rt.grossCents), euros(block.rt.canceledCents), euros(block.rt.refundedCents), euros(block.rt.netCents), block.rt.receipts, block.rt.canceledReceipts];
  for (const column of vat) {
    const line = byKey.get(vatKey(column.rate, column.nature));
    cells.push(euros(line?.taxableCents ?? 0), euros(line?.taxCents ?? 0));
  }
  cells.push(euros(block.rt.unallocatedCents), euros(block.rt.invoicedReceiptsCents), block.rt.rebuilt ? 'sì' : '');
  const bucket = (value: InvoiceBucket): (string | number)[] => [value.count, euros(value.totalCents)];
  for (const key of INVOICE_KEYS) {
    cells.push(...bucket(block.invoices.byType[key]));
  }
  cells.push(euros(block.invoices.totalCents), ...bucket(block.invoices.creditNotes), euros(block.combinedCents));
  return cells;
}

/**
 * The worksheets of a report: one per place, in the order of the report, with the same columns (the rates and natures of the whole report). A place has a row per day with something, then `Totale`, then, for the invoices it issued, a row per sectional with the first and the last number and how many
 * documents. A month with no data gives one empty worksheet.
 *
 * @param report The report the server calculated.
 */
export function reportSheets(report: Report): XlsxSheet[] {
  const known = new Map<string, VatLine>();
  for (const place of report.places) {
    for (const line of place.totals.rt.vat) {
      known.set(vatKey(line.rate, line.nature), line);
    }
  }
  const { header, vat } = columnsOf([...known.values()].sort(compareVat));
  if (report.places.length === 0) {
    return [{ name: EMPTY_SHEET, columns: header, rows: [rowOf('Totale', report.totals, vat)] }];
  }
  const used = new Set<string>();
  return report.places.map((place) => {
    const rows: (string | number)[][] = place.days.map((day) => rowOf(day.date, day, vat));
    rows.push(rowOf('Totale', place.totals, vat));
    if (place.numbering.length > 0) {
      rows.push([], ['Numerazione', 'Sezionale', 'Dal numero', 'Al numero', 'Documenti']);
      for (const range of place.numbering) {
        rows.push([range.credit ? 'Note di credito' : 'Fatture', range.sectional ?? '', range.first, range.last, range.count]);
      }
    }
    return { name: sheetName(place.placeId === null ? NO_PLACE_SHEET : (place.name ?? place.placeId), used), columns: header, rows };
  });
}
