import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { canonicalJson } from '../../shared/http/etag.ts';
import { localDay } from '../document-numbering/numbering.resolve.ts';
import { dateOf } from '../groups/catalogs/kit.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { amountOf, listOf, numberOrNull, recordOf } from '../sales/sales.document.ts';
import type { CalcProblem, CalcTotals, CopiedLine, DocumentAdjustment } from './documents.calc.ts';
import { copiedLinesOfDeliveries } from './documents.sources.ts';
import type { CreditLine } from './documents.write.schemas.ts';

/**
 * What a credit note is made of (`doc/Tasks.md` step DOC5): the lines of the invoice it takes back (in whole or in part), what the invoice already has credited, the document as it is stored and the record the send queue gets. Pure functions over documents the caller
 * already read inside its perimeter: nothing here reads a database or the clock.
 *
 * @module
 */

/** The electronic document type of a credit note (`TipoDocumento`). */
export const CREDIT_NOTE_TYPE = 'TD04';

/** One line of an invoice a credit note takes back: its position in the invoice and the quantity. */
export interface CreditChoice {
  readonly index: number;
  readonly quantity: number;
  /** The serial numbers of the line that come back with this credit note (step LT3); absent for a line that has none. */
  readonly serials?: readonly string[];
}

/** What a total credit note copies of its invoice as it was stored, so that it equals the invoice to the cent whatever the rounding of the engine: the records and the totals (with the discount or surcharge on the whole document, a percentage or an amount). */
export interface CreditMirror {
  readonly records: readonly Document[];
  readonly totals: CalcTotals;
}

/** The lines a credit note of an invoice has, the discount on the whole document it keeps and what could not be done. */
export interface CreditLines {
  /** The lines the server copies from the invoice, with the quantity credited, in the order of the selection (of the invoice for a total credit note). */
  readonly lines: readonly CopiedLine[];
  /** The discount or surcharge of the invoice on the whole document: the credit note keeps the same percentage, so a part of the invoice gets the same part of the discount. */
  readonly adjustment: DocumentAdjustment | null;
  /** What a total credit note copies verbatim from the invoice (its records and its totals); `null` for a partial one, which keeps the amounts of the engine. */
  readonly mirror: CreditMirror | null;
  /** The position and the quantity of each line, as `floodCloud.credit.lines` keeps them. */
  readonly chosen: readonly CreditChoice[];
  readonly problems: readonly CalcProblem[];
}

/** What of an invoice has been credited already. */
export interface CreditedLine {
  readonly index: number;
  readonly invoiced: number;
  readonly credited: number;
  readonly remaining: number;
}

/** A credit note of an invoice, as the preview and the store show it. */
export interface CreditNoteSummary {
  readonly id: string;
  /** The number as printed (with the sectional where the company puts it); `null` when the document has none. */
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly total: number;
}

/** A credit note just made (or found again by a repeated request): its summary and where it is in the sending. */
export interface CreatedCreditNote extends CreditNoteSummary {
  /** `null` when the company has no hub (the file is made by the backoffice), `notQueued`, `queued` or what the worker reported. */
  readonly sendStatus: string | null;
}

/** What the invoice has credited so far: its credit notes and, for each line, the quantity credited. */
export interface CreditOverview {
  readonly creditNotes: readonly CreditNoteSummary[];
  readonly lines: readonly CreditedLine[];
}

/** A line of an invoice as the server of a point of sale sees it, to choose what to take back. */
export interface CreditInvoiceLine extends CreditedLine {
  /** The name as the invoice saved it, a text by language. */
  readonly name: Readonly<Record<string, string>>;
  /** The unit price without tax and the discount of the line in percent, as saved. */
  readonly net: number;
  readonly discount: number;
  /** The tax rate in percent. */
  readonly taxRate: number;
}

/** An invoice and what its credit notes took back, as the server of a point of sale reads it before it makes one. */
export interface CreditInvoiceView {
  readonly id: string;
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly total: number;
  /** The lines the invoice sold, with the quantity credited already and the quantity still to credit. */
  readonly lines: readonly CreditInvoiceLine[];
  readonly creditNotes: readonly CreditNoteSummary[];
}

/** The fields of a credit note the overview reads (`doc/Data-Model.md`: `floodCloud.credit` is ours, the rest is the legacy's). */
export const CREDIT_NOTE_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ number: 1, prefixSuffix: 1, date: 1, total: 1, 'company.invoicesPS': 1, 'floodCloud.credit': 1 });

