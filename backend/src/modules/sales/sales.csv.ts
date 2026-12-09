import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { csvCell } from '../diagnostics/diagnostics.csv.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { isNonFiscalSale } from './sales.filters.ts';
import { amountOf, fiscalNumberOf, idOf, listOf, localizedOf, objectOf, refundsOf, textOf } from './sales.mapper.ts';
import type { FiscalNumber } from './sales.mapper.ts';

export { CSV_BOM } from '../diagnostics/diagnostics.csv.ts';

/**
 * The columns of the CSV of the sales (step DOC9a), in order: the ones of the legacy files of the receipts and of the charges, merged into one (the room of a charge, what is still to be paid), with the column of the products starting after the empty one. A file of receipts
 * and one of charges are the same file with the same columns.
 */
export const SALES_CSV_COLUMNS: readonly string[] = Object.freeze([
  'ID',
  'DATA',
  'ORA',
  'AZIENDA',
  'PUNTO VENDITA',
  'DISPOSITIVO',
  'UTENTE',
  'TIPO',
  'NUMERO',
  'CAMERA',
  'CLIENTE',
  'CONTANTI',
  'ELETTRONICO',
  'ASSEGNO',
  'TICKETS',
  'PREPAGATO',
  'NON RISCOSSO',
  'IMPONIBILE',
  'TASSE',
  'SCONTO',
  'TOTALE',
  'TAVOLO',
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

/** The name of each kind of sale in the file; a sale that is not fiscal (the quote of the UM mode) is `Preventivo`. */
const TYPE_NAMES: Readonly<Record<string, string>> = Object.freeze({ receipt: 'Scontrino', charge: 'Addebito', invoice: 'Fattura' });

/** The fields of a sale the file reads: the lines are cut to what a row of the file shows. */
export const SALES_CSV_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  receiptType: 1,
  sType: 1,
  date: 1,
  companyId: 1,
  placeId: 1,
  userId: 1,
  'customer.name': 1,
  'customer.surname': 1,
  'customer.companyName': 1,
  'device.settings.name': 1,
  'fiscalReceiptInfo.number': 1,
  'fiscalReceiptInfo.reportNumber': 1,
  fiscalState: 1,
  unpaid: 1,
  cashAmount: 1,
  electronicAmount: 1,
  chequeAmount: 1,
  ticketsAmount: 1,
  paymentDiscountAmount: 1,
  finalTotalTaxableWithoutDiscount: 1,
  finalTotalTax: 1,
  discountValue: 1,
  finalTotalCheckout: 1,
  'table.originalTable.name': 1,
  'hotel.roomName': 1,
  'products._id': 1,
  'products.name': 1,
  'products.qt': 1,
  'products.categories': 1,
  'products.price.taxed': 1,
  'products.price.discount': 1,
  'refund.canceled': 1,
  'refund.fiscalReceiptInfo.date': 1,
  'refund.fiscalReceiptInfo.number': 1,
  'refund.fiscalReceiptInfo.reportNumber': 1,
  'refund.returnedGoodsValue.totalNoTax': 1,
  'refund.returnedGoodsValue.taxValue': 1,
  'refund.returnedGoodsValue.priceTaxed': 1,
  'refund.returnedGoods._id': 1,
  'refund.returnedGoods.name': 1,
  'refund.returnedGoods.qt': 1,
  'refund.returnedGoods.categories': 1,
  'refund.returnedGoods.price.taxed': 1,
  'refund.returnedGoods.price.discount': 1,
});

/** The date and the time in the Italian time zone, as the legacy file (`dd-mm-yyyy` and `HH:MM:SS`). */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** An amount as the Italian Excel reads it: two decimals with a comma, no thousands separator. It is made from a number, so it holds nothing a spreadsheet could run (a `-` is a sign). */
const AMOUNT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** A quantity: up to three decimals, with a comma. */
const QUANTITY = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 3, useGrouping: false });

/** The names a batch of sales needs from the rest of the group, by hexadecimal id. */
export interface SalesCsvNames {
  readonly companies: ReadonlyMap<string, string>;
  readonly places: ReadonlyMap<string, string>;
  readonly operators: ReadonlyMap<string, string>;
  /** The names of the categories in the language of the user. */
  readonly categories: ReadonlyMap<string, string>;
}

