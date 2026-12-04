import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AMOUNT8_SCALE, ZERO, add, compare, divide, formatDecimal, fromNumber, isZero, mul, priceAfterPercent, round } from '../../../../fatturapa/src/index.ts';
import type { Decimal } from '../../../../fatturapa/src/index.ts';
import { localDay } from '../document-numbering/numbering.resolve.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { amountOf, listOf, numberOrNull, recordOf, textOrNull } from '../sales/sales.document.ts';
import { idOf } from '../sales/sales.mapper.ts';
import type { CalcPrice, CopiedLine, DocumentAdjustment } from './documents.calc.ts';

/**
 * What an invoice that gathers other documents is made of (`doc/Tasks.md` step DOC4b): the lines the **server** copies from the delivery notes (as they were saved: price, discount and tax rate are never read again from the price list) and the lines it writes for the sales
 * (receipts and charges) a summary invoice gathers. Pure functions over documents the caller already read inside the perimeter of the user: nothing here reads a database or the clock.
 *
 * @module
 */

/** What is wrong with one of the sources: the position in the list of ids of the request and the issue. */
export interface SourceProblem {
  /** Index in `deliveryIds` or `saleIds`. */
  readonly index: number;
  readonly issue: string;
}

/** The lines copied from some sources, the discount or surcharge on the whole document they share, and what could not be copied. */
export interface CopiedLines {
  readonly lines: readonly CopiedLine[];
  /** The discount or surcharge every source has on its whole document (the same one: the invoice applies it to all its lines); `null` when none has one. */
  readonly adjustment: DocumentAdjustment | null;
  readonly problems: readonly SourceProblem[];
}

const LANGUAGE_CODE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})?$/;

/** Most characters of the name of a line (the sale keeps at most 200). */
const MAX_NAME = 200;

/** Whether a value is a number (finite). */
const isNumber = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);

/** The exact decimal of a finite number. */
const dec = (value: number): Decimal => fromNumber(value)!;

/** A decimal as a number rounded to eight decimals. */
const num8 = (value: Decimal): number => Number(formatDecimal(round(value, AMOUNT8_SCALE), 0, AMOUNT8_SCALE));

/** The id a stored reference names: an `ObjectId`, or the text of one. */
function objectIdOf(raw: unknown): ObjectId | null {
  const text = idOf(raw);
  return text === null ? null : ObjectId.createFromHexString(text);
}

/** The name of a line as a text by language: the stored one (a text by language, or a text, written in `language`), cut to a safe length; `null` when it has none. */
function nameOf(raw: unknown, language: string): Record<string, string> | null {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, MAX_NAME);
    return text === '' ? null : { [language]: text };
  }
  const entries = Object.entries(recordOf(raw))
    .filter((entry): entry is [string, string] => LANGUAGE_CODE.test(entry[0]) && typeof entry[1] === 'string' && entry[1].trim() !== '')
    .slice(0, 20)
    .map(([code, text]): [string, string] => [code, text.trim().slice(0, MAX_NAME)]);
  return entries.length === 0 ? null : Object.fromEntries(entries);
}

/** The tax rate a saved price carries, or `null` when it has none that is a rate between 0 and 100: `taxData` first, then `tax`. */
function taxDataOf(price: Document): CalcPrice['taxData'] | null {
  const data = recordOf(price['taxData']);
  const rate = numberOrNull(data['value']) ?? numberOrNull(price['tax']);
  if (rate === null || rate < 0 || rate > 100) {
    return null;
  }
  return { id: textOrNull(data['id']), value: rate, natura: textOrNull(data['natura']), description: textOrNull(data['description']), department: numberOrNull(data['department']) };
}

/** The line a delivery note record gives, `null` when it is not one the invoice can carry (no name, quantity, price or tax rate). */
function copiedFromRecord(record: Document, language: string): CopiedLine | null {
  const price = recordOf(record['price']);
  const taxData = taxDataOf(price);
  const name = nameOf(record['name'], language);
  const discount = price['discount'] === undefined || price['discount'] === null ? 0 : price['discount'];
  const stamp = textOrNull(record['timestampId']);
  if (taxData === null || name === null || !isNumber(record['qt']) || !isNumber(price['price']) || !isNumber(discount) || discount < 0 || discount > 100) {
    return null;
  }
  return {
    copied: true,
    productId: record['freeProduct'] === true ? null : objectIdOf(record['_id']),
    timestampId: stamp === null || stamp.length > 64 ? null : stamp,
    name,
    quantity: record['qt'],
    net: price['price'],
    discount,
    listId: textOrNull(price['listId']),
    currency: textOrNull(price['currency']),
    taxData,
    xml: null,
  };
}