/** Most credit notes of an invoice the overview reads (the ones past it are not counted: the warning says the invoice has more). */
export const CREDIT_OVERVIEW_LIMIT = 100;

/** The quantity of a record of the invoice, `0` when it has none. */
const quantityOf = (record: Document): number => numberOrNull(record['qt']) ?? 0;

/** The totals of an invoice as stored (what a total credit note copies), `null` when it lacks one of the five amounts. */
function totalsOf(invoice: Document): CalcTotals | null {
  const withoutDiscount = numberOrNull(invoice['totalTaxableWithoutDiscount']);
  const taxable = numberOrNull(invoice['totalTaxable']);
  const tax = numberOrNull(invoice['totalTax']);
  const grossWithoutDiscount = numberOrNull(invoice['totalWithoutDiscount']);
  const total = numberOrNull(invoice['total']);
  if (withoutDiscount === null || taxable === null || tax === null || grossWithoutDiscount === null || total === null) {
    return null;
  }
  const type = invoice['adjustmentType'];
  return {
    totalTaxableWithoutDiscount: withoutDiscount,
    totalTaxable: taxable,
    totalTax: tax,
    totalWithoutDiscount: grossWithoutDiscount,
    total,
    adjustmentType: type === 'discount' || type === 'surcharge' ? type : null,
    discountPercentage: amountOf(invoice['discountPercentage']),
    discountValue: amountOf(invoice['discountValue']),
  };
}

/** The discount or surcharge of an invoice saved as an amount only (no percentage), as the engine takes it; `null` when the invoice has none of that kind or cannot say which (no type) or on what taxable amount. */
function amountAdjustmentOf(invoice: Document): DocumentAdjustment | null {
  const type = invoice['adjustmentType'];
  const value = amountOf(invoice['discountValue']);
  const base = numberOrNull(invoice['totalTaxableWithoutDiscount']);
  return (type === 'discount' || type === 'surcharge') && amountOf(invoice['discountPercentage']) === 0 && value > 0 && base !== null && base > 0 ? { type, percentage: 0, amount: { value, of: base } } : null;
}

/**
 * The lines a credit note of an invoice has. A total credit note (no selection) takes back every line the invoice sold (any quantity but zero, a negative one included), in full, and copies the records and the totals of the invoice verbatim (`mirror`), so it equals the invoice to the
 * cent; a partial one takes the lines of the selection with the quantity asked (the sign of the quantity invoiced and at most as much, in absolute value) and its amounts are the ones of the engine from the saved prices. The price, the discount and the tax rate of a line are the ones
 * the invoice saved (never read again from the price list). The discount on the whole document is the invoice's percentage; one saved as an amount only goes to a partial credit note in proportion to what it takes back.
 *
 * @param invoice The invoice as stored.
 * @param selection The lines to take back (`undefined`: all of them).
 * @param language The language the names of the lines are written in when the invoice kept them as a plain text.
 * @returns The lines, or the problems of the request: `fromDocumentId` `records` (the invoice has a line that cannot be copied, or none that sold something) or `adjustment` (its discount on the whole cannot be reproduced: no type, or no total to copy); `creditLines.N.index` `incorrect`
 * (not a line the invoice sold) and `creditLines.N.qt` `exceedsInvoiced` (of the other sign, or more than the invoice sold).
 */
