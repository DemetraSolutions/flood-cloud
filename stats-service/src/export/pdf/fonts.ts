/** The two standard fonts the PDF uses (Adobe Core 14, never embedded). */
export type PdfFont = 'regular' | 'bold';

/** Advance widths (1/1000 em) of Helvetica for the codes 0x20–0x7E of WinAnsiEncoding (standard Adobe AFM metrics). */
const REGULAR_ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Advance widths of Helvetica-Bold for the codes 0x20–0x7E. */
const BOLD_ASCII = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Advance widths of Helvetica for the codes 0x80–0xFF. */
const REGULAR_HIGH = [
  556, 350, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350, 350, 222, 222, 333, 333, 350, 556, 1000, 333,
  1000, 500, 333, 944, 350, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333,
  333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278,
  278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889,
  500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
];

/** Advance widths of Helvetica-Bold for the codes 0x80–0xFF. */
const BOLD_HIGH = [
  556, 350, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350, 350, 278, 278, 500, 500, 350, 556, 1000, 333,
  1000, 556, 333, 944, 350, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333,
  333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278,
  278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889,
  556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];

/** The characters of 0x80–0x9F of WinAnsiEncoding that are not Latin-1: Unicode code point → byte. */
const WIN_ANSI_EXTRA = new Map<number, number>([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88],
  [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
  [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);

/** The byte of `?`, which stands for any character WinAnsiEncoding cannot represent. */
const QUESTION_MARK = 0x3f;

/**
 * Converts text to the bytes of WinAnsiEncoding (Windows-1252): printable ASCII and U+00A0–U+00FF map to themselves, the € sign and
 * the other characters of 0x80–0x9F by their table; every other character (control characters, emoji, other scripts) becomes `?`.
 * A character outside the BMP counts as one.
 *
 * @param text Any Unicode text.
 * @returns One byte per character.
 */
export function toWinAnsi(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    const extra = WIN_ANSI_EXTRA.get(code);
    if (extra !== undefined) {
      bytes.push(extra);
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      bytes.push(code);
    } else {
      bytes.push(QUESTION_MARK);
    }
  }
  return Uint8Array.from(bytes);
}

/** Width, in 1/1000 em, of a byte of WinAnsiEncoding (0x20 for the bytes with no glyph). */
function byteWidth(byte: number, font: PdfFont): number {
  if (byte < 0x80) {
    return (font === 'bold' ? BOLD_ASCII : REGULAR_ASCII)[byte - 0x20] as number;
  }
  return (font === 'bold' ? BOLD_HIGH : REGULAR_HIGH)[byte - 0x80] as number;
}

/**
 * Width of a text as the PDF draws it: the sum of the advance widths of Helvetica or Helvetica-Bold (the text is converted with
 * {@link toWinAnsi} first, so what is measured is what is drawn).
 *
 * @param text Any Unicode text.
 * @param font Regular or bold.
 * @param size Font size in points.
 * @returns The width in points.
 */
export function textWidth(text: string, font: PdfFont, size: number): number {
  let total = 0;
  for (const byte of toWinAnsi(text)) {
    total += byteWidth(byte, font);
  }
  return (total * size) / 1000;
}

/** Resource names of the two fonts in the content streams (`/F1 12 Tf`). */
export const PDF_FONT_RESOURCE: Readonly<Record<PdfFont, string>> = { regular: 'F1', bold: 'F2' };

/**
 * A PDF literal string of a text, in WinAnsiEncoding: `\`, `(` and `)` are escaped and every byte outside printable ASCII is an
 * octal escape, so the result is plain ASCII.
 *
 * @param text Any Unicode text.
 * @returns For example `(Total \(EUR\))`.
 */
export function pdfString(text: string): string {
  let body = '';
  for (const byte of toWinAnsi(text)) {
    if (byte === 0x5c || byte === 0x28 || byte === 0x29) {
      body += `\\${String.fromCharCode(byte)}`;
    } else if (byte >= 0x20 && byte <= 0x7e) {
      body += String.fromCharCode(byte);
    } else {
      body += `\\${byte.toString(8).padStart(3, '0')}`;
    }
  }
  return `(${body})`;
}