/** The discount or surcharge on the whole of a document, `null` when it has none. `undefined` for one that cannot be reproduced (an amount with no percentage). */
function adjustmentOf(document: Document): DocumentAdjustment | null | undefined {
  const type = document['adjustmentType'];
  const percentage = amountOf(document['discountPercentage']);
  if (type !== 'discount' && type !== 'surcharge') {
    return amountOf(document['discountValue']) > 0 && percentage === 0 ? undefined : null;
  }
  if (percentage === 0) {
    return amountOf(document['discountValue']) > 0 ? undefined : null;
  }
  return percentage > 0 && percentage <= 100 ? { type, percentage } : undefined;
}

/**
 * The lines a deferred invoice copies from the delivery notes it gathers: every record of every delivery note, in the order of the request and of the notes, with the price, the discount and the tax rate it was saved with. A record that cannot be carried (no name, quantity,
 * price or tax rate that is a number) is a problem of its note (`records`), and so is a note whose discount on the whole cannot be written as a percentage (`adjustment`) or differs from the one of the others (`adjustmentMismatch`: the invoice has one for all its lines).
 *
 * @param documents The delivery notes, in the order of the request.
 * @param language The language the names of the lines are written in when a note kept them as a plain text.
 */
export function copiedLinesOfDeliveries(documents: readonly Document[], language: string): CopiedLines {
  const lines: CopiedLine[] = [];
  const problems: SourceProblem[] = [];
  let adjustment: DocumentAdjustment | null = null;
  documents.forEach((document, index) => {
    const records = listOf(document['records']);
    const copied = records.map((record) => copiedFromRecord(record, language));
    if (records.length === 0 || copied.some((line) => line === null)) {
      problems.push({ index, issue: 'records' });
    } else {
      lines.push(...(copied as CopiedLine[]));
    }
    const own = adjustmentOf(document);
    if (own === undefined) {
      problems.push({ index, issue: 'adjustment' });
    } else if (index === 0) {
      adjustment = own;
    } else if (own?.type !== adjustment?.type || own?.percentage !== adjustment?.percentage) {
      problems.push({ index, issue: 'adjustmentMismatch' });
    }
  });
  return { lines, adjustment, problems };
}

/**
 * The delivery notes a deferred invoice is made from, as the FatturaPA names them (`DatiGenerali.DatiDDT`, in the legacy shape the `XML` block of the document keeps): one entry for each note, in the order of the request, with the number as it is printed (the sectional
 * before or after it as the company chose, **not cut**: a number of more than twenty characters is reported by the check of the electronic invoice, never written wrong), its day in the time zone of the point of sale of the invoice, and the numbers of the lines of the invoice
 * that come from it. The lines of the invoice are the records of the notes in order, and the ones whose quantity is not positive are left out of the file, so the numbering counts only the others, as the mapper of the electronic invoice does.
 *
 * @param documents The delivery notes, in the order of the request.
 * @param timeZone The time zone of the point of sale of the invoice.
 * @returns The entries; a datum a note does not have (number, date, lines) is left out, so the check of the electronic invoice reports it.
 */
export function deliveryNotesOf(documents: readonly Document[], timeZone: string): Document[] {
  let line = 0;
  return documents.map((document) => {
    const printed = displayNumber(document['number'], document['prefixSuffix'], recordOf(document['company'])['invoicesPS']);
    const date = document['date'];
    const lines = listOf(document['records']).flatMap((record) => {
      const quantity = record['qt'];
      return isNumber(quantity) && compare(round(dec(quantity), AMOUNT8_SCALE), ZERO) > 0 ? [(line += 1)] : [];
    });
    return {
      ...(printed === null ? {} : { NumeroDDT: printed }),
      ...(date instanceof Date && !Number.isNaN(date.getTime()) ? { DataDDT: localDay(date, timeZone) } : {}),
      ...(lines.length === 0 ? {} : { RiferimentoNumeroLinea: lines }),
    };
  });
}

/** The language the name of a line is written in when the sale kept it as a plain text (the lines of a sale this backend made are texts by language). */
const KEPT_LANGUAGE = 'it';

/**
 * The lines of an invoice as it keeps them (step DOC4c): the lines of its sale, with the price, the discount, the tax rate and the other management data they were saved with, and the discount on the whole sale. It is how a deferred or summary invoice is changed without
 * touching its lines: they are calculated again from what they are, so the totals do not move.
 *
 * @param sale The sale of the invoice.
 * @returns The lines, the adjustment and what could not be read (`records`, `adjustment`).
 */
export function keptLinesOf(sale: Document): CopiedLines {
  const records = listOf(sale['products']);
  const kept = copiedLinesOfDeliveries([{ records, adjustmentType: sale['adjustmentType'], discountPercentage: sale['discountPercentage'], discountValue: sale['discountValue'] }], KEPT_LANGUAGE);
  return { ...kept, lines: kept.lines.map((line, index) => ({ ...line, xml: Object.keys(recordOf(records[index]?.['XML'])).length === 0 ? null : recordOf(records[index]?.['XML']) })) };
}