export function creditLinesOf(invoice: Document, selection: readonly CreditLine[] | undefined, language: string, previous: readonly Document[] = []): CreditLines {
  const records = listOf(invoice['records']);
  const copied = copiedLinesOfDeliveries([invoice], language);
  // A discount on the whole saved as an amount is not one the deferred invoice can copy, but a credit note can: it is judged below.
  const blocking = copied.problems.filter((problem) => problem.issue !== 'adjustment');
  if (blocking.length > 0) {
    return { lines: [], adjustment: null, mirror: null, chosen: [], problems: blocking.map((problem) => ({ field: 'fromDocumentId', issue: problem.issue })) };
  }
  // What the electronic invoice reads of a line besides its price (a summary invoice cites the receipts in it) goes with the line.
  const sold = copied.lines.map((line, index): CopiedLine => ({ ...line, xml: Object.keys(recordOf(records[index]?.['XML'])).length === 0 ? null : recordOf(records[index]?.['XML']), ...trackedOfRecord(records[index]) }));
  const picks: CreditChoice[] = selection === undefined ? sold.flatMap((line, index) => (line.quantity !== 0 ? [{ index, quantity: line.quantity }] : [])) : selection.map((line) => ({ index: line.index, quantity: line.qt, ...(line.serials === undefined ? {} : { serials: line.serials }) }));
  const credited = creditedSerialsOf(previous);
  const problems: CalcProblem[] = [];
  if (picks.length === 0) {
    problems.push({ field: 'fromDocumentId', issue: 'records' });
  }
  picks.forEach((pick, position) => {
    const line = sold[pick.index];
    if (line === undefined || line.quantity === 0) {
      problems.push({ field: `creditLines.${String(position)}.index`, issue: 'incorrect' });
    } else if (Math.sign(pick.quantity) !== Math.sign(line.quantity) || Math.abs(pick.quantity) > Math.abs(line.quantity)) {
      problems.push({ field: `creditLines.${String(position)}.qt`, issue: 'exceedsInvoiced' });
    } else if (pick.serials !== undefined) {
      const left = new Set((line.serials ?? []).filter((serial) => credited.get(pick.index)?.has(serial) !== true));
      const units = serialUnitsOf(records[pick.index], pick.quantity);
      if (pick.serials.some((serial) => !left.has(serial))) {
        problems.push({ field: `creditLines.${String(position)}.serials`, issue: 'serialsNotInLine' });
      } else if (pick.serials.length !== units) {
        problems.push({ field: `creditLines.${String(position)}.serials`, issue: 'serialQuantity' });
      }
    }
  });
  const mirrored = selection === undefined ? totalsOf(invoice) : null;
  // A discount that cannot be written as a percentage is reproduced as an amount; when it cannot be that either, only a total credit note that copies the totals of the invoice can carry it.
  const adjustment = copied.problems.length === 0 ? copied.adjustment : amountAdjustmentOf(invoice);
  if (copied.problems.length > 0 && adjustment === null && mirrored === null) {
    problems.push({ field: 'fromDocumentId', issue: 'adjustment' });
  }
  if (problems.length > 0) {
    return { lines: [], adjustment: null, mirror: null, chosen: [], problems };
  }
  const result = picks.map((pick) => pickedLine(sold[pick.index]!, pick.quantity, pick.serials, credited.get(pick.index), serialUnitsOf(records[pick.index], pick.quantity)));
  return {
    lines: result,
    adjustment: mirrored === null ? adjustment : null,
    mirror: mirrored === null ? null : { records: picks.map((pick) => records[pick.index]!), totals: mirrored },
    chosen: picks.map((pick, position) => ({ ...pick, ...(result[position]!.serials === undefined ? {} : { serials: result[position]!.serials }) })),
    problems: [],
  };
}

/** The lot and the serial numbers an invoice line kept (step LT3), as a credit note copies them: the lot as it was (an id or a code), the numbers as texts. */
function trackedOfRecord(record: Document | undefined): Pick<CopiedLine, 'lot' | 'serials'> {
  const lot = recordOf(record?.['lot']);
  const id = lot['id'] instanceof ObjectId ? lot['id'] : null;
  const code = typeof lot['code'] === 'string' ? lot['code'] : null;
  const serials = (Array.isArray(record?.['serials']) ? (record['serials'] as unknown[]) : []).filter((serial): serial is string => typeof serial === 'string');
  return { ...(id === null && code === null && lot['resolvedId'] === undefined ? {} : { lot: { id, code, expiry: lot['expiry'] instanceof Date ? lot['expiry'] : null, ...(lot['resolvedId'] instanceof ObjectId ? { resolvedId: lot['resolvedId'] } : lot['resolvedId'] === null ? { resolvedId: null } : {}) } }), ...(serials.length === 0 ? {} : { serials }) };
}

/** The serial numbers the credit notes already made took back, by position of the line of the invoice. */
function creditedSerialsOf(notes: readonly Document[]): Map<number, Set<string>> {
  const taken = new Map<number, Set<string>>();
  for (const note of notes) {
    for (const line of listOf(recordOf(recordOf(note['floodCloud'])['credit'])['lines'])) {
      const index = numberOrNull(line['index']);
      if (index !== null && Array.isArray(line['serials'])) {
        const set = taken.get(index) ?? new Set<string>();
        (line['serials'] as unknown[]).forEach((serial) => typeof serial === 'string' && set.add(serial));
        taken.set(index, set);
      }
    }
  }
  return taken;
}

/** How many serial numbers a quantity of a line stands for: the quantity over the ratio the sale kept for the line (sale units over load units), rounded to six decimals. */
function serialUnitsOf(record: Document | undefined, quantity: number): number {
  const ratio = typeof record?.['serialRatio'] === 'number' && record['serialRatio'] > 0 ? record['serialRatio'] : 1;
  return Math.round((Math.abs(quantity) / ratio) * 1e6) / 1e6;
}

