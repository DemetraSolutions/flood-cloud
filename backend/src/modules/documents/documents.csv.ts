import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { csvCell } from '../diagnostics/diagnostics.csv.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { amountOf, idOf, listOf, localizedOf, objectOf, textOf } from '../sales/sales.mapper.ts';

export { CSV_BOM } from '../diagnostics/diagnostics.csv.ts';

/** The columns of the CSV, in order: the ones of the legacy file, with the column of the products starting after the empty one. */
export const CSV_COLUMNS: readonly string[] = Object.freeze([
  'ID',
  'DATA',
  'ORA',
  'AZIENDA',
  'PUNTO VENDITA',
  'UTENTE',
  'TIPO',
  'NUMERO',
  'CLIENTE',
  'IMPONIBILE',
  'TASSE',
  'SCONTO',
  'TOTALE',
  '',
  'ID PRODOTTO',
  'QUANTITÀ',
  'NOME',
  'PREZZO UNITARIO',
  'PREZZO x QT',
  'SCONTO %',
  'CATEGORIE',
]);

/** The separator of the file (the Italian Excel), as the other exports. */
const SEPARATOR = ';';

/** The name of each type of document in the file. */
const TYPE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  invoice: 'Fattura',
  'credit-note': 'Nota di credito',
  delivery: 'DDT',
  estimate: 'Preventivo',
  'customer-order': 'Ordine cliente',
  order: 'Ordine fornitore',
});

/** The fields of a document the file reads: the lines are cut to what a row of the file shows. */
export const CSV_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  type: 1,
  number: 1,
  prefixSuffix: 1,
  date: 1,
  companyId: 1,
  'company.name': 1,
  'company.invoicesPS': 1,
  placeId: 1,
  userId: 1,
  'counterpart.name': 1,
  'counterpart.surname': 1,
  'counterpart.companyName': 1,
  totalTaxable: 1,
  totalTax: 1,
  discountValue: 1,
  total: 1,
  'records._id': 1,
  'records.freeProduct': 1,
  'records.qt': 1,
  'records.name': 1,
  'records.categories': 1,
  'records.price.taxed': 1,
  'records.price.discount': 1,
});

/** The date and the time in the Italian time zone, as the legacy file (`dd-mm-yyyy` and `HH:MM:SS`). */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** An amount as the Italian Excel reads it: two decimals with a comma, no thousands separator. It is made from a number, so it holds nothing a spreadsheet could run (a `-` is a sign). */
const AMOUNT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** A quantity: up to three decimals, with a comma. */
const QUANTITY = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 3, useGrouping: false });

/** The names a batch of documents needs from the rest of the group, by hexadecimal id. */
export interface CsvNames {
  readonly places: ReadonlyMap<string, string>;
  readonly operators: ReadonlyMap<string, string>;
  /** The names of the categories in the language of the user. */
  readonly categories: ReadonlyMap<string, string>;
}

/** An id stored as an `ObjectId` or as its hexadecimal text (the legacy has both), as an `ObjectId`; `null` for anything else. */
function objectIdOf(value: unknown): ObjectId | null {
  const id = idOf(value);
  return id === null ? null : ObjectId.createFromHexString(id);
}

/** The ids of the places and of the categories a batch of documents names. */
export function referencedIds(documents: readonly Document[]): { readonly places: ObjectId[]; readonly categories: ObjectId[] } {
  const places = new Map<string, ObjectId>();
  const categories = new Map<string, ObjectId>();
  for (const document of documents) {
    const place = objectIdOf(document['placeId']);
    if (place !== null) {
      places.set(place.toHexString(), place);
    }
    for (const line of listOf(document['records'])) {
      for (const raw of listOf(objectOf(line)?.['categories'])) {
        const category = objectIdOf(raw);
        if (category !== null) {
          categories.set(category.toHexString(), category);
        }
      }
    }
  }
  return { places: [...places.values()], categories: [...categories.values()] };
}

