import type { ErrorDetail } from '../../shared/http/errors.ts';
import { CRM_CATALOG, windowFits } from './crm.catalog.ts';
import type { CrmMeasure, CrmMeasureId, CrmWindow } from './crm.catalog.ts';

/** The id of an object (a product, a tag, a place, a customer): 24 lowercase hexadecimal characters. */
export const CRM_ID = /^[0-9a-f]{24}$/;

/** How the conditions of a group, or the groups of a filter, are joined. */
export type CrmMatch = 'all' | 'any';

/** One condition, in the normal form the backend stores and sends: the keys that do not apply are absent. */
export interface CrmCondition {
  readonly measure: CrmMeasureId;
  readonly operator: string;
  /** A number, a yes or no, or the sorted values of an `in`; absent for a condition on a tag. */
  readonly value?: number | boolean | readonly string[];
  /** The upper end of a `between`. */
  readonly valueTo?: number;
  readonly window?: CrmWindow;
  /** The id of the product of a quantity or of the tag of a condition on tags. */
  readonly param?: string;
}

/** A group of conditions. */
export interface CrmGroup {
  readonly match: CrmMatch;
  readonly conditions: readonly CrmCondition[];
}

/** The filter of a rule or of a segment: ONE level of groups, never deeper. */
export interface CrmFilter {
  readonly match: CrmMatch;
  readonly groups: readonly CrmGroup[];
}

/** An id a filter refers to, with the path of the condition that carries it (for the error of an id that does not exist). */
export interface CrmReference {
  readonly path: string;
  readonly id: string;
}

/** A filter that passed the checks, normalized, with what the services need to know about it. */
export interface CheckedFilter {
  readonly filter: CrmFilter;
  /** Whether a condition uses a fact derived from the data of the contact. */
  readonly usesContactData: boolean;
  /** Whether a condition uses the margin. */
  readonly usesMargin: boolean;
  /** The products the conditions name, distinct, with the path of each. */
  readonly products: readonly CrmReference[];
  /** The tags the conditions name, distinct, with the path of each. */
  readonly tags: readonly CrmReference[];
}

/** What {@link checkFilter} says: the normalized filter, or the problems (never a value). */
export type FilterCheck = { readonly ok: true; readonly checked: CheckedFilter } | { readonly ok: false; readonly issues: readonly ErrorDetail[] };

/** Most problems reported for one filter. */
const MAX_ISSUES = 50;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: Record<string, unknown>, key: string): unknown => (Object.hasOwn(object, key) ? object[key] : undefined);
const measureOf = (id: CrmMeasureId): CrmMeasure => CRM_CATALOG.measures[id];
const isMeasureId = (value: unknown): value is CrmMeasureId => typeof value === 'string' && Object.hasOwn(CRM_CATALOG.measures, value);
const MATCHES: readonly string[] = ['all', 'any'];

/** Whether a number has at most `decimals` decimal places, exactly. */
const hasDecimals = (value: number, decimals: number): boolean => Number(value.toFixed(decimals)) === value;

/**
 * Checks and normalizes the filter of a rule (`mode` `rule`: the measures the catalog allows in a rule) or of a segment (`mode` `segment`: every measure). The filter is data from a client: every key, measure, operator, window and value is checked
 * against the closed catalog (no unknown key, a finite number inside its range and decimals, an `in` of at most 20 distinct values of the list, a `between` whose upper end is not below its lower end, an id of 24 hexadecimal characters), the shape is exactly one level of
 * groups (at most 5) and 20 conditions in all, and a window longer than the profiling window of the group is refused. The result is normalized (the keys that do not apply are dropped, the values of an `in` sorted), so the same condition always has the same form.
 * Nothing here looks the database up: the ids of products and tags that the filter names come back as references, which the service checks against the group.
 *
 * @param raw The filter as the client sent it.
 * @param mode `rule` or `segment`.
 * @param path The path of the filter in the body, for the problems (`rule.filter`, `filter`).
 * @param profilingMonths The profiling window of the group, in months: a window longer than it is refused.
 * @returns The normalized filter with its flags and references, or the problems (path and code, never a value).
 */