/**
 * The line a credit note takes back for the quantity it credits. Its serial numbers are the ones named (checked by the caller) or else the ones the line still has, that is, those of the invoice that no earlier credit note took back: all of them for the whole line, the first ones (as many as the units credited) for a part.
 */
function pickedLine(line: CopiedLine, quantity: number, named: readonly string[] | undefined, taken: ReadonlySet<string> | undefined, units: number): CopiedLine {
  const { serials, ...rest } = line;
  const left = (serials ?? []).filter((serial) => taken?.has(serial) !== true);
  const chosen = named ?? (Math.abs(quantity) >= Math.abs(line.quantity) ? left : left.slice(0, Math.floor(units)));
  return { ...rest, quantity, ...(chosen.length === 0 ? {} : { serials: chosen }) };
}

/**
 * A credit note as the overview and the store show it (without its state of sending: {@link createdCreditNoteOf} has it).
 *
 * @param note The credit note as stored (or read with {@link CREDIT_NOTE_PROJECTION}).
 */
export function creditNoteSummaryOf(note: Document): CreditNoteSummary {
  return { id: (note['_id'] as ObjectId).toHexString(), displayNumber: displayNumber(note['number'], note['prefixSuffix'], recordOf(note['company'])['invoicesPS']), date: dateOf(note['date']), total: amountOf(note['total']) };
}

/**
 * A credit note just made, as the answer of its creation shows it.
 *
 * @param note The credit note as stored.
 */
export function createdCreditNoteOf(note: Document): CreatedCreditNote {
  return { ...creditNoteSummaryOf(note), sendStatus: typeof note['sendStatus'] === 'string' ? note['sendStatus'] : null };
}

/**
 * What the invoice has credited so far: the credit notes (the newest first as read) and, for each line the invoice sold, the quantity of those that took it back. A credit note made here keeps what it took back (`floodCloud.credit.lines`); one of the legacy has no such record, so it
 * counts as a total one (the legacy and the till copied the whole invoice).
 *
 * @param invoice The invoice as stored.
 * @param creditNotes Its credit notes, with {@link CREDIT_NOTE_PROJECTION}; `skip` leaves one out (the one being changed).
 * @param skip The credit note to leave out.
 */
export function creditOverviewOf(invoice: Document, creditNotes: readonly Document[], skip: ObjectId | null = null): CreditOverview {
  const records = listOf(invoice['records']);
  const credited = new Map<number, number>();
  const kept = creditNotes.filter((note) => skip === null || !skip.equals(note['_id'] as ObjectId));
  for (const note of kept) {
    const lines = recordOf(recordOf(note['floodCloud'])['credit'])['lines'];
    const taken: CreditChoice[] = Array.isArray(lines)
      ? listOf(lines).flatMap((line) => {
          const index = numberOrNull(line['index']);
          const quantity = numberOrNull(line['quantity']);
          return index === null || quantity === null ? [] : [{ index, quantity }];
        })
      : records.flatMap((record, index) => (quantityOf(record) !== 0 ? [{ index, quantity: quantityOf(record) }] : []));
    for (const { index, quantity } of taken) {
      credited.set(index, (credited.get(index) ?? 0) + quantity);
    }
  }
  return {
    creditNotes: kept.map(creditNoteSummaryOf),
    lines: records.flatMap((record, index) => {
      const invoiced = quantityOf(record);
      const done = credited.get(index) ?? 0;
      const left = Math.round((invoiced - done) * 1e8) / 1e8;
      return invoiced !== 0 ? [{ index, invoiced, credited: done, remaining: invoiced > 0 ? Math.max(0, left) : Math.min(0, left) }] : [];
    }),
  };
}

/**
 * An invoice as the server of a point of sale reads it to make a credit note of it: the lines it sold (the position is what a partial credit note names) and what the credit notes it has took back.
 *
 * @param invoice The invoice as stored.
 * @param creditNotes Its credit notes, with {@link CREDIT_NOTE_PROJECTION}.
 * @param language The language the names of the lines are written in when the invoice kept them as a plain text.
 * @returns The view; an invoice whose lines cannot be copied shows none (a credit note of it is refused all the same).
 */