/** The header line, with its line end. */
export function csvHeader(): string {
  return `${CSV_COLUMNS.map(csvCell).join(SEPARATOR)}\r\n`;
}

/** The line of one document: the cells of the document, then the empty ones of the products. */
function documentLine(document: Document, names: CsvNames): string {
  const stamp = Object.fromEntries(ITALY.formatToParts(new Date(document['date'] as Date)).map((part) => [part.type, part.value]));
  const company = objectOf(document['company']);
  const counterpart = objectOf(document['counterpart']);
  const operator = idOf(document['userId']);
  const place = idOf(document['placeId']);
  const type = String(document['type']);
  const cells = [
    csvCell((document['_id'] as ObjectId).toHexString()),
    `${stamp['day']!}-${stamp['month']!}-${stamp['year']!}`,
    `${stamp['hour']!}:${stamp['minute']!}:${stamp['second']!}`,
    csvCell(textOf(company?.['name']) ?? ''),
    csvCell((place === null ? undefined : names.places.get(place)) ?? ''),
    csvCell((operator === null ? undefined : names.operators.get(operator)) ?? ''),
    TYPE_NAMES[type]!,
    csvCell(displayNumber(document['number'], document['prefixSuffix'], company?.['invoicesPS']) ?? ''),
    csvCell(displayNameOf(clearText(counterpart?.['companyName']), clearText(counterpart?.['name']), clearText(counterpart?.['surname'])) ?? ''),
    AMOUNT.format(amountOf(document['totalTaxable'])),
    AMOUNT.format(amountOf(document['totalTax'])),
    AMOUNT.format(amountOf(document['discountValue'])),
    AMOUNT.format(amountOf(document['total'])),
  ];
  return `${[...cells, ...Array.from({ length: CSV_COLUMNS.length - cells.length }, () => '')].join(SEPARATOR)}\r\n`;
}

/** The line of one product of a document: empty cells where the document has its own, then the product. */
function productLine(raw: unknown, names: CsvNames, language: string | null): string {
  const line = objectOf(raw);
  const price = objectOf(line?.['price']);
  const quantity = amountOf(line?.['qt']);
  const gross = amountOf(price?.['taxed']);
  const name: unknown = line?.['name'];
  const categories = listOf(line?.['categories']).flatMap((category) => {
    const id = idOf(category);
    return id === null || !names.categories.has(id) ? [] : [names.categories.get(id)!];
  });
  const cells = [
    csvCell(idOf(line?.['_id']) ?? ''),
    QUANTITY.format(quantity),
    csvCell(typeof name === 'string' ? (textOf(name) ?? '') : (localizedOf(name, language) ?? '')),
    AMOUNT.format(gross),
    AMOUNT.format(Math.round(gross * quantity * 100) / 100),
    AMOUNT.format(amountOf(price?.['discount'])),
    csvCell(categories.join(' | ')),
  ];
  const leading = CSV_COLUMNS.indexOf('ID PRODOTTO');
  return `${[...Array.from({ length: leading }, () => ''), ...cells].join(SEPARATOR)}\r\n`;
}

/**
 * The lines of some documents, each with its line end (CRLF): a line for the document and one for each of its products, every line with the same number of cells as the header. Every text cell goes through `csvCell`: a cell that could be read as a formula gets a
 * leading apostrophe and a cell that holds the separator, a quotation mark or a line break is quoted; the amounts are made from numbers. The name of the operator, of the place and of the categories come from `names`.
 *
 * @param documents The documents, read with {@link CSV_PROJECTION}.
 * @param names The names of the places, operators and categories they reference.
 * @param language The language of the user: the names of the products are written in it.
 */
export function csvLines(documents: readonly Document[], names: CsvNames, language: string | null): string {
  return documents.map((document) => documentLine(document, names) + listOf(document['records']).map((line) => productLine(line, names, language)).join('')).join('');
}
