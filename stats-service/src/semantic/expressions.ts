import type { Document } from 'mongodb';

/** A MongoDB aggregation expression: a field path, a literal, an operator document or a list of those. */
export type Expr = string | number | boolean | null | Document | readonly Expr[];

/** BSON types the aggregations add up as numbers (a text, a `NaN` or a missing value count as `0`). */
const NUMERIC_TYPES = ['double', 'int', 'long'] as const;

/**
 * Expression that keeps a finite number and gives `0` for anything else (the legacy stores a `NaN` or a text when a value was missing).
 *
 * @param expr The value to read.
 * @returns The expression.
 */
export function finite(expr: Expr): Document {
  return {
    $let: {
      vars: { v: expr },
      in: { $cond: [{ $and: [{ $in: [{ $type: '$$v' }, [...NUMERIC_TYPES]] }, { $gt: ['$$v', -Infinity] }, { $lt: ['$$v', Infinity] }] }, '$$v', 0] },
    },
  };
}

/**
 * Expression that keeps a finite number and gives `null` for anything else (a cost that the line does not carry).
 *
 * @param expr The value to read.
 * @returns The expression.
 */
export function finiteOrNull(expr: Expr): Document {
  return {
    $let: {
      vars: { v: expr },
      in: { $cond: [{ $and: [{ $in: [{ $type: '$$v' }, [...NUMERIC_TYPES]] }, { $gt: ['$$v', -Infinity] }, { $lt: ['$$v', Infinity] }] }, '$$v', null] },
    },
  };
}

/**
 * Expression that reads any scalar as text (ids stored as `ObjectId` or as text compare equal), `null` for a missing value or an object.
 *
 * @param expr The value to read.
 * @returns The expression.
 */
export function text(expr: Expr): Document {
  return { $convert: { input: expr, to: 'string', onError: null, onNull: null } };
}

/**
 * Safe division: `0` when the denominator is `0`.
 *
 * @param numerator The numerator expression.
 * @param denominator The denominator expression.
 * @returns The expression.
 */
export function divide(numerator: Expr, denominator: Expr): Document {
  return { $cond: [{ $eq: [denominator, 0] }, 0, { $divide: [numerator, denominator] }] };
}

/**
 * Rounds to two decimals, the precision of every amount.
 *
 * @param expr The value.
 * @returns The expression.
 */
export function round2(expr: Expr): Document {
  return { $round: [expr, 2] };
}

/**
 * Sequential `$let`: each variable can read the previous ones (a single `$let` evaluates its variables independently).
 *
 * @param variables Name and expression, in order.
 * @param body The expression that uses them as `$$name`.
 * @returns The nested expression.
 */
export function lets(variables: ReadonlyArray<readonly [string, Expr]>, body: Expr): Expr {
  return variables.reduceRight<Expr>((inner, [name, value]) => ({ $let: { vars: { [name]: value }, in: inner } }), body);
}

/**
 * Expression that picks a name from a copy stored in a document: a text as it is, a localized object (`{ it: 'Pizza' }`)
 * in the language asked for, else its first text. `null` for anything else.
 *
 * @param expr The stored value.
 * @param lang Two-letter language, already validated by the token (so it is safe as a field name).
 * @returns The expression.
 */
export function localizedText(expr: Expr, lang: string): Document {
  const picked: Document = {
    $switch: {
      branches: [
        { case: { $eq: [{ $type: '$$n' }, 'string'] }, then: '$$n' },
        {
          case: { $eq: [{ $type: '$$n' }, 'object'] },
          then: { $ifNull: [{ $getField: { field: lang, input: '$$n' } }, { $arrayElemAt: [{ $map: { input: { $objectToArray: '$$n' }, as: 'e', in: '$$e.v' } }, 0] }] },
        },
      ],
      default: null,
    },
  };
  return { $let: { vars: { n: expr }, in: { $let: { vars: { s: picked }, in: { $cond: [{ $eq: [{ $type: '$$s' }, 'string'] }, '$$s', null] } } } } };
}

/** The legacy format of an encrypted personal text (`<ciphertext hex>$<iv hex>`), which is never shown (the key is not ours). */
export const ENCRYPTED_TEXT_PATTERN = '^([0-9a-f]{32})+\\$[0-9a-f]{32}$';

/**
 * Expression that reads a stored personal text in clear: trimmed, `null` when it is missing, empty, not a text or encrypted.
 *
 * @param expr The stored value.
 * @returns The expression.
 */
export function clearText(expr: Expr): Document {
  return {
    $let: {
      vars: { t: { $convert: { input: expr, to: 'string', onError: null, onNull: null } } },
      in: {
        $let: {
          vars: { c: { $cond: [{ $eq: ['$$t', null] }, null, { $trim: { input: '$$t' } }] } },
          in: { $cond: [{ $or: [{ $eq: ['$$c', null] }, { $eq: ['$$c', ''] }, { $regexMatch: { input: '$$c', regex: ENCRYPTED_TEXT_PATTERN } }] }, null, '$$c'] },
        },
      },
    },
  };
}
