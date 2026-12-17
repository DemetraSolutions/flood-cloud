import { BarcodeBar, BarcodeResult, ElementWidths, Symbology } from './barcode.types';
import { code128Elements, code128Values } from './code128';
import { eanElements, eanLength } from './ean';
import { Gs1Element, gs1Code128 } from './gs1';

/**
 * Longest value that is encoded (the codes and barcodes of the products are at most 64
 * characters). The value can come from the address of a print page: a longer one, put in a link
 * on purpose, would only make the page draw an enormous symbol.
 */
export const MAX_BARCODE_LENGTH = 64;

/** Modules of white space Code 128 asks for on each side of the symbol. */
const CODE128_QUIET_ZONE = 10;

/** Modules of white space before and after an EAN symbol. */
const EAN_QUIET_ZONE = { left: 11, right: 7 } as const;

/** The dark bars of a list of element widths (the first element is a bar). */
function barsOf(elements: ElementWidths, offset: number): BarcodeBar[] {
  const bars: BarcodeBar[] = [];
  let x = offset;
  elements.forEach((width, index) => {
    if (index % 2 === 0) {
      bars.push({ x, width });
    }
    x += width;
  });
  return bars;
}

/**
 * The symbol a value is printed as: EAN-13 or EAN-8 when it is 13 or 8 digits with a valid check
 * digit, Code 128 (sets A, B and C chosen for the shortest symbol) otherwise. A value that
 * cannot be encoded (empty, longer than {@link MAX_BARCODE_LENGTH}, with a character outside
 * ASCII) is an error with the reason, never an empty symbol.
 *
 * @param value The text to encode.
 * @returns The bars as data, or the reason there are none.
 * @example
 * encodeBarcode('4006381333931') // { ok: true, symbol: { symbology: 'ean13', ... } }
 * encodeBarcode('é') // { ok: false, issue: 'unsupported', character: 'é' }
 */
export function encodeBarcode(value: string): BarcodeResult {
  if (value === '') {
    return { ok: false, issue: 'empty' };
  }
  if (value.length > MAX_BARCODE_LENGTH) {
    return { ok: false, issue: 'tooLong' };
  }
  const length = eanLength(value);
  if (length !== null) {
    const elements = eanElements(value);
    const width = elements.reduce((total, item) => total + item, 0);
    const symbology: Symbology = length === 13 ? 'ean13' : 'ean8';
    return {
      ok: true,
      symbol: {
        symbology,
        bars: barsOf(elements, EAN_QUIET_ZONE.left),
        width: EAN_QUIET_ZONE.left + width + EAN_QUIET_ZONE.right,
        text: value,
      },
    };
  }
  const values = code128Values(value);
  if (values === null) {
    const character = Array.from(value).find((item) => (item.codePointAt(0) as number) > 0x7f);
    return { ok: false, issue: 'unsupported', character };
  }
  const elements = code128Elements(values);
  const width = elements.reduce((total, item) => total + item, 0);
  return {
    ok: true,
    symbol: {
      symbology: 'code128',
      bars: barsOf(elements, CODE128_QUIET_ZONE),
      width: width + 2 * CODE128_QUIET_ZONE,
      text: value,
    },
  };
}

/**
 * The GS1-128 symbol of a list of elements (`(01)…(17)…(10)…`): Code 128 that starts with FNC1,
 * with the human readable line `(01)…(17)…(10)…` as its text. Elements that break the rules of
 * their identifier (length, character set, check digit, date) are an error, never a symbol.
 *
 * @param elements The elements in the order they are written.
 * @returns The bars as data, or `gs1` when the elements cannot be encoded.
 * @example
 * encodeGs1([{ ai: '01', value: '09501101530003' }]) // { ok: true, symbol: { symbology: 'gs1128', ... } }
 */
export function encodeGs1(elements: readonly Gs1Element[]): BarcodeResult {
  const encoded = gs1Code128(elements);
  if (!encoded.ok) {
    return { ok: false, issue: 'gs1' };
  }
  const widths = code128Elements(encoded.values);
  const width = widths.reduce((total, item) => total + item, 0);
  return {
    ok: true,
    symbol: {
      symbology: 'gs1128',
      bars: barsOf(widths, CODE128_QUIET_ZONE),
      width: width + 2 * CODE128_QUIET_ZONE,
      text: encoded.text,
    },
  };
}