export function checkFilter(raw: unknown, mode: 'rule' | 'segment', path: string, profilingMonths: number): FilterCheck {
  const issues: ErrorDetail[] = [];
  const report = (field: string, issue: string): void => {
    if (issues.length < MAX_ISSUES) {
      issues.push({ field, issue });
    }
  };
  const unknownKeys = (object: Record<string, unknown>, allowed: readonly string[], where: string): void => {
    for (const key of Object.keys(object)) {
      if (!allowed.includes(key)) {
        report(`${where}.${key.slice(0, 40)}`, 'unknown');
      }
    }
  };
  const products: CrmReference[] = [];
  const tags: CrmReference[] = [];
  let usesContactData = false;
  let usesMargin = false;

  /** The number of a condition: finite, inside the range of the measure, with its decimals. */
  const numberOf = (value: unknown, measure: CrmMeasure, where: string): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      report(where, value === undefined ? 'required' : 'type');
      return null;
    }
    if (value < (measure.min as number) || value > (measure.max as number)) {
      report(where, value < (measure.min as number) ? 'minimum' : 'maximum');
      return null;
    }
    if (!hasDecimals(value, measure.decimals as number)) {
      report(where, 'incorrect');
      return null;
    }
    return value + 0;
  };

  /** One condition. */
  const conditionOf = (input: unknown, where: string): CrmCondition | null => {
    if (!isRecord(input)) {
      report(where, 'type');
      return null;
    }
    unknownKeys(input, ['measure', 'operator', 'value', 'valueTo', 'window', 'param'], where);
    const measureId = own(input, 'measure');
    if (measureId === undefined || !isMeasureId(measureId)) {
      report(`${where}.measure`, measureId === undefined ? 'required' : typeof measureId === 'string' ? 'enum' : 'type');
      return null;
    }
    const measure = measureOf(measureId);
    if (mode === 'rule' && !measure.ruleAllowed) {
      report(`${where}.measure`, 'notAllowed');
      return null;
    }
    const before = issues.length;
    const operator = own(input, 'operator');
    const operators: readonly string[] = CRM_CATALOG.operators[measure.kind];
    if (typeof operator !== 'string' || !operators.includes(operator)) {
      report(`${where}.operator`, operator === undefined ? 'required' : typeof operator === 'string' ? 'enum' : 'type');
    }
    let value: CrmCondition['value'];
    let valueTo: number | undefined;
    let window: CrmWindow | undefined;
    let param: string | undefined;
    if (measure.kind === 'number') {
      const low = numberOf(own(input, 'value'), measure, `${where}.value`);
      value = low ?? undefined;
      if (operator === 'between') {
        const high = numberOf(own(input, 'valueTo'), measure, `${where}.valueTo`);
        if (low !== null && high !== null && high < low) {
          report(`${where}.valueTo`, 'incorrect');
        }
        valueTo = high ?? undefined;
      } else if (own(input, 'valueTo') !== undefined) {
        report(`${where}.valueTo`, 'notAllowed');
      }
    } else if (measure.kind === 'enum') {
      const values = own(input, 'value');
      const allowed = measure.values as readonly string[];
      if (!Array.isArray(values)) {
        report(`${where}.value`, values === undefined ? 'required' : 'type');
      } else if (values.length < 1 || values.length > CRM_CATALOG.limits.inValues) {
        report(`${where}.value`, values.length < 1 ? 'required' : 'tooMany');
      } else if (!values.every((item: unknown) => typeof item === 'string' && allowed.includes(item))) {
        report(`${where}.value`, 'enum');
      } else if (new Set(values).size !== values.length) {
        report(`${where}.value`, 'incorrect');
      } else {
        value = [...(values as string[])].sort();
      }
      if (own(input, 'valueTo') !== undefined) {
        report(`${where}.valueTo`, 'notAllowed');
      }
    } else if (measure.kind === 'boolean') {
      const flag = own(input, 'value');
      if (typeof flag !== 'boolean') {
        report(`${where}.value`, flag === undefined ? 'required' : 'type');
      } else {
        value = flag;
      }
      if (own(input, 'valueTo') !== undefined) {
        report(`${where}.valueTo`, 'notAllowed');
      }
    } else {
      for (const key of ['value', 'valueTo']) {
        if (own(input, key) !== undefined) {
          report(`${where}.${key}`, 'notAllowed');
        }
      }
    }
    const windowInput = own(input, 'window');
    if (measure.windows.length > 0) {
      if (typeof windowInput !== 'string' || !(measure.windows as readonly string[]).includes(windowInput)) {
        report(`${where}.window`, windowInput === undefined ? 'required' : typeof windowInput === 'string' ? 'enum' : 'type');
      } else if (!windowFits(windowInput as CrmWindow, profilingMonths)) {
        // A window longer than the profiling window of the group is refused, never clamped.
        report(`${where}.window`, 'notAllowed');
      } else {
        window = windowInput as CrmWindow;
      }
    } else if (windowInput !== undefined) {
      report(`${where}.window`, 'notAllowed');
    }
    const paramInput = own(input, 'param');
    if (measure.param !== null) {
      if (typeof paramInput !== 'string' || !CRM_ID.test(paramInput)) {
        report(`${where}.param`, paramInput === undefined ? 'required' : 'format');
      } else {
        param = paramInput;
        (measure.param === 'productId' ? products : tags).push({ path: `${where}.param`, id: paramInput });
      }
    } else if (paramInput !== undefined) {
      report(`${where}.param`, 'notAllowed');
    }
    if (issues.length > before) {
      return null;
    }
    usesContactData ||= measure.contact;
    usesMargin ||= measure.margin;
    return {
      measure: measureId,
      operator: operator as string,
      ...(value === undefined ? {} : { value }),
      ...(valueTo === undefined ? {} : { valueTo }),
      ...(window === undefined ? {} : { window }),
      ...(param === undefined ? {} : { param }),
    };
  };

  const matchOf = (input: Record<string, unknown>, where: string): CrmMatch | null => {
    const match = own(input, 'match');
    if (typeof match !== 'string' || !MATCHES.includes(match)) {
      report(`${where}.match`, match === undefined ? 'required' : typeof match === 'string' ? 'enum' : 'type');
      return null;
    }
    return match as CrmMatch;
  };

  /** The filter, checked as a whole (the totals of conditions and groups are counted as the shape is walked). */
  const run = (): CrmFilter | null => {
    if (!isRecord(raw)) {
      report(path, raw === undefined ? 'required' : 'type');
      return null;
    }
    unknownKeys(raw, ['match', 'groups'], path);
    const match = matchOf(raw, path);
    const groupsInput = own(raw, 'groups');
    if (!Array.isArray(groupsInput)) {
      report(`${path}.groups`, groupsInput === undefined ? 'required' : 'type');
      return null;
    }
    if (groupsInput.length < 1 || groupsInput.length > CRM_CATALOG.limits.groups) {
      report(`${path}.groups`, groupsInput.length < 1 ? 'required' : 'tooMany');
      return null;
    }
    let total = 0;
    let overTotal = false;
    const groups: CrmGroup[] = [];
    let valid = match !== null;
    groupsInput.forEach((groupInput: unknown, index: number) => {
      const where = `${path}.groups[${String(index)}]`;
      if (!isRecord(groupInput)) {
        report(where, 'type');
        valid = false;
        return;
      }
      unknownKeys(groupInput, ['match', 'conditions'], where);
      const groupMatch = matchOf(groupInput, where);
      const conditionsInput = own(groupInput, 'conditions');
      if (!Array.isArray(conditionsInput)) {
        report(`${where}.conditions`, conditionsInput === undefined ? 'required' : 'type');
        valid = false;
        return;
      }
      if (conditionsInput.length < 1) {
        report(`${where}.conditions`, 'required');
        valid = false;
        return;
      }
      total += conditionsInput.length;
      if (total > CRM_CATALOG.limits.conditions) {
        // The group that goes over the total is reported once, and its conditions are not looked at.
        if (!overTotal) {
          report(`${where}.conditions`, 'tooMany');
        }
        overTotal = true;
        valid = false;
        return;
      }
      const conditions = conditionsInput.map((condition: unknown, at: number) => conditionOf(condition, `${where}.conditions[${String(at)}]`));
      if (groupMatch === null || conditions.includes(null)) {
        valid = false;
        return;
      }
      groups.push({ match: groupMatch, conditions: conditions as CrmCondition[] });
    });
    return valid ? { match: match as CrmMatch, groups } : null;
  };

  const filter = run();
  if (filter === null || issues.length > 0) {
    return { ok: false, issues };
  }
  const distinct = (references: readonly CrmReference[]): CrmReference[] => references.filter((reference, index) => references.findIndex((other) => other.id === reference.id) === index);
  return { ok: true, checked: { filter, usesContactData, usesMargin, products: distinct(products), tags: distinct(tags) } };
}

/** What a stored filter uses, derived again from the catalog (never trusted from a stored flag alone). */
export interface FilterTraits {
  readonly usesContactData: boolean;
  readonly usesMargin: boolean;
  /** The ids of the tags the conditions cite (distinct). */
  readonly tagIds: readonly string[];
  /** The ids of the products the conditions cite (distinct). */
  readonly productIds: readonly string[];
}

/**
 * What a filter that already passed {@link checkFilter} uses: contact-derived facts, the margin and the tags it cites.
 *
 * @param filter A normalized filter.
 */
export function traitsOf(filter: CrmFilter): FilterTraits {
  const conditions = filter.groups.flatMap((group) => group.conditions);
  const tagIds = conditions.flatMap((condition) => (condition.measure === 'tag' && condition.param !== undefined ? [condition.param] : []));
  const productIds = conditions.flatMap((condition) => (condition.measure === 'productQuantity' && condition.param !== undefined ? [condition.param] : []));
  return {
    usesContactData: conditions.some((condition) => measureOf(condition.measure).contact),
    usesMargin: conditions.some((condition) => measureOf(condition.measure).margin),
    tagIds: [...new Set(tagIds)],
    productIds: [...new Set(productIds)],
  };
}
