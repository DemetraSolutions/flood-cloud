import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { csvHeaderOf, csvLinesOf, decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { isNonFiscalSale } from './sales.filters.ts';
import { amountOf, fiscalNumberOf, idOf, listOf, localizedOf, objectOf, refundsOf, textOf } from './sales.mapper.ts';
import type { FiscalNumber } from './sales.mapper.ts';

export { CSV_BOM } from '../../shared/http/csv.ts';

/** An amount column: two decimals with a comma in the CSV, a real number in the XLSX. */
const AMOUNT_FORMAT = decimalFormat(2);

/** A quantity column: up to three decimals, with a comma in the CSV. */
const QUANTITY_FORMAT = decimalFormat(0, 3);

/** A text column. */
const text = (header: string): ExportColumn => ({ header });

/** An amount column. */
const amount = (header: string): ExportColumn => ({ header, format: AMOUNT_FORMAT });

/**
 * The columns of the table of the sales export (step DOC9a), in order: the ones of the legacy files of the receipts and of the charges, merged into one (the room of a charge, what is still to be paid), with the column of the products starting after the empty one. A file
 * of receipts and one of charges are the same file with the same columns. The CSV and the XLSX are both made from this table: the amounts and the quantities are numbers.
 */
export const SALES_EXPORT_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('ID'),
  text('DATA'),
  text('ORA'),
  text('AZIENDA'),
  text('PUNTO VENDITA'),
  text('DISPOSITIVO'),
  text('UTENTE'),
  text('TIPO'),
  text('NUMERO'),
  text('CAMERA'),
  text('CLIENTE'),
  amount('CONTANTI'),
  amount('ELETTRONICO'),
  amount('ASSEGNO'),
  amount('TICKETS'),
  amount('PREPAGATO'),
  amount('NON RISCOSSO'),
  amount('IMPONIBILE'),
  amount('TASSE'),
  amount('SCONTO'),
  amount('TOTALE'),
  text('TAVOLO'),
  text(''),
  text('ID PRODOTTO'),
  { header: 'QUANTITÀ', format: QUANTITY_FORMAT },
  text('NOME'),
  amount('PREZZO UNITARIO'),
  amount('PREZZO x QT'),
  amount('SCONTO %'),
  text('CATEGORIE'),
]);

/** The headers of {@link SALES_EXPORT_COLUMNS}. */
export const SALES_CSV_COLUMNS: readonly string[] = Object.freeze(SALES_EXPORT_COLUMNS.map((column) => column.header));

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
  return csvHeaderOf(SALES_EXPORT_COLUMNS);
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

/** The cells of a row: the ones given by their column name, the others empty. */
function row(values: Readonly<Record<string, string | number>>): ExportRow {
  return SALES_CSV_COLUMNS.map((column) => values[column] ?? '');
}

/** The line of one product of a sale or of a refund: empty cells where the sale has its own, then the product. */
function productLine(raw: unknown, names: SalesCsvNames, language: string | null): ExportRow {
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
    'ID PRODOTTO': idOf(line?.['_id']) ?? '',
    'QUANTITÀ': quantity,
    NOME: typeof name === 'string' ? (textOf(name) ?? '') : (localizedOf(name, language) ?? ''),
    'PREZZO UNITARIO': gross,
    'PREZZO x QT': Math.round(gross * quantity * 100) / 100,
    'SCONTO %': amountOf(price?.['discount']),
    CATEGORIE: categories.join(' | '),
  });
}

/** The rows of one sale: the sale, its products, then, for a sale canceled or returned, a line for each of its refunds that was not canceled and the products it returned. */
function saleRows(sale: Document, names: SalesCsvNames, language: string | null): ExportRow[] {
  const when = stampOf(sale['date']);
  const company = idOf(sale['companyId']);
  const place = idOf(sale['placeId']);
  const operator = idOf(sale['userId']);
  const customer = objectOf(sale['customer']);
  const device = objectOf(objectOf(sale['device'])?.['settings']);
  const tableName = textOf(objectOf(objectOf(sale['table'])?.['originalTable'])?.['name']) ?? '';
  const context = {
    ID: (sale['_id'] as ObjectId).toHexString(),
    AZIENDA: (company === null ? undefined : names.companies.get(company)) ?? '',
    'PUNTO VENDITA': (place === null ? undefined : names.places.get(place)) ?? '',
    DISPOSITIVO: textOf(device?.['name']) ?? '',
    UTENTE: (operator === null ? undefined : names.operators.get(operator)) ?? '',
    TAVOLO: tableName,
  };
  const type = isNonFiscalSale(sale) ? 'Preventivo' : (TYPE_NAMES[String(sale['receiptType'])] ?? '');
  const lines = [
    row({
      ...context,
      DATA: when.date,
      ORA: when.time,
      TIPO: type,
      NUMERO: numberTextOf(fiscalNumberOf(sale['fiscalReceiptInfo'])),
      CAMERA: textOf(objectOf(sale['hotel'])?.['roomName']) ?? '',
      CLIENTE: displayNameOf(clearText(customer?.['companyName']), clearText(customer?.['name']), clearText(customer?.['surname'])) ?? '',
      CONTANTI: amountOf(sale['cashAmount']),
      ELETTRONICO: amountOf(sale['electronicAmount']),
      ASSEGNO: amountOf(sale['chequeAmount']),
      TICKETS: amountOf(sale['ticketsAmount']),
      PREPAGATO: amountOf(sale['paymentDiscountAmount']),
      'NON RISCOSSO': amountOf(sale['unpaid']),
      IMPONIBILE: amountOf(sale['finalTotalTaxableWithoutDiscount']),
      TASSE: amountOf(sale['finalTotalTax']),
      SCONTO: amountOf(sale['discountValue']),
      TOTALE: amountOf(sale['finalTotalCheckout']),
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
          IMPONIBILE: amountOf(returned?.['totalNoTax']),
          TASSE: amountOf(returned?.['taxValue']),
          TOTALE: amountOf(returned?.['priceTaxed']),
        }),
        ...listOf(refund['returnedGoods']).map((line) => productLine(line, names, language)),
      );
    }
  }
  return lines;
}

/**
 * The rows of some sales: a row for the sale, one for each of its products and, for a sale canceled or returned, one for each of its refunds (`Annullo` or `Reso`) with the products it returned, every row with the same number of cells as the columns. The amounts and the
 * quantities are numbers; the texts are written as they are (the CSV makes them safe with `csvCell`).
 *
 * @param sales The sales, read with {@link SALES_CSV_PROJECTION}.
 * @param names The names of the companies, places, operators and categories they reference.
 * @param language The language of the user: the names of the products are written in it.
 */
export function salesExportRows(sales: readonly Document[], names: SalesCsvNames, language: string | null): ExportRow[] {
  return sales.flatMap((sale) => saleRows(sale, names, language));
}

/**
 * The lines of some sales as a CSV, each with its line end (CRLF): the rows of {@link salesExportRows}, with every text cell through `csvCell` (a cell that could be read as a formula gets a leading apostrophe and a cell that holds the separator, a quotation mark or a
 * line break is quoted) and the amounts with their decimal comma.
 *
 * @param sales The sales, read with {@link SALES_CSV_PROJECTION}.
 * @param names The names of the companies, places, operators and categories they reference.
 * @param language The language of the user: the names of the products are written in it.
 */
export function salesCsvLines(sales: readonly Document[], names: SalesCsvNames, language: string | null): string {
  return csvLinesOf(SALES_EXPORT_COLUMNS, salesExportRows(sales, names, language));
}