export function creditInvoiceViewOf(invoice: Document, creditNotes: readonly Document[], language: string): CreditInvoiceView {
  const overview = creditOverviewOf(invoice, creditNotes);
  const copied = copiedLinesOfDeliveries([invoice], language);
  return {
    id: (invoice['_id'] as ObjectId).toHexString(),
    displayNumber: displayNumber(invoice['number'], invoice['prefixSuffix'], recordOf(invoice['company'])['invoicesPS']),
    date: dateOf(invoice['date']),
    total: amountOf(invoice['total']),
    lines: copied.problems.length > 0 ? [] : overview.lines.map((line) => ({ ...line, name: copied.lines[line.index]!.name, net: copied.lines[line.index]!.net, discount: copied.lines[line.index]!.discount, taxRate: copied.lines[line.index]!.taxData.value })),
    creditNotes: overview.creditNotes,
  };
}

/**
 * The note a credit note of an invoice gets when the user wrote none, as the till and the backoffice of the legacy wrote it: `Riferimento fattura N del dd-mm-yyyy`.
 *
 * @param invoice The invoice as stored.
 * @param timeZone The time zone of its point of sale: the day of the invoice is the one it has there.
 * @returns The text; the number is left out when the invoice has none.
 */
export function creditNoteOf(invoice: Document, timeZone: string): string {
  const printed = displayNumber(invoice['number'], invoice['prefixSuffix'], recordOf(invoice['company'])['invoicesPS']);
  const date = invoice['date'];
  const day = date instanceof Date && !Number.isNaN(date.getTime()) ? localDay(date, timeZone).split('-').reverse().join('-') : null;
  return `Riferimento fattura${printed === null ? '' : ` ${printed}`}${day === null ? '' : ` del ${day}`}`;
}

/** The `XML` block of a credit note of an invoice: the type of the discount on the whole document (`SC` or `MG`) and the due date of the VAT `S` of the split payment, which the invoice had; nothing else of the invoice is carried (the payments of the credit note stay empty). */
export function creditXmlOf(invoice: Document | null, adjustment: 'discount' | 'surcharge' | null): { readonly xml: Document | null; readonly splitPayment: boolean } {
  const original = recordOf(recordOf(invoice?.['XML'])['FatturaElettronicaBody']);
  const splitPayment = recordOf(recordOf(original['DatiBeniServizi'])['DatiRiepilogo'])['EsigibilitaIVA'] === 'S';
  const adjusted: Document | null = adjustment === null ? null : { FatturaElettronicaBody: { DatiGenerali: { DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: adjustment === 'discount' ? 'SC' : 'MG' } } } } };
  return { xml: splitPayment ? withSplitPayment(adjusted) : adjusted, splitPayment };
}

/** The `XML` block with the due date of the VAT `S` (split payment) added. */
export function withSplitPayment(xml: Document | null): Document {
  const body = recordOf(xml?.['FatturaElettronicaBody']);
  return { ...xml, FatturaElettronicaBody: { ...body, DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } } } };
}

/** The record of the send queue of a credit note: the one of an invoice (`queueRecordOf`) with no sale to read `fullMeal` from (a credit note is never a split table). */
export const creditSaleOf = (document: Document): Document => ({ _id: document['saleId'] ?? null, fullMeal: null });

/**
 * What identifies a request to make a credit note, kept in the document (`floodCloud.idempotencyId`, under a unique index) so a repetition of the request (even after the record of the `Idempotency-Key` has expired, and a till that was offline may repeat it much later) finds the credit note it made
 * and never makes a second one: the insert of the same value is refused by the database, atomically. The `_id` of the credit note is **not** derived from it: the send queue (the legacy cron and the worker) is read in `_id` order, which has to be the order of creation. Two owners never meet on the same key, and
 * neither do two groups.
 *
 * @param groupId The group the credit note is made in.
 * @param owner Who asks: the user, or the point of sale of the store key.
 * @param key The `Idempotency-Key` of the backoffice, or the `timestampId` of the till.
 * @returns The SHA-256 of the three, in hexadecimal.
 */
export function creditIdempotencyIdOf(groupId: ObjectId, owner: string, key: string): string {
  return createHash('sha256').update(`credit-note|${groupId.toHexString()}|${owner}|${key}`).digest('hex');
}

/**
 * The fingerprint of the request to make a credit note: the SHA-256 of its body in canonical form (the order of the keys does not matter). A repetition of the key with another body is not the same request.
 *
 * @param body The validated body (ids and dates are written as their text).
 * @param omit The names of the fields the caller filled in and the client did not send (the day of a till that names none), which a later repetition would fill in differently.
 */
export function creditFingerprintOf(body: object, omit: readonly string[] = []): string {
  const sent = Object.fromEntries(Object.entries(body).filter(([name]) => !omit.includes(name)));
  return createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(sent)))).digest('hex');
}
