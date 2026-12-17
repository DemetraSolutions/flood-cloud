import { encodeGs1 } from '../../shared/barcode/barcode-encoder';
import { Gs1Element, gs1LotElements, LotElementsIssue } from '../../shared/barcode/gs1';
import { gs1LabelWidth, LABEL_FORMATS } from './barcode-print.model';

/** A lot as the lots API returns it (the fields the labels use). */
export interface PrintLot {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD`, `null` when the lot has no expiry. */
  readonly expiry: string | null;
  /** The barcode of the lot (`LT…` when the server generated it), `null` when it has none. */
  readonly barcode: string | null;
}

/** Which of the two lot labels. */
export type LotLabelKind = 'lot-code' | 'lot-gs1';

/** Why a lot label cannot be printed. */
export type LotLabelIssue =
  | 'lotMissing'
  | 'noLotBarcode'
  | 'tooWide'
  | LotElementsIssue;

/** What a lot label prints, or the reason it cannot be made. */
export type LotLabelPlan =
  | {
      readonly ok: true;
      readonly lot: PrintLot;
      /** The text of the Code 128 symbol: the lot barcode, or the readable line of the GS1-128. */
      readonly code: string;
      /** The GS1 elements of the symbol, `null` for the internal label. */
      readonly elements: readonly Gs1Element[] | null;
      /** Width of the paper in millimetres. */
      readonly width: number;
    }
  | { readonly ok: false; readonly issue: LotLabelIssue };

/**
 * Plans a lot label.
 *
 * The internal label prints the barcode of the lot in Code 128 on the 62 mm paper. The GS1-128
 * label prints `(01)` the GTIN of the product, `(17)` the expiry when the lot has one and `(10)`
 * the lot code, on the narrowest paper (62 or 100 mm) the symbol fits.
 *
 * @param kind Which label.
 * @param barcodes The barcodes of the product that are not barcodes of lots.
 * @param lot The lot, `undefined` when the product has no lot with that id.
 * @returns The plan, or `lotMissing`, `noLotBarcode` (internal), `noGtin`, `lotLength`,
 * `lotCharset`, `expiry` or `tooWide` (GS1-128: the symbol is wider than 100 mm).
 */
export function planLotLabel(
  kind: LotLabelKind,
  barcodes: readonly string[],
  lot: PrintLot | undefined,
): LotLabelPlan {
  if (lot === undefined) {
    return { ok: false, issue: 'lotMissing' };
  }
  if (kind === 'lot-code') {
    return lot.barcode === null || lot.barcode === ''
      ? { ok: false, issue: 'noLotBarcode' }
      : { ok: true, lot, code: lot.barcode, elements: null, width: LABEL_FORMATS['lot-code'].width };
  }
  const made = gs1LotElements(barcodes, lot.expiry, lot.code);
  if (!made.ok) {
    return made;
  }
  // The elements follow the rules of the encoder, so it always draws them.
  const symbol = (encodeGs1(made.elements) as { symbol: { width: number; text: string } }).symbol;
  const width = gs1LabelWidth(symbol.width);
  return width === null
    ? { ok: false, issue: 'tooWide' }
    : { ok: true, lot, code: symbol.text, elements: made.elements, width };
}
