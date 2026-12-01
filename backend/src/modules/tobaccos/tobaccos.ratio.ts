/** What the conversion ratio of a product of the price list is worked out from; every value may be absent (`null`, `undefined`) or not a number, and then it counts as absent. */
export interface RatioInput {
  /** Minimum lot, in kilograms. */
  readonly minLotKg?: unknown;
  /** Packs in one lot. */
  readonly packsPerLot?: unknown;
  /** Weight of one piece, in kilograms. */
  readonly unitWeight?: unknown;
  /** Price per kilogram. */
  readonly priceKg?: unknown;
  /** Price of one pack. */
  readonly price?: unknown;
}

/** A value that is a finite number, `null` for anything else. */
const finiteOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * The number of pieces in one kilogram of a product of the national price list (the ratio between the unit it is loaded in, kilograms, and the one it is sold in, pieces). The rule is the one of the legacy platform:
 * the lot (`packsPerLot / minLotKg`) when the minimum lot is above zero and the packs per lot are a whole number from 1; else the weight of the piece (`1 / unitWeight`) when it is above zero; else the price per
 * kilogram over the price of the pack (`priceKg / price`) when both are above zero; a result that is not finite, or not above zero once rounded to six decimals, is `1`.
 *
 * @param input The values of the product, each of them possibly absent or not a number.
 * @returns The ratio: a finite number above zero, with at most six decimals.
 */
export function conversionRatioOf(input: RatioInput): number {
  const minLotKg = finiteOf(input.minLotKg);
  const packsPerLot = finiteOf(input.packsPerLot);
  const unitWeight = finiteOf(input.unitWeight);
  const priceKg = finiteOf(input.priceKg);
  const price = finiteOf(input.price);
  let ratio: number;
  if (minLotKg !== null && minLotKg > 0 && packsPerLot !== null && Number.isInteger(packsPerLot) && packsPerLot >= 1) {
    ratio = packsPerLot / minLotKg;
  } else if (unitWeight !== null && unitWeight > 0) {
    ratio = 1 / unitWeight;
  } else if (priceKg !== null && priceKg > 0 && price !== null && price > 0) {
    ratio = priceKg / price;
  } else {
    ratio = 1;
  }
  const rounded = Number(ratio.toFixed(6));
  // A tiny ratio rounds to zero: it is as unusable as one that is not above zero from the start.
  return Number.isFinite(ratio) && rounded > 0 ? rounded : 1;
}
