/**
 * VAT amounts of the report "receipts and invoices" (step DOC11a): every amount is an integer number of cents and every line is keyed by the rate or by the nature **as stored** (a closure stores `value` and `natura` per line), never guessed from the tax and the taxable.
 *
 * @module
 */

/** One line of VAT: the stored rate (percent, `null` when the closure stores none), the nature of an exempt operation (`N4`, `N6`, `N7`…, `null` for a taxed one) and the amounts in cents. */
export interface VatLine {
  readonly rate: number | null;
  readonly nature: string | null;
  readonly taxableCents: number;
  readonly taxCents: number;
}

/** The lines of VAT of a closure, a Z group or a day, by {@link vatKey}. */
export type VatMap = Map<string, VatLine>;

/** The key of the unknown rate (no rate and no nature stored). */
export const UNKNOWN_VAT_KEY = 'rate:?';

/**
 * The key of a line of VAT: the nature when there is one (`nature:N6`), else the rate (`rate:22`), else the unknown rate. `N6` and `N7` are different keys.
 *
 * @param rate The stored rate.
 * @param nature The stored nature, `null` when none.
 */
export function vatKey(rate: number | null, nature: string | null): string {
  if (nature !== null) {
    return `nature:${nature}`;
  }
  return rate === null ? UNKNOWN_VAT_KEY : `rate:${String(rate)}`;
}

/**
 * Splits an amount that includes the tax into taxable and tax: the taxable is the gross divided by `1 + rate` rounded to the cent and the tax is the rest, so the two always add up to the gross. A line with a nature, with a rate of 0 or with no rate has no tax.
 *
 * @param grossCents The amount with the tax, in cents.
 * @param rate The rate in percent, `null` when the line has none.
 */
export function splitGross(grossCents: number, rate: number | null): { readonly taxableCents: number; readonly taxCents: number } {
  if (rate === null || rate <= 0) {
    return { taxableCents: grossCents, taxCents: 0 };
  }
  const taxableCents = Math.round((grossCents * 100) / (100 + rate));
  return { taxableCents, taxCents: grossCents - taxableCents };
}

/**
 * Adds to a map the amounts of a line (a key seen before is summed).
 *
 * @param map The map to change.
 * @param line The line to add.
 */
export function addVat(map: VatMap, line: VatLine): void {
  const key = vatKey(line.rate, line.nature);
  const known = map.get(key);
  map.set(key, known === undefined ? line : { rate: known.rate, nature: known.nature, taxableCents: known.taxableCents + line.taxableCents, taxCents: known.taxCents + line.taxCents });
}

/**
 * Adds a line of VAT given as an amount with the tax (the gross), split into taxable and tax.
 *
 * @param map The map to change.
 * @param rate The rate.
 * @param nature The nature.
 * @param grossCents The gross in cents.
 */
export function addGross(map: VatMap, rate: number | null, nature: string | null, grossCents: number): void {
  addVat(map, { rate, nature, ...splitGross(grossCents, rate) });
}

/** What a map of lines adds up to, taxable and tax together, in cents. */
export function vatTotal(map: ReadonlyMap<string, VatLine>): number {
  let total = 0;
  for (const line of map.values()) {
    total += line.taxableCents + line.taxCents;
  }
  return total;
}

/**
 * The lines of the sales minus those of the cancellations and of the refunds, key by key (a key that is only in the second or the third is negative). Lines that come out at zero are left out.
 *
 * @param sold The lines of the sales (gross of the cancellations and the refunds, as the closure stores them).
 * @param canceled The lines of the cancelled receipts.
 * @param refunded The lines of the refunds.
 */
export function netVat(sold: ReadonlyMap<string, VatLine>, canceled: ReadonlyMap<string, VatLine>, refunded: ReadonlyMap<string, VatLine>): VatLine[] {
  const net: VatMap = new Map();
  for (const line of sold.values()) {
    addVat(net, line);
  }
  for (const map of [canceled, refunded]) {
    for (const line of map.values()) {
      addVat(net, { rate: line.rate, nature: line.nature, taxableCents: -line.taxableCents, taxCents: -line.taxCents });
    }
  }
  return [...net.values()].filter((line) => line.taxableCents !== 0 || line.taxCents !== 0).sort(compareVat);
}

/** The order of the columns: the rates from the highest, then the natures by name, then the unknown rate. */
export function compareVat(a: Pick<VatLine, 'rate' | 'nature'>, b: Pick<VatLine, 'rate' | 'nature'>): number {
  const rank = (line: Pick<VatLine, 'rate' | 'nature'>): number => (line.nature !== null ? 1 : line.rate === null ? 2 : 0);
  if (rank(a) !== rank(b)) {
    return rank(a) - rank(b);
  }
  if (a.nature !== null && b.nature !== null) {
    return a.nature < b.nature ? -1 : a.nature > b.nature ? 1 : 0;
  }
  return (b.rate ?? 0) - (a.rate ?? 0);
}

/**
 * Sums lists of lines key by key (the totals of a place, of the report).
 *
 * @param lists The lists to sum.
 * @returns The lines in the order of {@link compareVat}, those at zero left out.
 */
export function sumVat(lists: readonly (readonly VatLine[])[]): VatLine[] {
  const sum: VatMap = new Map();
  for (const list of lists) {
    for (const line of list) {
      addVat(sum, line);
    }
  }
  return [...sum.values()].filter((line) => line.taxableCents !== 0 || line.taxCents !== 0).sort(compareVat);
}
