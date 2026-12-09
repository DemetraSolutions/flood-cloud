import { DocumentIssue } from '../documents/documents.types';
import { emptyLine, LineModel } from './movement-model';

/** A line of the preview of a load from a supplier invoice (`POST …/warehouse/load-previews`). */
export interface LoadPreviewLine {
  /** The position in the invoice, from 0. */
  readonly index: number;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string | null;
  readonly price: number;
  readonly tax: number;
  /** The discount, in percent, that takes the price of the line to its net total. */
  readonly discount1: number;
  readonly supplierCode: string | null;
  readonly supplierName: string | null;
  readonly barcode: string | null;
  /** The product the line is proposed to be matched to, `null` when none (or more than one) was found. */
  readonly productId: string | null;
  readonly product: { readonly code: string | null; readonly name: string | null } | null;
  readonly matchedBy: 'supplierCode' | 'barcode' | null;
  /** More than one product has the code of the line: the user chooses. */
  readonly ambiguous: boolean;
}

/** What the supplier of the file is for the group: a contact found, or the data of the one the file would create (nothing is created). */
export type LoadPreviewSupplier =
  | { readonly kind: 'existing'; readonly contactId: string; readonly displayName: string | null; readonly isSupplier: boolean; readonly ambiguous: boolean }
  | { readonly kind: 'missing' };

/** The draft of a load read from a supplier invoice. Nothing was written: the user reviews it and registers the load. */
export interface LoadPreview {
  readonly file: { readonly kind: 'xml' | 'p7m'; readonly signature: 'none' | 'notVerified' };
  readonly company: { readonly id: string; readonly name: string | null };
  /** `L` for an invoice, `D` for a credit note of the supplier, whose goods go back. */
  readonly type: 'L' | 'D';
  /** The rule proposed (with the supplier as counterpart), `null` when the group has none. */
  readonly suggestedRuleId: string | null;
  /** The day of the invoice (`YYYY-MM-DD`). */
  readonly date: string;
  readonly document: { readonly type: string; readonly number: string; readonly date: string; readonly currency: string };
  readonly supplier: {
    readonly name: string | null;
    readonly vatNumber: string | null;
    readonly taxCode: string | null;
    readonly match: LoadPreviewSupplier;
  };
  readonly lines: readonly LoadPreviewLine[];
  /** How many lines have no product proposed. */
  readonly unmatched: number;
  /** The invoice is registered already as a passive invoice (`id` is `null` out of the perimeter of the user). */
  readonly duplicate: { readonly id: string | null } | null;
  readonly issues: readonly DocumentIssue[];
}

/** The time of day a day of the invoice gets in the date and time field of the movement (noon, away from the changes of day). */
const NOON = 'T12:00';

/**
 * The value of the date and time field for the day of the invoice.
 *
 * @param preview The preview.
 */
export function previewDateTime(preview: LoadPreview): string {
  return `${preview.date.slice(0, 10)}${NOON}`;
}

/**
 * The text a product shown in the search field has: its name with the code.
 *
 * @param line The line.
 */
export function productLabel(line: LoadPreviewLine): string {
  const name = line.product?.name ?? line.product?.code ?? '';
  return line.product?.code != null && line.product.code !== '' && line.product.name != null ? `${name} (${line.product.code})` : name;
}

/**
 * The lines of the form for the lines of a preview: the matched ones with their product, the others with no product (the
 * user picks one) but with what the supplier wrote, so the line can be recognized.
 *
 * @param lines The lines of the preview.
 * @param firstKey The identity of the first line created; the others follow.
 */
export function previewLines(lines: readonly LoadPreviewLine[], firstKey: number): LineModel[] {
  return lines.map((line, at) => ({
    ...emptyLine(firstKey + at),
    productId: line.productId ?? '',
    label: line.productId === null ? '' : productLabel(line),
    quantity: String(line.quantity),
    price: String(line.price),
    tax: String(line.tax),
    discount1: line.discount1 > 0 ? String(line.discount1) : '',
    supplierCode: line.supplierCode ?? '',
    supplierName: line.supplierName ?? line.description.slice(0, 200),
  }));
}
