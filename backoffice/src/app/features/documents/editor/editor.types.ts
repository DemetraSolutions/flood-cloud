import { DocumentIssue } from '../documents.types';

/** A line of the preview: what the server calculated for a line (`POST …/documents/preview`). */
export interface PreviewLine {
  readonly index: number;
  readonly productId: string | null;
  readonly code: string | null;
  readonly name: string | null;
  readonly quantity: number;
  readonly requestedQuantity: number;
  readonly source: 'list' | 'explicit';
  readonly netPrice: number;
  readonly grossPrice: number;
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly discount: number;
  readonly netTotal: number;
  readonly grossTotal: number;
  readonly free: boolean;
}

/** A row of the VAT summary of the preview (by rate and nature). */
export interface PreviewSummary {
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly taxReference: string | null;
  readonly taxableWithoutDiscount: number;
  readonly taxable: number;
  readonly tax: number;
  readonly total: number;
}

/** The totals of the preview. */
export interface PreviewTotals {
  readonly totalTaxableWithoutDiscount: number;
  readonly totalTaxable: number;
  readonly totalTax: number;
  readonly totalWithoutDiscount: number;
  readonly total: number;
  readonly adjustmentType: 'discount' | 'surcharge' | null;
  readonly discountPercentage: number;
  readonly discountValue: number;
}

/** Something the calculation went around: shown, never a reason to refuse the document. */
export interface PreviewAnomaly {
  readonly code: 'maxQtSell' | 'invalidRatio' | 'natureMissing';
  readonly line: number;
  readonly requested?: number;
  readonly applied?: number;
  readonly max?: number;
}

/** The number the document would get (indicative: not reserved). */
export interface PreviewNumber {
  readonly value: number;
  readonly prefixSuffix: string;
  readonly displayNumber: string;
  readonly year: number;
}

/** A problem of the payments of an invoice (`required`, `amountRequired`, `exceedsTotal`, `underTotal`). */
export interface PreviewWarning {
  readonly field: string;
  readonly issue: string;
  /** How far the amounts are from the amount due (`exceedsTotal` and `underTotal`). */
  readonly amount?: number;
}

/** What the server decided besides the lines of an invoice (or credit note). */
export interface PreviewInvoice {
  readonly documentType: string;
  readonly splitPayment: boolean;
  readonly queued: boolean;
  /** What the customer has to pay: the total, or the total less the tax with split payment. */
  readonly amountDue: number | null;
  readonly warnings: readonly PreviewWarning[];
}

/** A document an invoice is made from. */
export interface PreviewSource {
  readonly id: string;
  readonly type: string | null;
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly total: number;
  readonly invoiced: boolean;
}

/** What an invoice is made from, with what already blocks it. */
export interface PreviewSources {
  readonly field: 'fromDocumentId' | 'deliveryIds' | 'saleIds';
  readonly items: readonly PreviewSource[];
  readonly blocking: readonly { readonly field: string; readonly issue: string }[];
}

/** What a credit note takes back and what the invoice has credited already. */
export interface PreviewCredit {
  readonly fromDocumentId: string;
  readonly note: string;
  readonly lines: readonly { readonly index: number; readonly invoiced: number; readonly credited: number; readonly remaining: number }[];
  readonly existing: readonly { readonly id: string; readonly displayNumber: string | null; readonly date: string | null; readonly total: number }[];
  readonly warnings: readonly string[];
}

/** The anomalies of the electronic invoice, as the saved document will show them. */
export interface PreviewXml {
  readonly buildable: boolean;
  readonly issues: readonly DocumentIssue[];
}

/** The answer of the preview: everything the form shows of the document, calculated by the server. */
export interface DocumentPreview {
  readonly type: string;
  readonly date: string;
  readonly lines: readonly PreviewLine[];
  readonly summary: readonly PreviewSummary[];
  readonly totals: PreviewTotals;
  readonly anomalies: readonly PreviewAnomaly[];
  readonly number: PreviewNumber;
  readonly invoice: PreviewInvoice | null;
  readonly sources: PreviewSources | null;
  readonly credit: PreviewCredit | null;
  readonly xml: PreviewXml | null;
}

/** A product found by the search of the products (`GET …/products?q=`). */
export interface ProductHit {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  readonly type: string | null;
  /** A generic product: the line takes a description written by the user. */
  readonly generic: boolean;
}

/** A tax rate of the group (`GET …/lookup/taxes`). */
export interface GroupTaxRate {
  readonly id: string;
  readonly rate: number;
  readonly vatNature: string | null;
  readonly description: string | null;
}

/** A warehouse rule of the group (`GET …/warehouse-rules`). */
export interface WarehouseRuleRef {
  readonly id: string;
  readonly name: string;
  readonly type: string | null;
}