/** The ids of the companies, places and categories a batch of sales names (the lines of its refunds included). */
export function salesReferencedIds(sales: readonly Document[]): { readonly companies: ObjectId[]; readonly places: ObjectId[]; readonly categories: ObjectId[] } {
  const companies = new Map<string, ObjectId>();
  const places = new Map<string, ObjectId>();
  const categories = new Map<string, ObjectId>();
  const remember = (into: Map<string, ObjectId>, raw: unknown): void => {
    const id = idOf(raw);
    if (id !== null) {
      into.set(id, ObjectId.createFromHexString(id));
    }
  };
  for (const sale of sales) {
    remember(companies, sale['companyId']);
    remember(places, sale['placeId']);
    const lines = [...listOf(sale['products']), ...refundsOf(sale['refund']).flatMap((refund) => listOf(refund['returnedGoods']))];
    for (const line of lines) {
      for (const category of listOf(objectOf(line)?.['categories'])) {
        remember(categories, category);
      }
    }
  }
  return { companies: [...companies.values()], places: [...places.values()], categories: [...categories.values()] };
}

/** The header line, with its line end. */
export function salesCsvHeader(): string {
  return `${SALES_CSV_COLUMNS.map(csvCell).join(SEPARATOR)}\r\n`;
}

/** The date and the time of an instant, in the Italian time zone. */
function stampOf(at: unknown): { readonly date: string; readonly time: string } {
  const parts = Object.fromEntries(ITALY.formatToParts(at instanceof Date ? at : new Date(0)).map((part) => [part.type, part.value]));
  return { date: `${parts['day']!}-${parts['month']!}-${parts['year']!}`, time: `${parts['hour']!}:${parts['minute']!}:${parts['second']!}` };
}

/** The number of a receipt as the legacy file wrote it: the closure and the receipt, four digits each (`0012-0345`); empty when it lacks either. */
function numberTextOf(number: FiscalNumber | null): string {
  return number === null || number.report === null || number.number === null ? '' : `${String(number.report).padStart(4, '0')}-${String(number.number).padStart(4, '0')}`;
}

/** The cells of a line of the file: the ones given by their column name, the others empty. */
function row(values: Readonly<Record<string, string>>): string {
  return `${SALES_CSV_COLUMNS.map((column) => values[column] ?? '').join(SEPARATOR)}\r\n`;
}

/** The line of one product of a sale or of a refund: empty cells where the sale has its own, then the product. */
function productLine(raw: unknown, names: SalesCsvNames, language: string | null): string {
  const line = objectOf(raw);
  const price = objectOf(line?.['price']);
  const quantity = amountOf(line?.['qt']);
  const gross = amountOf(price?.['taxed']);
  const name: unknown = line?.['name'];
  const categories = listOf(line?.['categories']).flatMap((category) => {
    const id = idOf(category);
    return id === null || !names.categories.has(id) ? [] : [names.categories.get(id)!];
  });
  return row({
    'ID PRODOTTO': csvCell(idOf(line?.['_id']) ?? ''),
    'QUANTITÀ': QUANTITY.format(quantity),
    NOME: csvCell(typeof name === 'string' ? (textOf(name) ?? '') : (localizedOf(name, language) ?? '')),
    'PREZZO UNITARIO': AMOUNT.format(gross),
    'PREZZO x QT': AMOUNT.format(Math.round(gross * quantity * 100) / 100),
    'SCONTO %': AMOUNT.format(amountOf(price?.['discount'])),
    CATEGORIE: csvCell(categories.join(' | ')),
  });
}

