import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { round2 } from '../loyalty/loyalty.compute.ts';
import type { CreateSaleBody, LooseObject } from '../sales/sales.write.schemas.ts';
import type { CalcLine, CalcTotals } from './documents.calc.ts';
import type { PreparedDocument, PreparedInvoice } from './documents.prepare.ts';
import type { InvoiceSources } from './documents.sources.service.ts';
import type { DocumentBody, InvoiceDocumentType } from './documents.write.schemas.ts';
import { legacyRecords, legacyTotals } from './documents.legacy.ts';
import { buildInvoice, romeDay } from './documents.xml.ts';
import type { DocumentIssue } from './documents.xml.ts';

/**
 * The invoice made by hand in the backoffice (`doc/Tasks.md` step DOC4a) is both a sale and a document (decision 3 of 9-terdecies.2): the engine of the documents calculates its lines and totals, and from that result this module builds the body of the sale the road of
 * the invoice of a sale already knows (step VS5), so the number, the document `documents`, the send queue and the warehouse are the ones of that road and no rule is written twice. Nothing here reads or writes a database.
 *
 * @module
 */

/** The kinds of payment a sale keeps its amounts by. */
type PaymentKind = 'cash' | 'cheque' | 'electronic';

/** How the legacy kept the amount of a mode of payment of the electronic invoice: `MP01` (cash) and `MP04` (cash at the treasury) are cash, `MP02` and `MP03` are cheques, every other mode is an electronic payment. */
export function paymentKindOf(method: string): PaymentKind {
  return method === 'MP01' || method === 'MP04' ? 'cash' : method === 'MP02' || method === 'MP03' ? 'cheque' : 'electronic';
}

/** What is wrong with the payments of an invoice: the problem, and for an amount that does not match the amount due, how far it is (always positive). */
export interface InvoiceWarning {
  readonly field: 'payments.details';
  /** `required`: no payment detail; `amountRequired`: two details without an amount; `exceedsTotal`: the amounts are above the amount due; `underTotal`: they are below it. */
  readonly issue: 'required' | 'amountRequired' | 'exceedsTotal' | 'underTotal';
  /** For `exceedsTotal` and `underTotal`: the difference between the amounts and the amount due. */
  readonly amount?: number;
}

/** The payments of the sale of an invoice, or what is wrong with the payments of the body. */
export type InvoicePayments =
  | {
      readonly ok: true;
      readonly payments: { readonly cash: number; readonly electronic: number; readonly cheque: number; readonly unpaid: 0 };
      /** The amount of each detail as the electronic invoice writes it. */
      readonly amounts: readonly number[];
    }
  | { readonly ok: false; readonly problems: readonly InvoiceWarning[] };

/**
 * The amounts of the sale by kind of payment, from the payment details of the body: each detail with an amount counts for its mode (see {@link paymentKindOf}); the one detail without an amount takes what the others leave of the amount due.
 * As in the legacy, an invoice needs at least one detail and the amounts must add up **exactly** to the amount due: the total, or with split payment the total less the tax (the customer pays the taxable amount only, the tax goes to the tax authority, and the
 * sale keeps it out of its payments, never as unpaid). No detail is `required`, two details without an amount are `amountRequired`, amounts above the amount due are `exceedsTotal` and below it `underTotal` (both with the difference).
 *
 * @param details The payment details of the body.
 * @param total The total of the invoice, with tax.
 * @param tax The tax of the invoice when it is paid with split payment, `0` otherwise.
 */
export function invoicePaymentsOf(details: readonly { readonly method: string; readonly amount?: number | undefined }[], total: number, tax = 0): InvoicePayments {
  const due = round2(total - tax);
  if (details.length === 0) {
    return { ok: false, problems: [{ field: 'payments.details', issue: 'required' }] };
  }
  if (details.filter((detail) => detail.amount === undefined).length > 1) {
    return { ok: false, problems: [{ field: 'payments.details', issue: 'amountRequired' }] };
  }
  const sums: Record<PaymentKind, number> = { cash: 0, cheque: 0, electronic: 0 };
  for (const detail of details) {
    if (detail.amount !== undefined) {
      sums[paymentKindOf(detail.method)] += detail.amount;
    }
  }
  const remainder = round2(due - round2(sums.cash + sums.cheque + sums.electronic));
  const firstWithout = details.findIndex((detail) => detail.amount === undefined);
  if (remainder < 0) {
    return { ok: false, problems: [{ field: 'payments.details', issue: 'exceedsTotal', amount: round2(-remainder) }] };
  }
  if (remainder > 0 && firstWithout === -1) {
    return { ok: false, problems: [{ field: 'payments.details', issue: 'underTotal', amount: remainder }] };
  }
  if (firstWithout !== -1) {
    sums[paymentKindOf((details[firstWithout] as { readonly method: string }).method)] += remainder;
  }
  const amounts = details.map((detail, index) => round2((detail.amount ?? 0) + (index === firstWithout ? remainder : 0)));
  return { ok: true, payments: { cash: round2(sums.cash), electronic: round2(sums.electronic), cheque: round2(sums.cheque), unpaid: 0 }, amounts };
}

