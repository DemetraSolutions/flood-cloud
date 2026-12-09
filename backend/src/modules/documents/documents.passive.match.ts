import type { ObjectId } from 'mongodb';
import type { PassiveLine } from './documents.passive.parse.ts';
import type { ProductCandidate } from './documents.passive.repository.ts';

/**
 * What the lines of a passive invoice are proposed to be matched to (`doc/Tasks.md` step DOC6, decision 1): the product that has the **code the supplier gave the line** among the codes it has for that supplier, else the product that has the **barcode** the line carries. A proposal is
 * made only when it is unique; two products with the same code, or with the same barcode, are an ambiguity and the line has none. A proposal is never applied: the user confirms it.
 *
 * @module
 */

/** The types of article code (`CodiceTipo`) that are barcodes. */
export const BARCODE_TYPES: readonly string[] = Object.freeze(['EAN', 'EAN8', 'EAN13', 'EAN-13', 'GTIN', 'GTIN13', 'UPC', 'BARCODE']);

/** How a proposal was found. */
export type MatchBy = 'supplierCode' | 'barcode';

/** The product a line is proposed to be matched to. */
export interface LineMatch {
  readonly productId: ObjectId;
  readonly code: string | null;
  readonly name: string | null;
  readonly by: MatchBy;
}

/** The proposal for a line: the product, and whether the line has more than one candidate (then it has no product). */
export interface MatchProposal {
  readonly match: LineMatch | null;
  readonly ambiguous: boolean;
}

/** Most distinct codes a read of the products looks for. */
const MAX_CODES = 1000;

/** The barcodes of a line: the article codes whose type says they are one. */
const barcodesOfLine = (line: PassiveLine): string[] => line.codes.filter((code) => code.type !== null && BARCODE_TYPES.includes(code.type)).map((code) => code.value);

/**
 * The codes to look for in the products: every code of every line for the supplier, and the barcodes.
 *
 * @param lines The lines of the invoice.
 */
export function wantedCodes(lines: readonly PassiveLine[]): { readonly supplierCodes: string[]; readonly barcodes: string[] } {
  return {
    supplierCodes: [...new Set(lines.flatMap((line) => line.codes.map((code) => code.value)))].slice(0, MAX_CODES),
    barcodes: [...new Set(lines.flatMap(barcodesOfLine))].slice(0, MAX_CODES),
  };
}

/** The distinct candidates of a set, by id. */
const distinct = (candidates: readonly ProductCandidate[]): ProductCandidate[] => [...new Map(candidates.map((candidate) => [candidate.id.toHexString(), candidate])).values()];

/**
 * Proposes a product for every line.
 *
 * @param lines The lines of the invoice.
 * @param candidates The products found for the codes of {@link wantedCodes} (the supplier codes already limited to the supplier of the invoice).
 * @returns One proposal for each line, in the order of the lines.
 */
export function proposeMatches(lines: readonly PassiveLine[], candidates: readonly ProductCandidate[]): MatchProposal[] {
  return lines.map((line): MatchProposal => {
    const values = line.codes.map((code) => code.value);
    const bySupplier = distinct(candidates.filter((candidate) => candidate.supplierCodes.some((code) => values.includes(code))));
    if (bySupplier.length > 1) {
      return { match: null, ambiguous: true };
    }
    const first = bySupplier[0];
    if (first !== undefined) {
      return { match: { productId: first.id, code: first.code, name: first.name, by: 'supplierCode' }, ambiguous: false };
    }
    const barcodes = barcodesOfLine(line);
    const byBarcode = distinct(candidates.filter((candidate) => candidate.barcodes.some((barcode) => barcodes.includes(barcode))));
    if (byBarcode.length > 1) {
      return { match: null, ambiguous: true };
    }
    const only = byBarcode[0];
    return only === undefined ? { match: null, ambiguous: false } : { match: { productId: only.id, code: only.code, name: only.name, by: 'barcode' }, ambiguous: false };
  });
}
