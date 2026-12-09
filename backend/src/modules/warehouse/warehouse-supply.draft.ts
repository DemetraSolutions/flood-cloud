import type { Document } from 'mongodb';
import { LINE_DISCOUNT_DECIMALS } from '../documents/documents.limits.ts';
import { BARCODE_TYPES } from '../documents/documents.passive.match.ts';
import type { PassivePreview } from '../documents/documents.passive.service.ts';

/**
 * The draft of a load prefilled from the electronic invoice of a supplier (`doc/Tasks.md` step MG7): what the preview of the passive invoices read from the file, put in the shape of the body of a manual movement. Nothing here is written: the user reviews the draft and
 * registers the load with `POST .../warehouse/movements`.
 *
 * @module
 */

/** The longest text of a line the manual movement accepts: a longer code or name is left out of the draft (never cut). */
const MAX_LINE_CODE = 64;
const MAX_LINE_NAME = 200;

/** A line of the draft. `productId` is `null` for a line the server could not match to one product (`ambiguous` tells whether it found more than one). */
export interface LoadDraftLine {
  /** The position in the invoice, from 0. */
  readonly index: number;
  readonly description: string;
  readonly quantity: number;
  /** The unit of measure the supplier wrote (`UnitaMisura`). */
  readonly unit: string | null;
  /** The unit price of the invoice, before the discounts. */
  readonly price: number;
  /** The tax rate, in percent. */
  readonly tax: number;
  /** The discount, in percent, that takes the price of the line to its net total (the file gives the discounts of the line only as its result); `0` when the line has none. */
  readonly discount1: number;
  /** The code the supplier gave the article (the first one that is not a barcode, else the first), `null` when none fits a line of a movement. */
  readonly supplierCode: string | null;
  /** The name of the article for the supplier: the description of the line, `null` when it does not fit a line of a movement. */
  readonly supplierName: string | null;
  /** The barcode the line carries, when the product was matched by it. */
  readonly barcode: string | null;
  /** The product the line is proposed to be matched to, by the code of the supplier or by the barcode. */
  readonly productId: string | null;
  readonly product: { readonly code: string | null; readonly name: string | null } | null;
  readonly matchedBy: 'supplierCode' | 'barcode' | null;
  /** More than one product has the code of the line: the user chooses. */
  readonly ambiguous: boolean;
}

/** The draft of a load. */
export interface LoadDraft {
  readonly file: PassivePreview['file'];
  /** The company of the group the invoice is addressed to. */
  readonly company: PassivePreview['company'];
  /** `L` for an invoice, `D` for a credit note of the supplier (`TD04`), whose goods go back. */
  readonly type: 'L' | 'D';
  /** The rule of the warehouse the draft is proposed to be written with (`L` or `D` as the type, with the supplier as counterpart), `null` when the group has none. */
  readonly suggestedRuleId: string | null;
  /** The date of the movement: the day of the invoice (`YYYY-MM-DD`). */
  readonly date: string;
  readonly document: { readonly type: string; readonly number: string; readonly date: string; readonly currency: string; readonly totals: PassivePreview['invoice']['totals'] };
  readonly supplier: {
    readonly name: string | null;
    readonly vatNumber: string | null;
    readonly taxCode: string | null;
    /** The contact of the group that has the VAT number or the tax code of the supplier, or the data of the contact the file would create (nothing is created). */
    readonly match: { readonly kind: 'existing'; readonly contactId: string; readonly displayName: string | null; readonly isSupplier: boolean; readonly ambiguous: boolean } | { readonly kind: 'missing'; readonly contact: Document };
  };
  readonly lines: LoadDraftLine[];
  /** How many lines have no product proposed. */
  readonly unmatched: number;
  /** The invoice is registered already as a passive invoice (`id` is `null` when it is out of the perimeter of the caller). */
  readonly duplicate: PassivePreview['duplicate'];
  /** What the reading of the file found that does not add up (the totals, the rows of the summary...). */
  readonly issues: PassivePreview['invoice']['issues'];
}