/** The text of a field of a line the sale keeps, or nothing when the engine has none (a `null` is never sent: the sale takes only what it can use). */
const present = (entries: Readonly<Record<string, unknown>>): LooseObject => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null));

/** A line the engine calculated as the product object of a line of the sale: the identity and the price of the engine, never the ones of the client (the sale reads the identity of a product from the catalog). The only exception is the description a user gave to a generic product, which the sale keeps for generic products only (as the documents of step DOC3b do). */
export function saleLineOf(line: CalcLine): LooseObject {
  const { price, product } = line;
  return present({
    ...(product === null ? { freeProduct: true, name: line.name } : { _id: product.id.toHexString(), freeProduct: false, ...(product.generic ? { generic: true } : {}), ...(product.generic && line.name !== product.name ? { name: line.name } : {}) }),
    timestampId: line.timestampId,
    ...(line.xml === undefined ? {} : { XML: line.xml }),
    ...(line.lot === undefined ? {} : { lot: present({ id: line.lot.id?.toHexString() ?? null, code: line.lot.code, expiry: line.lot.expiry?.toISOString().slice(0, 10) ?? null }) }),
    ...(line.serials === undefined ? {} : { serials: [...line.serials] }),
    qt: line.quantity,
    price: present({
      price: price.price,
      taxed: price.taxed,
      discount: price.discount,
      tax: price.tax,
      listId: price.listId,
      currency: price.currency,
      taxData: present({ id: price.taxData.id, value: price.taxData.value, natura: price.taxData.natura, description: price.taxData.description, department: price.taxData.department }),
    }),
  });
}

/** The totals of the sale from the totals of the engine: `discount.value` is the amount taken off (or added to) the taxable amount, the one the electronic invoice writes (the check of the sale knows it, `totalsBy: 'server'`). */
export function saleTotalsOf(totals: CalcTotals): CreateSaleBody['totals'] {
  return {
    taxable: totals.totalTaxable,
    tax: totals.totalTax,
    total: totals.total,
    taxableBeforeDiscount: totals.totalTaxableWithoutDiscount,
    totalBeforeDiscount: totals.totalWithoutDiscount,
    ...(totals.adjustmentType === null ? {} : { discount: { adjustment: totals.adjustmentType, kind: null, percentage: totals.discountPercentage, value: totals.discountValue } }),
  };
}

/**
 * The `timestampId` of the sale of an invoice, made from the `Idempotency-Key` of the request and the user, so a retry (even after the key of the idempotency record has expired) finds the sale it made and never makes a second invoice, and two users never meet on the
 * same key.
 *
 * @param userId The authenticated user.
 * @param key The `Idempotency-Key`.
 * @returns `doc-` and the 43 characters of a SHA-256 in base64url.
 */
export function timestampIdOf(userId: ObjectId, key: string): string {
  return `doc-${createHash('sha256').update(`${userId.toHexString()}|${key}`).digest('base64url')}`;
}

/**
 * The body of the sale of an invoice made by hand: the lines and the totals of the engine, the payments by kind, the customer, the note and the options of the invoice (the type of document and the partial `XML` with the payments, the transport, the purchase order and
 * the split payment).
 *
 * @param body The validated body (an invoice).
 * @param prepared What was prepared for it (its `invoice` is not `null`, and it has its payments).
 * @param timestampId The key of the sale.
 * @param sources What the invoice is made from (step DOC4b): the sales a summary invoice gathers go in `unpaidSaleIds`, which the road of the sale gathers atomically; set here by the server, never taken from a request (the schema of the till refuses it for any receipt that is not an invoice, and the one of the documents has no such field).
 */
export function saleBodyOf(body: DocumentBody, prepared: PreparedDocument & { readonly invoice: PreparedInvoice & { readonly payments: NonNullable<PreparedInvoice['payments']> } }, timestampId: string, sources: InvoiceSources | null = null): CreateSaleBody {
  return {
    timestampId,
    date: body.date,
    receiptType: 'invoice',
    customer: { contactId: body.contactId as ObjectId },
    products: prepared.calculated.lines.map(saleLineOf),
    totals: saleTotalsOf(prepared.calculated.totals),
    payments: prepared.invoice.payments,
    ...(body.notes === undefined ? {} : { note: body.notes }),
    invoice: { type: prepared.invoice.documentType as InvoiceDocumentType, xml: prepared.xml },
    ...(sources?.kind === 'sales' ? { unpaidSaleIds: sources.documents.map((sale) => sale['_id'] as ObjectId) } : {}),
  };
}