/** The lines of one sale: the sale, its products, then, for a sale canceled or returned, a line for each of its refunds that was not canceled and the products it returned. */
function saleLines(sale: Document, names: SalesCsvNames, language: string | null): string {
  const when = stampOf(sale['date']);
  const company = idOf(sale['companyId']);
  const place = idOf(sale['placeId']);
  const operator = idOf(sale['userId']);
  const customer = objectOf(sale['customer']);
  const device = objectOf(objectOf(sale['device'])?.['settings']);
  const tableName = textOf(objectOf(objectOf(sale['table'])?.['originalTable'])?.['name']) ?? '';
  const context = {
    ID: csvCell((sale['_id'] as ObjectId).toHexString()),
    AZIENDA: csvCell((company === null ? undefined : names.companies.get(company)) ?? ''),
    'PUNTO VENDITA': csvCell((place === null ? undefined : names.places.get(place)) ?? ''),
    DISPOSITIVO: csvCell(textOf(device?.['name']) ?? ''),
    UTENTE: csvCell((operator === null ? undefined : names.operators.get(operator)) ?? ''),
    TAVOLO: csvCell(tableName),
  };
  const type = isNonFiscalSale(sale) ? 'Preventivo' : (TYPE_NAMES[String(sale['receiptType'])] ?? '');
  const lines = [
    row({
      ...context,
      DATA: when.date,
      ORA: when.time,
      TIPO: type,
      NUMERO: numberTextOf(fiscalNumberOf(sale['fiscalReceiptInfo'])),
      CAMERA: csvCell(textOf(objectOf(sale['hotel'])?.['roomName']) ?? ''),
      CLIENTE: csvCell(displayNameOf(clearText(customer?.['companyName']), clearText(customer?.['name']), clearText(customer?.['surname'])) ?? ''),
      CONTANTI: AMOUNT.format(amountOf(sale['cashAmount'])),
      ELETTRONICO: AMOUNT.format(amountOf(sale['electronicAmount'])),
      ASSEGNO: AMOUNT.format(amountOf(sale['chequeAmount'])),
      TICKETS: AMOUNT.format(amountOf(sale['ticketsAmount'])),
      PREPAGATO: AMOUNT.format(amountOf(sale['paymentDiscountAmount'])),
      'NON RISCOSSO': AMOUNT.format(amountOf(sale['unpaid'])),
      IMPONIBILE: AMOUNT.format(amountOf(sale['finalTotalTaxableWithoutDiscount'])),
      TASSE: AMOUNT.format(amountOf(sale['finalTotalTax'])),
      SCONTO: AMOUNT.format(amountOf(sale['discountValue'])),
      TOTALE: AMOUNT.format(amountOf(sale['finalTotalCheckout'])),
    }),
    ...listOf(sale['products']).map((line) => productLine(line, names, language)),
  ];
  if (sale['fiscalState'] === 'canceled' || sale['fiscalState'] === 'refunded') {
    const refundType = sale['fiscalState'] === 'canceled' ? 'Annullo' : 'Reso';
    for (const refund of refundsOf(sale['refund'])) {
      // A refund that was canceled no longer counts: the legacy file still wrote it.
      if (refund['canceled'] === true) {
        continue;
      }
      const info = objectOf(refund['fiscalReceiptInfo']);
      const returned = objectOf(refund['returnedGoodsValue']);
      const at = stampOf(info?.['date']);
      lines.push(
        row({
          ...context,
          DATA: at.date,
          ORA: at.time,
          TIPO: refundType,
          NUMERO: numberTextOf(fiscalNumberOf(info)),
          IMPONIBILE: AMOUNT.format(amountOf(returned?.['totalNoTax'])),
          TASSE: AMOUNT.format(amountOf(returned?.['taxValue'])),
          TOTALE: AMOUNT.format(amountOf(returned?.['priceTaxed'])),
        }),
        ...listOf(refund['returnedGoods']).map((line) => productLine(line, names, language)),
      );
    }
  }
  return lines.join('');
}

/**
 * The lines of some sales, each with its line end (CRLF): a line for the sale, one for each of its products and, for a sale canceled or returned, one for each of its refunds (`Annullo` or `Reso`) with the products it returned, every line with the same number of cells as
 * the header. Every text cell goes through `csvCell`: a cell that could be read as a formula gets a leading apostrophe and a cell that holds the separator, a quotation mark or a line break is quoted; the amounts are made from numbers.
 *
 * @param sales The sales, read with {@link SALES_CSV_PROJECTION}.
 * @param names The names of the companies, places, operators and categories they reference.
 * @param language The language of the user: the names of the products are written in it.
 */
export function salesCsvLines(sales: readonly Document[], names: SalesCsvNames, language: string | null): string {
  return sales.map((sale) => saleLines(sale, names, language)).join('');
}
