import { DocumentIssue } from './documents.types';
import { StockLineBody } from './line-stock.model';

/** The product proposed for a line of a passive invoice. */
export interface PassiveProposal {
  readonly productId: string;
  readonly code: string | null;
  readonly name: string | null;
  readonly by: 'supplierCode' | 'barcode';
}

/** A line of the file, with the product the server proposes for it. */
export interface PassivePreviewLine {
  readonly index: number;
  readonly number: number | null;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string | null;
  readonly unitPrice: number;
  readonly netTotal: number;
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly codes: readonly { readonly type: string | null; readonly value: string }[];
  readonly proposal: PassiveProposal | null;
  /** More than one product has the code of the line: the user chooses. */
  readonly ambiguous: boolean;
}

/** What the supplier of the file is for the group. */
export type PassiveSupplierMatch =
  | {
      readonly kind: 'existing';
      readonly contactId: string;
      readonly displayName: string | null;
      readonly isSupplier: boolean;
      readonly ambiguous: boolean;
    }
  | { readonly kind: 'create'; readonly canCreate: boolean };

/** The preview of a file: what would be registered and what the user must decide. Nothing was written. */
export interface PassivePreview {
  readonly file: {
    readonly kind: 'xml' | 'p7m';
    readonly signature: 'none' | 'notVerified';
    readonly size: number;
    readonly sha256: string;
  };
  readonly invoice: {
    readonly format: string | null;
    readonly documentType: string;
    readonly currency: string;
    readonly date: string;
    readonly number: string;
    readonly totals: { readonly taxable: number; readonly tax: number; readonly total: number };
    readonly summary: readonly {
      readonly taxRate: number;
      readonly taxNature: string | null;
      readonly taxable: number;
      readonly tax: number;
    }[];
    readonly issues: readonly DocumentIssue[];
  };
  readonly company: { readonly id: string; readonly name: string | null };
  readonly supplier: {
    readonly name: string | null;
    readonly vatNumber: string | null;
    readonly taxCode: string | null;
    readonly match: PassiveSupplierMatch;
  };
  readonly lines: readonly PassivePreviewLine[];
  /** The same invoice is already registered; `id` is `null` when it is outside the perimeter of the user. */
  readonly duplicate: { readonly id: string | null } | null;
  readonly warehouse: { readonly enabled: boolean };
}

/** The product a line of a passive invoice is matched to, `null` for a free line. */
export interface PassiveMatch {
  readonly line: number;
  readonly productId: string | null;
}

/** The choices of the registration and of the edit of a passive invoice. */
export interface PassiveChoices {
  readonly matches?: readonly PassiveMatch[];
  readonly loadStock?: boolean;
  readonly storageId?: string;
  readonly warehouseRuleId?: string;
  /** The lot or the serial numbers of the lines of tracked products the stock load needs (`index` is the position of the line in the file). */
  readonly lines?: readonly StockLineBody[];
}

/** The data of the registration of a passive invoice (the `data` field of the form). */
export interface PassiveCreateData extends PassiveChoices {
  readonly placeId: string;
}

/** Largest file the server takes (5 MB). */
export const PASSIVE_MAX_BYTES = 5 * 1024 * 1024;

/** The extensions of the files the server takes. */
export const PASSIVE_EXTENSIONS: readonly string[] = ['.xml', '.xml.p7m'];

/**
 * Whether a file name has an extension of a FatturaPA file, whatever its case.
 *
 * @param name The name of the file.
 */
export function hasPassiveExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return PASSIVE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * What is wrong with a file before it is sent, as a dictionary key; `null` when it can be sent.
 *
 * @param file The file the user picked.
 */
export function fileProblemKey(file: { readonly name: string; readonly size: number }): string | null {
  if (!hasPassiveExtension(file.name)) {
    return 'DOCUMENTS.PASSIVE.FILE_EXTENSION';
  }
  if (file.size === 0) {
    return 'DOCUMENTS.PASSIVE.FILE_EMPTY';
  }
  return file.size > PASSIVE_MAX_BYTES ? 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE' : null;
}

/**
 * The matches to send for a registration: one for each line the user decided on. A line left
 * without a product is sent as free (`null`), so the server never proposes it again.
 *
 * @param choices The product of each line index, `null` for a free line.
 */
export function matchesOf(choices: ReadonlyMap<number, string | null>): PassiveMatch[] {
  return [...choices.entries()].map(([line, productId]) => ({ line, productId }));
}
