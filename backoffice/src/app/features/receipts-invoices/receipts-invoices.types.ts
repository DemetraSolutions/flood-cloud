/** The columns of the invoices: the electronic types, the two kinds of `TD24`, and every other type. */
export const INVOICE_KEYS = ['TD01', 'TD02', 'TD03', 'TD06', 'TD25', 'TD26', 'TD24-ddt', 'TD24-receipts', 'other'] as const;

/** A column of the invoices. */
export type InvoiceKey = (typeof INVOICE_KEYS)[number];

/** What a column of the invoices adds up: the documents and their amounts, in cents. */
export interface InvoiceBucket {
  readonly count: number;
  readonly taxableCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

/** A line of VAT: the rate (`null` when unknown), the nature of an exempt operation (`N6`, `N7`…) and the amounts, in cents. */
export interface VatLine {
  readonly rate: number | null;
  readonly nature: string | null;
  readonly taxableCents: number;
  readonly taxCents: number;
}

/** What the closures of the printers of a day add up to (all in cents). */
export interface RtFigures {
  readonly grossCents: number;
  readonly canceledCents: number;
  readonly refundedCents: number;
  readonly netCents: number;
  readonly receipts: number;
  readonly canceledReceipts: number;
  readonly vat: readonly VatLine[];
  readonly unallocatedCents: number;
  readonly invoicedReceiptsCents: number;
  readonly rebuilt: boolean;
  readonly closures: number;
}

/** What the invoices and the credit notes add up to. */
export interface InvoiceFigures {
  readonly byType: Readonly<Record<InvoiceKey, InvoiceBucket>>;
  readonly totalCents: number;
  readonly creditNotes: InvoiceBucket;
}

/** The two blocks and the combined total of a day, a place or the whole report. */
export interface Block {
  readonly rt: RtFigures;
  readonly invoices: InvoiceFigures;
  readonly combinedCents: number;
}

/** A day of a place. */
export interface DayRow extends Block {
  /** `YYYY-MM-DD`. */
  readonly date: string;
}

/** The first and the last number a sectional used, and how many documents. */
export interface NumberRange {
  readonly sectional: string | null;
  readonly credit: boolean;
  readonly first: number;
  readonly last: number;
  readonly count: number;
}

/** A place of the report; `placeId` is `null` for the invoices that have no place. */
export interface PlaceReport {
  readonly placeId: string | null;
  readonly name: string | null;
  readonly timeZone: string;
  readonly days: readonly DayRow[];
  readonly totals: Block;
  readonly numbering: readonly NumberRange[];
}

/** Why a closure is listed in the anomalies. */
export const ANOMALY_KINDS = ['duplicate', 'unreliable', 'amountFromDetails', 'totalsFromDetails', 'noReceipts'] as const;

/** The kind of an anomaly. */
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

/** A closure the page warns about. */
export interface Anomaly {
  readonly kind: AnomalyKind;
  readonly closureId: string;
  readonly placeId: string;
  /** `YYYY-MM-DD`. */
  readonly day: string;
  readonly date: string;
  readonly storedAmountCents: number | null;
  readonly countedCents: number;
  readonly excluded: boolean;
  readonly duplicateOf: string | null;
}

/** The report of a month (`GET /v1/groups/{groupId}/receipts-invoices`). */
export interface ReceiptsInvoicesReport {
  readonly month: string;
  readonly places: readonly PlaceReport[];
  readonly totals: Block;
  readonly anomalies: readonly Anomaly[];
  readonly anomalyCount: number;
}
