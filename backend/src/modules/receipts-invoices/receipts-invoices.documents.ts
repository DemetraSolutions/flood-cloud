import type { Document } from 'mongodb';
import { idOf, integerOf, numberOf, textOf } from '../sales/sales.mapper.ts';

/**
 * The invoices and credit notes of the report "receipts and invoices" (step DOC11a): every electronic type has its own column, the `TD24` deferred invoices are split in the ones that gather delivery notes and the ones that gather receipts (they carry the receipt references of the
 * sale in their lines), and the credit notes (`TD04`) are kept apart.
 *
 * @module
 */

/** The columns of the invoices: the types of electronic invoice of the report, the two kinds of `TD24`, and every other type. */
export const INVOICE_KEYS = ['TD01', 'TD02', 'TD03', 'TD06', 'TD25', 'TD26', 'TD24-ddt', 'TD24-receipts', 'other'] as const;

/** A column of the invoices. */
export type InvoiceKey = (typeof INVOICE_KEYS)[number];

/** What a column adds up: the documents and their amounts in cents. */
export interface InvoiceBucket {
  count: number;
  taxableCents: number;
  taxCents: number;
  totalCents: number;
}

/** An invoice or a credit note, read. */
export interface ParsedDocument {
  readonly id: string;
  readonly placeId: string | null;
  readonly date: Date;
  /** A credit note (`type` `credit-note`, or the electronic type `TD04`). */
  readonly credit: boolean;
  readonly key: InvoiceKey;
  /** The sectional of the numbering, `null` when none. */
  readonly sectional: string | null;
  readonly number: number | null;
  readonly taxableCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

/** The fields of the stored documents the report reads (as the aggregation projects them). */
export interface LeanDocument {
  readonly _id?: unknown;
  readonly type?: unknown;
  readonly tipo?: unknown;
  readonly number?: unknown;
  readonly ps?: unknown;
  readonly date?: unknown;
  readonly placeId?: unknown;
  readonly total?: unknown;
  readonly taxable?: unknown;
  readonly tax?: unknown;
  /** Whether a line of the document refers to a receipt (`AltriDatiGestionali` of type `SCONTRINO`). */
  readonly receipts?: unknown;
}

const cents = (raw: unknown): number => Math.round((numberOf(raw) ?? 0) * 100);

/**
 * Reads a stored invoice or credit note; one with no date is not read (`null`).
 *
 * @param document The document, as the aggregation of the repository projects it.
 */
export function parseDocument(document: Document): ParsedDocument | null {
  const lean = document as LeanDocument;
  const id = idOf(lean._id);
  if (!(lean.date instanceof Date) || Number.isNaN(lean.date.getTime()) || id === null) {
    return null;
  }
  const tipo = textOf(lean.tipo, 8);
  const credit = lean.type === 'credit-note' || tipo === 'TD04';
  let key: InvoiceKey = 'other';
  if (tipo === 'TD24') {
    key = lean.receipts === true ? 'TD24-receipts' : 'TD24-ddt';
  } else if ((INVOICE_KEYS as readonly (string | null)[]).includes(tipo)) {
    key = tipo as InvoiceKey;
  }
  return {
    id,
    placeId: idOf(lean.placeId),
    date: lean.date,
    credit,
    key,
    sectional: textOf(lean.ps, 50),
    number: integerOf(lean.number),
    taxableCents: cents(lean.taxable),
    taxCents: cents(lean.tax),
    totalCents: cents(lean.total),
  };
}

/** An empty column. */
export const emptyBucket = (): InvoiceBucket => ({ count: 0, taxableCents: 0, taxCents: 0, totalCents: 0 });

/**
 * Adds a document to a column.
 *
 * @param bucket The column to change.
 * @param document The document.
 */
export function addToBucket(bucket: InvoiceBucket, document: Pick<ParsedDocument, 'taxableCents' | 'taxCents' | 'totalCents'>): void {
  bucket.count += 1;
  bucket.taxableCents += document.taxableCents;
  bucket.taxCents += document.taxCents;
  bucket.totalCents += document.totalCents;
}

/** The numbers a sectional used in the month. */
export interface NumberRange {
  /** The sectional, `null` when the documents have none. */
  readonly sectional: string | null;
  readonly credit: boolean;
  /** The lowest and the highest number. */
  readonly first: number;
  readonly last: number;
  /** How many documents (more than `last - first + 1` means a number was used twice; fewer, a gap). */
  readonly count: number;
}

/**
 * The ranges of numbers of the invoices and of the credit notes of a place, one per sectional, sorted by sectional (none first) and then invoices before credit notes. Documents with no number are not in a range.
 *
 * @param documents The documents of a place.
 */
export function numberRanges(documents: readonly ParsedDocument[]): NumberRange[] {
  const ranges = new Map<string, { sectional: string | null; credit: boolean; first: number; last: number; count: number }>();
  for (const document of documents) {
    if (document.number === null) {
      continue;
    }
    const key = `${document.credit ? 1 : 0}|${document.sectional ?? ''}`;
    const known = ranges.get(key);
    if (known === undefined) {
      ranges.set(key, { sectional: document.sectional, credit: document.credit, first: document.number, last: document.number, count: 1 });
    } else {
      known.first = Math.min(known.first, document.number);
      known.last = Math.max(known.last, document.number);
      known.count += 1;
    }
  }
  return [...ranges.values()].sort((a, b) => (a.sectional ?? '').localeCompare(b.sectional ?? '') || Number(a.credit) - Number(b.credit));
}

/** A receipt that an invoice gathers, as its line says: the place of the invoice, the day of the receipt and what the line is worth, in cents. */
export interface ReceiptReference {
  /** The place of the invoice, `null` when it has none. */
  readonly placeId: string | null;
  /** The day of the receipt, `YYYY-MM-DD`: the `RiferimentoData` of the reference. */
  readonly day: string;
  readonly cents: number;
}

/** The lines of an invoice as the aggregation of the references projects them. */
export interface LeanReferences {
  readonly placeId?: unknown;
  readonly lines?: unknown;
}

/** Most lines of an invoice that are read for references. */
const MAX_REFERENCE_LINES = 5000;

/**
 * The receipts a stored invoice gathers: every line that refers to a receipt of a printer (`AltriDatiGestionali` of type `SCONTRINO` with a valid day) is one receipt, worth `quantity × taxed price` of the line. The line is the only place the amount of a gathered receipt is kept.
 *
 * @param document The invoice, as the aggregation of the repository projects it.
 */
export function receiptReferences(document: Document): ReceiptReference[] {
  const lean = document as LeanReferences;
  const placeId = idOf(lean.placeId);
  const references: ReceiptReference[] = [];
  for (const entry of (Array.isArray(lean.lines) ? (lean.lines as unknown[]) : []).slice(0, MAX_REFERENCE_LINES)) {
    const line = entry as { readonly q?: unknown; readonly t?: unknown; readonly refs?: unknown } | null;
    const refs = Array.isArray(line?.refs) ? (line.refs as unknown[]) : [];
    const day = refs.flatMap((ref) => {
      const data = ref as { readonly TipoDato?: unknown; readonly RiferimentoData?: unknown } | null;
      return data?.TipoDato === 'SCONTRINO' && typeof data.RiferimentoData === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.RiferimentoData) ? [data.RiferimentoData] : [];
    })[0];
    if (day !== undefined) {
      references.push({ placeId, day, cents: Math.round((numberOf(line?.q) ?? 0) * (numberOf(line?.t) ?? 0) * 100) });
    }
  }
  return references;
}
