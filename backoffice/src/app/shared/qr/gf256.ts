/**
 * Arithmetic in GF(256) with the QR Code field polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D) and
 * the Reed-Solomon remainder the QR Code error correction is made of (ISO/IEC 18004, annex A).
 */

/** Reduction polynomial of the field: x^8 + x^4 + x^3 + x^2 + 1. */
const FIELD_POLYNOMIAL = 0x11d;

/** Powers of the generator element alpha = 2, repeated once so a sum of two logarithms needs no modulo. */
const EXP = new Uint8Array(510);
/** Discrete logarithm of each non-zero element (index 0 is unused). */
const LOG = new Uint8Array(256);

{
  let value = 1;
  for (let power = 0; power < 255; power++) {
    EXP[power] = value;
    EXP[power + 255] = value;
    LOG[value] = power;
    value <<= 1;
    if (value >= 0x100) {
      value ^= FIELD_POLYNOMIAL;
    }
  }
}

/**
 * Multiplies two elements of GF(256).
 *
 * @param a - First element, an integer from 0 to 255.
 * @param b - Second element, an integer from 0 to 255.
 * @returns The product, an integer from 0 to 255.
 */
export function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return EXP[LOG[a] + LOG[b]];
}

/**
 * Coefficients of the Reed-Solomon generator polynomial
 * (x - alpha^0)(x - alpha^1)...(x - alpha^(degree-1)).
 *
 * @param degree - Number of error correction codewords, from 1 to 255.
 * @returns The `degree` coefficients from the highest power down, without the leading 1.
 *   For degree 7 they are 127, 122, 154, 164, 11, 68, 117.
 */
export function generatorPolynomial(degree: number): Uint8Array {
  const coefficients = new Uint8Array(degree);
  coefficients[degree - 1] = 1;
  let root = 1;
  for (let step = 0; step < degree; step++) {
    for (let i = 0; i < degree; i++) {
      coefficients[i] = gfMultiply(coefficients[i], root);
      if (i + 1 < degree) {
        coefficients[i] ^= coefficients[i + 1];
      }
    }
    root = gfMultiply(root, 2);
  }
  return coefficients;
}

/**
 * Reed-Solomon error correction codewords of a data block: the remainder of the data polynomial,
 * multiplied by x^degree, divided by the generator polynomial.
 *
 * @param data - The data codewords of one block.
 * @param degree - Number of error correction codewords to produce.
 * @returns The `degree` error correction codewords.
 */
export function reedSolomonRemainder(data: readonly number[], degree: number): Uint8Array {
  const generator = generatorPolynomial(degree);
  const remainder = new Uint8Array(degree);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    for (let i = 0; i < degree; i++) {
      remainder[i] ^= gfMultiply(generator[i], factor);
    }
  }
  return remainder;
}
