import { Comparison } from '../app/features/stats/compare/compare-views';

/**
 * A comparison of two values as the server returns it, for the tests of the Confronto page: B − A and the percentage over A
 * (null when A is 0), rounded to two decimals.
 *
 * @param a Value of side A.
 * @param b Value of side B.
 */
export const cmp = (a: number, b: number): Comparison => ({
  a,
  b,
  diff: b - a,
  pct: a === 0 ? null : Math.round(((b - a) / a) * 10000) / 100,
});
