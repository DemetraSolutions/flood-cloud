/**
 * The total an order of an integration declares, computed exactly (step OI). The rule is the one verified on the point of sale: every line is rounded to two decimals, half away from zero, working on the shortest decimal
 * form of each number and in integer cents, so no error of the binary floating point can enter (`1.005` is `1.01`, and a sum of ten lines of `0.1` is `1`). Nothing is ever approximated: when a line that counts cannot be read, the total is `null`.
 */

/** A finite number written as an exact decimal: `±digits × 10^exponent`. */
interface Decimal {
  readonly negative: boolean;
  readonly digits: bigint;
  readonly exponent: number;
}

/** The shortest decimal form `Number.prototype.toString` gives: digits, optional fraction, optional exponent. */
const NUMBER_FORM = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

/** Whether a value is a finite number (a text, a `NaN` and an infinity are not). */
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Whether a value is a plain object (a line of an order), not a list, a text or `null`. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The exact decimal a finite number stands for (the shortest one that reads back as the same number). */
function decimalOf(value: number): Decimal {
  const [, whole, fraction = '', exponent = '0'] = NUMBER_FORM.exec(String(Math.abs(value)))!;
  return { negative: value < 0, digits: BigInt(`${whole!}${fraction}`), exponent: Number(exponent) - fraction.length };
}

/** `digits × 10^exponent` rounded to an integer, half up (the caller applies the sign, so the rounding is half away from zero). */
function roundScaled(digits: bigint, exponent: number): bigint {
  if (exponent >= 0) {
    return digits * 10n ** BigInt(exponent);
  }
  const divisor = 10n ** BigInt(-exponent);
  const quotient = digits / divisor;
  return (digits % divisor) * 2n >= divisor ? quotient + 1n : quotient;
}

/** A number in whole cents, half away from zero. */
function centsOf(value: number): bigint {
  const { negative, digits, exponent } = decimalOf(value);
  const magnitude = roundScaled(digits, exponent + 2);
  return negative ? -magnitude : magnitude;
}

/** A line in whole cents: the unit price rounded to cents, times the quantity, rounded to cents again. */
function lineCents(price: number, quantity: number): bigint {
  const unit = centsOf(price);
  const factor = decimalOf(quantity);
  const magnitude = roundScaled((unit < 0n ? -unit : unit) * factor.digits, factor.exponent);
  return (unit < 0n) !== factor.negative ? -magnitude : magnitude;
}

/** Whole cents as an amount; `null` when it does not fit in a finite number. */
function amountOf(cents: bigint): number | null {
  const amount = Number(cents) / 100;
  return Number.isFinite(amount) ? amount : null;
}

/**
 * Rounds an amount to two decimals, half away from zero, exactly (it works on the shortest decimal form of the number, never on `value * 100`).
 *
 * @param value A finite number.
 * @returns The rounded amount; `null` when the value is not a finite number or the result does not fit in one. Never a negative zero.
 * @example
 * roundMoney(1.005); // 1.01
 * roundMoney(-2.675); // -2.68
 */
export function roundMoney(value: unknown): number | null {
  return isNumber(value) ? amountOf(centsOf(value)) : null;
}

/** The total of the lines of one product row and its variants in whole cents, or `null` when a line that counts cannot be read. */
function productCents(row: Readonly<Record<string, unknown>>): bigint | null {
  const { price, qt: quantity } = row;
  if (!isNumber(price)) {
    return null;
  }
  let cents = 0n;
  // A product with a negative price is left out, but its variants count.
  if (price >= 0) {
    if (!isNumber(quantity)) {
      return null;
    }
    cents += lineCents(price, quantity);
  }
  for (const variant of Array.isArray(row['variants']) ? (row['variants'] as unknown[]) : []) {
    if (!isRecord(variant) || (variant['type'] !== 'p' && variant['type'] !== 'i' && variant['type'] !== 'm')) {
      continue;
    }
    const unit = variant['price'];
    if (!isNumber(unit)) {
      return null;
    }
    // A removal (`m`) counts only when it has a negative price; an extra (`p`) and an info (`i`) always count.
    if (variant['type'] === 'm' && unit >= 0) {
      continue;
    }
    // The quantity of a variant is its own when it is a number other than zero, else the one of its product (never multiplied by it).
    const own = variant['qt'];
    const used = isNumber(own) && own !== 0 ? own : quantity;
    if (!isNumber(used)) {
      return null;
    }
    cents += lineCents(unit, used);
  }
  return cents;
}

/** What an order declares it comes to. */
export interface DeclaredTotal {
  /** The product rows (objects) of the order, the variants and the rows left out by the rule included in the count. */
  readonly itemsCount: number;
  /** The sum of the lines, rounded to two decimals; `null` when the order has no list of products or a line that counts cannot be read. */
  readonly gross: number | null;
  /** The gross less the discount; `null` as the gross is. */
  readonly total: number | null;
}

/**
 * The total an order declares: the sum of its lines, less its discount.
 *
 * - A product line is `r2(r2(price) × qt)`; a product with a negative price is left out (its variants are not).
 * - A variant line is `r2(r2(price) × q)`, with `q` the quantity of the variant when it is a number other than zero, else the quantity of its product. Extras (`p`) and info (`i`) always count, a removal (`m`) only with a negative price, any other variant never.
 * - The gross is the sum of the lines; the total is the gross less `r2(discountValue)` when `0 < discountValue <= gross`, else the gross.
 * - A list of products that is not a list, or a line that counts with a price or a quantity that is not a finite number, gives `null` for the gross and the total.
 *
 * It is the total the order **declares**: the till may compute another one (a price list discount, products it does not have, a discount recomputed on the whole table).
 *
 * @param products The `products` of the stored order, of any shape.
 * @param discountValue The `discountValue` of the stored order, of any shape (anything that is not a finite number is no discount).
 * @returns The count of the rows, the gross and the total.
 */
export function declaredTotal(products: unknown, discountValue: unknown): DeclaredTotal {
  if (!Array.isArray(products)) {
    return { itemsCount: 0, gross: null, total: null };
  }
  let itemsCount = 0;
  let sum = 0n;
  let readable = true;
  for (const row of products as unknown[]) {
    if (!isRecord(row)) {
      continue;
    }
    itemsCount += 1;
    const cents = readable ? productCents(row) : null;
    if (cents === null) {
      readable = false;
    } else {
      sum += cents;
    }
  }
  const gross = readable ? amountOf(sum) : null;
  if (gross === null) {
    return { itemsCount, gross: null, total: null };
  }
  return { itemsCount, gross, total: isNumber(discountValue) && discountValue > 0 && discountValue <= gross ? amountOf(sum - centsOf(discountValue)) : gross };
}

/**
 * What the payments of an order add up to: the sum of the `amount` of the payments that have a finite number, each rounded to two decimals.
 *
 * @param payments The `payments` of the stored order, of any shape (anything that is not a list adds up to `0`).
 * @returns The sum, `0` when there is nothing to add, `null` when the sum does not fit in a finite number (a total is never invented).
 */
export function paidOf(payments: unknown): number | null {
  let sum = 0n;
  for (const payment of Array.isArray(payments) ? (payments as unknown[]) : []) {
    const amount = isRecord(payment) ? payment['amount'] : undefined;
    sum += isNumber(amount) ? centsOf(amount) : 0n;
  }
  return amountOf(sum);
}
