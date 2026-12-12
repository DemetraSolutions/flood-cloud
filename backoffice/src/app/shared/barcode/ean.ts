import { ElementWidths } from './barcode.types';

/** Bits of the digits in the left half, parity "odd" (L code). */
const L_CODES: readonly string[] = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];

/** The R codes are the complement of the L ones; the G codes are the R ones read backwards. */
const R_CODES: readonly string[] = L_CODES.map((bits) =>
  Array.from(bits, (bit) => (bit === '0' ? '1' : '0')).join(''),
);
const G_CODES: readonly string[] = R_CODES.map((bits) => Array.from(bits).reverse().join(''));

/** Which code (`L` or `G`) the six digits of the left half of an EAN-13 use, by its first digit. */
const PARITY: readonly string[] = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];

const GUARD = '101';
const CENTER = '01010';

/**
 * The check digit of the digits that come before it (the digits are weighted 3 and 1 from the
 * right).
 *
 * @param digits The digits without the check digit (12 for EAN-13, 7 for EAN-8).
 */
export function eanCheckDigit(digits: string): number {
  const sum = Array.from(digits).reduce(
    (total, digit, index) => total + Number(digit) * ((digits.length - index) % 2 === 1 ? 3 : 1),
    0,
  );
  return (10 - (sum % 10)) % 10;
}

/**
 * Whether a text is a valid EAN-13 or EAN-8: 13 or 8 digits whose last one is the check digit.
 *
 * @param text The text to check.
 * @returns `13` or `8` for the length of the code, `null` when it is not an EAN.
 */
export function eanLength(text: string): 13 | 8 | null {
  if ((text.length !== 13 && text.length !== 8) || !/^\d+$/.test(text)) {
    return null;
  }
  const body = text.slice(0, -1);
  return Number(text.at(-1)) === eanCheckDigit(body) ? (text.length as 13 | 8) : null;
}

/** The bits of the symbol of a valid EAN code (guards, digits and center, no quiet zone). */
function eanBits(digits: string): string {
  const numbers = Array.from(digits, Number);
  if (numbers.length === 13) {
    const parity = PARITY[numbers[0]];
    const left = numbers.slice(1, 7).map((digit, index) => (parity[index] === 'L' ? L_CODES : G_CODES)[digit]);
    const right = numbers.slice(7).map((digit) => R_CODES[digit]);
    return GUARD + left.join('') + CENTER + right.join('') + GUARD;
  }
  const left = numbers.slice(0, 4).map((digit) => L_CODES[digit]);
  const right = numbers.slice(4).map((digit) => R_CODES[digit]);
  return GUARD + left.join('') + CENTER + right.join('') + GUARD;
}

/**
 * The widths of the elements (bar, space, bar...) of a valid EAN-13 or EAN-8.
 *
 * @param digits A code `eanLength` accepts.
 */
export function eanElements(digits: string): ElementWidths {
  return (eanBits(digits).match(/1+|0+/g) as string[]).map((run) => run.length);
}