/** A number the fiscal receipt is printed with: at least four digits, `''` when it has none. */
function receiptPart(raw: unknown): string {
  return (typeof raw === 'number' && Number.isFinite(raw)) || (typeof raw === 'string' && raw !== '') ? String(raw).padStart(4, '0') : '';
}

/** The day `DD/MM/YYYY` of an `YYYY-MM-DD`. */
const italianDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** The date of a sale as it is printed: the one of its fiscal receipt, else its own. */
function saleInstant(sale: Document): Date | null {
  const fiscal = recordOf(sale['fiscalReceiptInfo'])['date'];
  const own = sale['date'];
  const picked = fiscal instanceof Date && !Number.isNaN(fiscal.getTime()) ? fiscal : own;
  return picked instanceof Date && !Number.isNaN(picked.getTime()) ? picked : null;
}

/** The lines of one sale: its tax rates, each with what the sale sold at that rate. */
interface RateTotal {
  readonly rate: number;
  readonly natura: string | null;
  readonly data: CalcPrice['taxData'];
  readonly listId: string | null;
  readonly currency: string | null;
  amount: Decimal;
}

/**
 * The lines a summary invoice writes for the sales (receipts and charges) it gathers, as the legacy did: **one free line for each sale and tax rate**, with the amount the sale sold at that rate (without tax, the discount of the lines and the one on the whole sale taken
 * off), a quantity of one, a description that names the receipt and its date (`Riferimento scontrino 0001/0023 del 05/06/2026`, `Riferimento addebito del 05/06/2026` for a charge) and the reference to the receipt in the other management data of the line (`SCONTRINO`, the
 * number and the date). The amounts are scaled so that the lines of a sale add up to the taxable amount the sale saved (`finalTotalTaxable`), whatever discounts it had. A sale with no line that sells something is a problem (`records`).
 *
 * @param sales The sales, in the order of the request.
 * @param timeZone The time zone of the point of sale of the invoice: the day of a receipt is the one it has there.
 * @param language The language the descriptions are written in.
 */
export function copiedLinesOfSales(sales: readonly Document[], timeZone: string, language: string): CopiedLines {
  const lines: CopiedLine[] = [];
  const problems: SourceProblem[] = [];
  sales.forEach((sale, index) => {
    const rates = new Map<string, RateTotal>();
    let sold = ZERO;
    let readable = true;
    for (const product of listOf(sale['products'])) {
      const price = recordOf(product['price']);
      const data = taxDataOf(price);
      const quantity = product['qt'];
      if (data === null || !isNumber(quantity) || !isNumber(price['price'])) {
        // A line the invoice cannot carry would make it bill less than the sale: the sale is refused, never copied in part.
        readable = false;
        continue;
      }
      const discount = isNumber(price['discount']) && price['discount'] >= 0 && price['discount'] <= 100 ? price['discount'] : 0;
      const amount = mul(priceAfterPercent(dec(price['price']), dec(discount)), dec(quantity));
      const natura = data.value === 0 ? data.natura : null;
      const key = `${String(data.value)}|${natura ?? ''}`;
      const found = rates.get(key);
      if (found === undefined) {
        rates.set(key, { rate: data.value, natura, data: { ...data, natura }, listId: textOrNull(price['listId']), currency: textOrNull(price['currency']), amount });
      } else {
        found.amount = add(found.amount, amount);
      }
      sold = add(sold, amount);
    }
    const instant = saleInstant(sale);
    if (!readable || rates.size === 0 || compare(sold, ZERO) <= 0 || instant === null) {
      problems.push({ index, issue: 'records' });
      return;
    }
    // What the sale sold at each rate, scaled to the taxable amount it saved: its discounts (of the lines and on the whole) are in it.
    const saved = sale['finalTotalTaxable'];
    const day = localDay(instant, timeZone);
    const info = recordOf(sale['fiscalReceiptInfo']);
    const printed = [receiptPart(info['reportNumber']), receiptPart(info['number'])];
    const hasNumber = printed[0] !== '' && printed[1] !== '';
    const reference = hasNumber ? `${printed[0]!}-${printed[1]!}` : '';
    const text = sale['receiptType'] === 'charge' ? `Riferimento addebito del ${italianDay(day)}` : `Riferimento scontrino ${hasNumber ? `${printed[0]!}/${printed[1]!} ` : ''}del ${italianDay(day)}`;
    for (const entry of rates.values()) {
      const scaled = isNumber(saved) && saved >= 0 ? divide(mul(entry.amount, dec(saved)), sold, AMOUNT8_SCALE) : entry.amount;
      if (isZero(scaled)) {
        continue;
      }
      lines.push({
        copied: true,
        productId: null,
        timestampId: null,
        name: { [language]: text },
        quantity: 1,
        net: num8(scaled),
        discount: 0,
        listId: entry.listId,
        currency: entry.currency,
        taxData: entry.data,
        xml: { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', ...(reference === '' ? {} : { RiferimentoTesto: reference }), RiferimentoData: day }] },
      });
    }
  });
  return { lines, adjustment: null, problems };
}