/** The rule of the group a load is proposed with: the first of the direction asked for with the supplier as counterpart. */
export function suggestedRuleOf(rules: readonly Readonly<Record<string, unknown>>[], type: 'L' | 'D'): string | null {
  const sign = type === 'L' ? '+' : '-';
  const found = rules.find((rule) => rule['type'] === type && rule['quantity'] === sign && rule['counterpart'] === 'suppliers' && typeof rule['id'] === 'string' && rule['id'] !== '');
  return found === undefined ? null : (found['id'] as string);
}

/** The percent of discount that takes `price * quantity` to `net`, with the decimals a line keeps, never below zero or above a hundred. */
export function impliedDiscount(quantity: number, price: number, net: number): number {
  const gross = quantity * price;
  if (!(gross > 0) || !Number.isFinite(net) || net >= gross) {
    return 0;
  }
  const factor = 10 ** LINE_DISCOUNT_DECIMALS;
  return Math.min(100, Math.max(0, Math.round((1 - net / gross) * 100 * factor) / factor));
}

/** A text that fits the line of a movement, `null` otherwise. */
const fitting = (text: string | null | undefined, max: number): string | null => (text !== undefined && text !== null && text !== '' && text.length <= max ? text : null);

/**
 * Puts the preview of a supplier invoice in the shape of the draft of a load: the supplier found by VAT number or tax code (or what the file says of it), the document, the lines with the quantity, price, tax, the discount and the match to a product, and the lines left unmatched counted.
 *
 * @param preview What the preview of the passive invoices read from the file (nothing was written).
 * @param rules The rules of the warehouse of the group.
 * @returns The draft.
 */
export function loadDraftOf(preview: PassivePreview, rules: readonly Readonly<Record<string, unknown>>[]): LoadDraft {
  const type = preview.invoice.documentType === 'TD04' ? 'D' : 'L';
  const lines = preview.lines.map((line): LoadDraftLine => {
    const barcode = line.codes.find((code) => code.type !== null && BARCODE_TYPES.includes(code.type));
    const other = line.codes.find((code) => !(code.type !== null && BARCODE_TYPES.includes(code.type))) ?? line.codes[0];
    return {
      index: line.index,
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      price: line.unitPrice,
      tax: line.taxRate,
      discount1: impliedDiscount(line.quantity, line.unitPrice, line.netTotal),
      supplierCode: fitting(other?.value, MAX_LINE_CODE),
      supplierName: fitting(line.description, MAX_LINE_NAME),
      barcode: line.proposal?.by === 'barcode' ? fitting(barcode?.value, MAX_LINE_CODE) : null,
      productId: line.proposal?.productId ?? null,
      product: line.proposal === null ? null : { code: line.proposal.code, name: line.proposal.name },
      matchedBy: line.proposal?.by ?? null,
      ambiguous: line.ambiguous,
    };
  });
  const match = preview.supplier.match;
  return {
    file: preview.file,
    company: preview.company,
    type,
    suggestedRuleId: suggestedRuleOf(rules, type),
    date: preview.invoice.date,
    document: { type: preview.invoice.documentType, number: preview.invoice.number, date: preview.invoice.date, currency: preview.invoice.currency, totals: preview.invoice.totals },
    supplier: {
      name: preview.supplier.name,
      vatNumber: preview.supplier.vatNumber,
      taxCode: preview.supplier.taxCode,
      match: match.kind === 'existing' ? { kind: 'existing', contactId: match.contactId, displayName: match.displayName, isSupplier: match.isSupplier, ambiguous: match.ambiguous } : { kind: 'missing', contact: match.contact },
    },
    lines,
    unmatched: lines.filter((line) => line.productId === null).length,
    duplicate: preview.duplicate,
    issues: preview.invoice.issues,
  };
}
