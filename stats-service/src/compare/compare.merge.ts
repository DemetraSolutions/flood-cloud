import { countDays } from '../semantic/accounting-day.ts';
import { OTHERS } from '../semantic/compile.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import { ZERO, compare, divide, fromValue, roundHalfAwayFromZero, subtract, toNumber } from '../semantic/decimal.ts';
import type { QueryMeta, QueryResult } from '../semantic/execute.ts';

/** One measure on the two sides: the value of A, the value of B, `b - a` and the change in percent. */
export interface Comparison {
  readonly a: number;
  readonly b: number;
  /** `b - a`, exact (decimal arithmetic, never a float subtraction). */
  readonly diff: number;
  /** `(b - a) / a * 100`, exact and rounded to 2 decimals half away from zero; `null` when `a` is 0 (there is no base to compare to). */
  readonly pct: number | null;
}

/**
 * One row of the comparison: the dimension values of the key (the same fields a plain query row has: `<dimension>`, `<dimension>Label`, `<dimension>Hidden`, the
 * texts copied from the lines), the measures on the two sides and where the key was found.
 *
 * With the `day` dimension the row has NO `day` field: it is aligned by day number, so it carries `dayIndex` (1 is the first accounting day of each period),
 * `dayA` and `dayB` (the date of that number in each period, `null` where the period has no such day or the side has no row).
 */
export interface CompareRow {
  readonly [field: string]: unknown;
  /** Every measure of the query on the two sides; a side without the key counts as 0. */
  readonly values: Readonly<Record<string, Comparison>>;
  /** Which sides have a row for the key. */
  readonly presence: 'both' | 'a' | 'b';
  /** Whether this is the `__others__` row of the sides (the keys beyond their limits, compared as one row). */
  readonly others: boolean;
}

/** The comparison of one query. */
export interface CompareResult {
  /** The union of the keys of A and B: the rows of A in their order, then those only B has; by day number when the query has the `day` dimension; `__others__` last. */
  readonly rows: readonly CompareRow[];
  /** Every measure over all the groups of each side (the rows beyond the limits included). */
  readonly totals: Readonly<Record<string, Comparison>>;
  /** Whether each side had more groups than the limit (its rest is in the `__others__` row). */
  readonly truncated: { readonly a: boolean; readonly b: boolean };
}

/**
 * Compares a measure on the two sides on exact decimals. The values of the layer are already rounded to 2 decimals, so their shortest text is their exact
 * value: the difference is exact and the percentage is the exact quotient rounded half away from zero (commercial rounding), never a float division.
 *
 * @param a The value of side A.
 * @param b The value of side B.
 * @returns The two values, `b - a` and the percent change (`null` when `a` is 0).
 */
export function compareValues(a: number, b: number): Comparison {
  const x = fromValue(a);
  const diff = subtract(fromValue(b), x);
  // the percent is `diff * 100 / a`: the factor 100 is a shift of the exponent, so nothing is multiplied as a float
  const pct = compare(x, ZERO) === 0 ? null : toNumber(roundHalfAwayFromZero(divide({ m: diff.m * 100n, e: diff.e }, x), 2));
  return { a, b, diff: toNumber(diff), pct };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Row = Readonly<Record<string, unknown>>;

/** The day number of a row of one side (1 = the first day of its period); anything that is not a day (`__others__`, `null`) stays as it is. */
function dayNumber(value: unknown, meta: QueryMeta): unknown {
  return typeof value === 'string' && DAY.test(value) ? countDays(meta.period.from, value) : value;
}

/** The number of a measure in a row (0 where the side has no row). */
function measureOf(row: Row | undefined, measure: string): number {
  const value = row?.[measure];
  return typeof value === 'number' ? value : 0;
}

/** What the two sides have for one key. */
interface Pair {
  readonly key: readonly unknown[];
  a?: Row;
  b?: Row;
}

/**
 * Compares the results of one query on the two sides: the union of their keys, each measure with both values, the difference and the percent change.
 *
 * @param query The query both sides answered.
 * @param a Result of side A.
 * @param b Result of side B.
 * @param metaA Meta of side A (its first day is day 1 of the `day` dimension).
 * @param metaB Meta of side B.
 * @returns The rows over the union of the keys and the totals.
 */
export function compareResults(query: CompiledQuery, a: QueryResult, b: QueryResult, metaA: QueryMeta, metaB: QueryMeta): CompareResult {
  const dimensions = query.dimensions;
  const dayAt = dimensions.indexOf('day');
  const pairs = new Map<string, Pair>();
  const add = (side: 'a' | 'b', rows: readonly Row[], meta: QueryMeta): void => {
    for (const row of rows) {
      const key = dimensions.map((dimension, position) => (position === dayAt ? dayNumber(row[dimension], meta) : (row[dimension] ?? null)));
      const id = JSON.stringify(key);
      const pair = pairs.get(id) ?? { key };
      pair[side] = row;
      pairs.set(id, pair);
    }
  };
  add('a', a.rows, metaA);
  add('b', b.rows, metaB);

  const isOthers = (pair: Pair): boolean => pair.key[0] === OTHERS;
  const list = [...pairs.values()];
  if (dayAt !== -1) {
    // by day number; a stable sort keeps the order of the sides inside a day
    list.sort((x, y) => (typeof x.key[dayAt] === 'number' ? (x.key[dayAt] as number) : Infinity) - (typeof y.key[dayAt] === 'number' ? (y.key[dayAt] as number) : Infinity) || 0);
  }
  const ordered = [...list.filter((pair) => !isOthers(pair)), ...list.filter(isOthers)];

  const rows = ordered.map((pair): CompareRow => {
    const fields: Record<string, unknown> = {};
    for (const source of [pair.b, pair.a]) {
      for (const [name, value] of Object.entries(source ?? {})) {
        if (!query.measures.includes(name as never) && name !== 'day') {
          fields[name] = value;
        }
      }
    }
    if (dayAt !== -1) {
      fields['dayIndex'] = pair.key[dayAt];
      fields['dayA'] = pair.a === undefined || !DAY.test(String(pair.a['day'])) ? null : pair.a['day'];
      fields['dayB'] = pair.b === undefined || !DAY.test(String(pair.b['day'])) ? null : pair.b['day'];
    }
    const values = Object.fromEntries(query.measures.map((measure) => [measure, compareValues(measureOf(pair.a, measure), measureOf(pair.b, measure))]));
    return { ...fields, values, presence: pair.a === undefined ? 'b' : pair.b === undefined ? 'a' : 'both', others: isOthers(pair) };
  });
  const totals = Object.fromEntries(query.measures.map((measure) => [measure, compareValues(measureOf(a.totals, measure), measureOf(b.totals, measure))]));
  return { rows, totals, truncated: { a: a.truncated, b: b.truncated } };
}