/**
 * The document of an invoice as it would be saved now, for the preview of its electronic invoice: the shape of the legacy with the lines and the totals of the engine, the number the numbering would give (indicative) and the partial `XML` the sale keeps. The one saved by the
 * road of the sale has the same fields, with the lines reduced by the sale.
 *
 * @param body The validated body (an invoice).
 * @param prepared What was prepared for it.
 * @param number The number and the sectional of the preview of the numbering.
 */
export function draftInvoiceOf(body: DocumentBody, prepared: PreparedDocument, number: { readonly value: number; readonly prefixSuffix: string }): Document {
  const invoice = prepared.invoice as PreparedInvoice;
  return {
    _id: new ObjectId('000000000000000000000000'),
    userId: null,
    date: body.date,
    number: number.value,
    prefixSuffix: number.prefixSuffix,
    type: body.type === 'credit-note' ? 'credit-note' : 'invoice',
    ...(body.fromDocumentId === undefined || body.type !== 'credit-note' ? {} : { fromDocumentId: body.fromDocumentId }),
    companyId: body.companyId,
    placeId: body.placeId,
    company: prepared.company,
    counterpart: prepared.counterpart,
    customerType: prepared.customerType === 'company' ? 2 : 1,
    note: body.notes ?? null,
    ...legacyTotals(prepared.calculated.totals),
    records: prepared.mirror === undefined ? legacyRecords(prepared.calculated.lines) : [...prepared.mirror],
    XML: prepared.xml,
    fattura_elettronica: { tipo: invoice.documentType, progressivo_invio: invoice.queued ? 1 : null },
  };
}

/** What the preview says of the electronic invoice of an invoice: whether it can be built and its anomalies, errors first. */
export interface InvoiceXmlPreview {
  /** `false` when a datum the file cannot be built without is missing (the anomalies say which). */
  readonly buildable: boolean;
  readonly issues: readonly DocumentIssue[];
}

/**
 * Validates the electronic invoice of an invoice that has not been saved, with the shared FatturaPA package: the same anomalies the detail of the document shows once it is saved.
 *
 * @param draft The document as {@link draftInvoiceOf} gives it.
 * @param now Clock in epoch milliseconds.
 * @param original The invoice a credit note corrects, which its electronic invoice cites.
 */
export function previewXmlOf(draft: Document, now: () => number, original: Document | null = null): InvoiceXmlPreview {
  const built = buildInvoice(draft, original, romeDay(now()), { provisionalProgressive: true });
  return { buildable: built.ok, issues: built.issues };
}

/** What the sale says wrong of an invoice, in the names of the body of the invoice. */
const DETAIL_FIELDS: Readonly<Record<string, string>> = Object.freeze({ customer: 'contactId', 'invoice.type': 'documentType' });

/** The problems of the road of the sale in the names of the body of the invoice (the other fields have the same name in both). */
export function problemsOf(details: readonly ErrorDetail[]): ErrorDetail[] {
  return details.map((detail) => ({ field: DETAIL_FIELDS[detail.field] ?? detail.field.replace(/^invoice\.xml\./, 'xml.').replace(/^unpaidSaleIds/, 'saleIds'), issue: detail.issue }));
}

/**
 * The check of the document of an invoice before it is saved (decisions 2 and 13 of 9-terdecies.2): the electronic invoice is built from the document as it will be stored, with the shared FatturaPA package, and validated. An invoice that goes to the send queue and has
 * errors is refused (`422`, one detail for each anomaly: the path of the element and the code of the rule), and nothing is made; without a hub, or with warnings only, the invoice is issued and its anomalies stay visible in its detail.
 *
 * @param now Clock in epoch milliseconds.
 * @returns The function the road of the sale calls with the document and whether it goes to the queue; a credit note (step DOC5) also gives the invoice it corrects, which its electronic invoice cites.
 */
export function invoiceChecker(now: () => number): (document: Document, queued: boolean, original?: Document | null) => void {
  return (document, queued, original = null) => {
    if (!queued) {
      return;
    }
    const built = buildInvoice(document, original, romeDay(now()));
    const errors = built.issues.filter((issue) => issue.severity === 'error');
    if (errors.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: errors.map((issue) => ({ field: issue.field, issue: issue.code })) });
    }
  };
}
