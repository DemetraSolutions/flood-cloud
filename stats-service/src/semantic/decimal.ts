/**
 * Exact decimal numbers for the statistics: `m` x 10^`e` with a BigInt `m`. Sums and differences are exact, so a total does not depend on the order of its
 * terms nor on how a period was cut into slices; a division keeps far more digits than any amount needs; the only rounding is the explicit one of
 * {@link roundHalfAwayFromZero}. There is no floating-point number anywhere between the Decimal128 sums of the database and {@link toNumber}.
 */
export interface Decimal {
  /** The digits, signed. */
  readonly m: bigint;
  /** The power of ten the digits are multiplied by (negative for decimals). */
  readonly e: number;
}

/** Significant digits a division keeps (at least; the quotient has more when the divisor is long). */
export const DIVISION_DIGITS = 40;

/** Zero. */
export const ZERO: Decimal = { m: 0n, e: 0 };

const PATTERN = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/**
 * Reads a decimal written as text: a plain number (`-12.50`), with an exponent (`1.5E-7`, `1e+21`), as `Decimal128.toString()` or `String(number)` give it.
 *
 * @param text The text.
 * @returns The exact value.
 * @throws {Error} For `NaN`, `Infinity` or anything that is not a decimal number.
 */
export function parseDecimal(text: string): Decimal {
  const match = PATTERN.exec(text);
  if (match === null) {
    throw new Error('Not a finite decimal number');
  }
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  return { m: BigInt(`${sign as string}${whole as string}${fraction}`), e: Number(exponent) - fraction.length };
}

/**
 * Reads a value of an aggregation: a `Decimal128` of the driver or a number (a `$sum` of nothing is the integer `0`).
 *
 * @param value A `Decimal128` or a finite number.
 * @returns The exact value (a double is read as the shortest text that gives it back).
 * @throws {Error} For `NaN` and `Infinity`.
 */
export function fromValue(value: unknown): Decimal {
  return parseDecimal(String(value));
}

/** Both numbers with the same power of ten. */
function align(a: Decimal, b: Decimal): [bigint, bigint, number] {
  if (a.e === b.e) {
    return [a.m, b.m, a.e];
  }
  return a.e < b.e ? [a.m, b.m * 10n ** BigInt(b.e - a.e), a.e] : [a.m * 10n ** BigInt(a.e - b.e), b.m, b.e];
}

/**
 * Exact sum.
 *
 * @param a A number.
 * @param b Another number.
 * @returns `a + b`.
 */
export function add(a: Decimal, b: Decimal): Decimal {
  const [x, y, e] = align(a, b);
  return { m: x + y, e };
}

/**
 * Exact difference.
 *
 * @param a A number.
 * @param b The number taken away.
 * @returns `a - b`.
 */
export function subtract(a: Decimal, b: Decimal): Decimal {
  const [x, y, e] = align(a, b);
  return { m: x - y, e };
}

/**
 * Compares two numbers by value (`1.0` equals `1`).
 *
 * @param a A number.
 * @param b Another number.
 * @returns A negative number, zero or a positive number.
 */
export function compare(a: Decimal, b: Decimal): number {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The number of decimal digits of a non-negative BigInt. */
function digitsOf(value: bigint): number {
  return value.toString().length;
}

/**
 * Division with {@link DIVISION_DIGITS} or more significant digits (truncated, which can never create a tie that is not there).
 *
 * @param a The dividend.
 * @param b The divisor, not zero.
 * @returns `a / b`.
 * @throws {RangeError} When the divisor is zero (the catalog guards every division).
 */
export function divide(a: Decimal, b: Decimal): Decimal {
  const shift = Math.max(0, DIVISION_DIGITS + digitsOf(b.m < 0n ? -b.m : b.m) - digitsOf(a.m < 0n ? -a.m : a.m));
  return { m: (a.m * 10n ** BigInt(shift)) / b.m, e: a.e - b.e - shift };
}

/**
 * Rounds to a number of decimals, HALF AWAY FROM ZERO (commercial rounding: 2.675 gives 2.68, -2.675 gives -2.68, 2.665 gives 2.67).
 *
 * @param value The number.
 * @param places Decimal places (0 or more).
 * @returns The number with at most `places` decimals.
 */
export function roundHalfAwayFromZero(value: Decimal, places: number): Decimal {
  const drop = -places - value.e;
  if (drop <= 0) {
    return value;
  }
  const divisor = 10n ** BigInt(drop);
  const negative = value.m < 0n;
  const magnitude = negative ? -value.m : value.m;
  let quotient = magnitude / divisor;
  if ((magnitude % divisor) * 2n >= divisor) {
    quotient += 1n;
  }
  return { m: negative ? -quotient : quotient, e: -places };
}

/**
 * The nearest double of an exact number: the only place where a floating-point number appears.
 *
 * @param value The number.
 * @returns The number (`-0` never comes out).
 */
export function toNumber(value: Decimal): number {
  return Number(`${String(value.m)}e${String(value.e)}`);
}
