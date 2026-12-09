import { isForbiddenKey } from './schema.ts';
import type { Schema, ValidationIssue } from './schema.ts';

/** A JSON object whose members are anything JSON. It is never stored or passed to the database as it is: the code that takes it reduces it to an allowlist first. */
export type LooseObject = Readonly<Record<string, unknown>>;

/** The structural limits of an untrusted JSON value. */
export interface LooseJsonLimits {
  /** Deepest nesting of the value, itself included (level 1). */
  readonly depth: number;
  /** Most values (scalars, objects and arrays) in the whole value. */
  readonly nodes: number;
  /** Longest text, in UTF-16 units; no limit when absent. */
  readonly text?: number;
  /** Most elements of a list; no limit when absent. */
  readonly list?: number;
}

/** Why an untrusted JSON value was refused: the `issue` the validator reports (`tooDeep` for `depth`). */
export type LooseJsonProblem = 'depth' | 'tooMany' | 'type' | 'forbiddenKey' | 'format';

/**
 * Walks an untrusted JSON value, counting what it contains, and returns the first limit or rule it breaks (`null` when it breaks none). The rules: JSON types only, finite numbers, well-formed Unicode in texts and in keys, no key that starts with `$`,
 * has a `.`, a NUL character or is a prototype name, at most `limits.depth` levels, `limits.nodes` values and (when given) texts and lists of the declared size. It never reports, and never returns, a received value.
 *
 * @param value The untrusted value.
 * @param depth The level of `value` (1 for the root).
 * @param count The running count of values, shared by every call of one walk.
 * @param limits The structural limits.
 * @returns The first problem found, or `null`.
 */
export function walkJson(value: unknown, depth: number, count: { nodes: number }, limits: LooseJsonLimits): LooseJsonProblem | null {
  count.nodes += 1;
  if (count.nodes > limits.nodes) {
    return 'tooMany';
  }
  if (value === null || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : 'type';
  }
  if (typeof value === 'string') {
    return !value.isWellFormed() ? 'format' : limits.text !== undefined && value.length > limits.text ? 'tooMany' : null;
  }
  if (typeof value !== 'object') {
    return 'type';
  }
  if (depth > limits.depth) {
    return 'depth';
  }
  if (Array.isArray(value)) {
    if (limits.list !== undefined && value.length > limits.list) {
      return 'tooMany';
    }
    for (const element of value) {
      const problem = walkJson(element, depth + 1, count, limits);
      if (problem !== null) {
        return problem;
      }
    }
    return null;
  }
  for (const [key, member] of Object.entries(value)) {
    if (isForbiddenKey(key) || key.includes('\u0000')) {
      return 'forbiddenKey';
    }
    if (!key.isWellFormed()) {
      return 'format';
    }
    const problem = walkJson(member, depth + 1, count, limits);
    if (problem !== null) {
      return problem;
    }
  }
  return null;
}

/**
 * The `issue` a validator reports for a problem of {@link walkJson}.
 *
 * @param problem The problem.
 */
export const looseIssueOf = (problem: LooseJsonProblem): ValidationIssue => (problem === 'depth' ? 'tooDeep' : problem);

/**
 * The schema of an object whose members are anything JSON, within structural limits (see {@link walkJson}). A value that is not an object is a `type` problem; a breach is reported at the path of the object with the problem as the issue
 * (`depth` as `tooDeep`), never with the received value. Nothing of it should reach the database but what the caller keeps by an allowlist.
 *
 * @param limits The structural limits, applied from the object itself (level 1).
 */
export function looseObject(limits: LooseJsonLimits): Schema<LooseObject, false> {
  return Object.freeze({
    optional: false as const,
    parse: ((value, path, context) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return context.report(path, 'type');
      }
      const problem = walkJson(value, 1, { nodes: 0 }, limits);
      return problem === null ? (value as LooseObject) : context.report(path, looseIssueOf(problem));
    }) as Schema<LooseObject, false>['parse'],
  });
}
