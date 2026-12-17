/** A dark bar of a barcode, in modules (the width of the narrowest bar). */
export interface BarcodeBar {
  /** Distance of the left edge of the bar from the left edge of the symbol (quiet zone included). */
  readonly x: number;
  /** Width of the bar. */
  readonly width: number;
}

/** The symbologies the generator makes. */
export type Symbology = 'code128' | 'ean13' | 'ean8' | 'gs1128';

/** An encoded barcode, as data: the renderer decides how to draw it. */
export interface BarcodeSymbol {
  readonly symbology: Symbology;
  /** The dark bars, left to right. */
  readonly bars: readonly BarcodeBar[];
  /** Total width in modules, the quiet zones on both sides included. */
  readonly width: number;
  /** The text that goes under the bars (the value that was encoded). */
  readonly text: string;
}

/** Why a value cannot be encoded. */
export type BarcodeIssue = 'empty' | 'tooLong' | 'unsupported' | 'gs1';

/** The outcome of the encoding: the symbol, or the reason there is none (never an empty symbol). */
export type BarcodeResult =
  | { readonly ok: true; readonly symbol: BarcodeSymbol }
  | {
      readonly ok: false;
      readonly issue: BarcodeIssue;
      /** For `unsupported`: the first character that cannot be encoded. */
      readonly character?: string;
    };

/** Element widths of a symbol, in modules: bar, space, bar, space... starting with a bar. */
export type ElementWidths = readonly number[];
