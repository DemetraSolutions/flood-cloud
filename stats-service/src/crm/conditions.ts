import { OBJECT_ID_PATTERN } from '../db/names.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { CATALOG_LIMITS, CATALOG_MEASURES, CATALOG_OPERATORS, WINDOW_MIN_MONTHS } from './catalog.ts';
import type { CatalogWindow, MeasureName, MeasureSpec } from './catalog.ts';

/** Where a filter is used: a tag rule (the same result for every reader) or a segment (evaluated on the perimeter of the reader). */
export type FilterMode = 'rule' | 'segment';

/** The value a condition compares with. */
export type ConditionValue = number | boolean | readonly string[];

/** One condition, normalized: only the keys its measure and operator need are present. */
export interface Condition {
  readonly measure: MeasureName;
  readonly operator: string;
  readonly value?: ConditionValue;
  readonly valueTo?: number;
  readonly window?: CatalogWindow;
  /** The product id (`productQuantity`) or the tag id (`tag`). */
  readonly param?: string;
}

/** A group of conditions that all (`all`) or at least one of which (`any`) must hold. */
export interface ConditionGroup {
  readonly match: 'all' | 'any';
  readonly conditions: readonly Condition[];
}

/** A filter: ONE level of groups. */
export interface ConditionFilter {
  readonly match: 'all' | 'any';
  readonly groups: readonly ConditionGroup[];
}

/** What a filter uses, derived from its conditions (never taken from the client). */
export interface FilterTraits {
  /** A measure that needs contact data is used. */
  readonly usesContactData: boolean;
  /** The margin is used. */
  readonly usesMargin: boolean;
  /** The distinct products cited, sorted. */
  readonly productIds: readonly string[];
  /** The distinct tags cited, sorted. */
  readonly tagIds: readonly string[];
  /** The distinct windows used, in the order of the catalog. */
  readonly windows: readonly CatalogWindow[];
  /** Months of profiling window the filter needs to fit (the longest window it uses). */
  readonly minMonths: number;
  /** The status is used. */
  readonly usesStatus: boolean;
  /** One of the days since the first or the last visit is used. */
  readonly usesDays: boolean;
}

/** Whether a value is a plain object. */
export const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Adds an `unknown` issue for every key of an object that is not allowed (the key is cut to 64 characters: the client text is never repeated whole).
 *
 * @param object The object.
 * @param allowed The allowed keys.
 * @param path Path of the object.
 * @param issues Where the issues go.
 */
export function rejectUnknownKeys(object: Record<string, unknown>, allowed: readonly string[], path: string, issues: ErrorDetail[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ field: path === '' ? key.slice(0, 64) : `${path}.${key.slice(0, 64)}`, issue: 'unknown' });
    }
  }
}

const CONDITION_KEYS = ['measure', 'operator', 'value', 'valueTo', 'window', 'param'];

/** Reads a number of the range and the decimals of a measure; the value is normalized to those decimals. */
function readNumber(raw: unknown, spec: MeasureSpec, field: string, issues: ErrorDetail[]): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < (spec.min as number) || raw > (spec.max as number)) {
    issues.push({ field, issue: raw === undefined ? 'required' : 'range' });
    return undefined;
  }
  const scale = 10 ** (spec.decimals as number);
  const scaled = Math.round(raw * scale);
  if (Math.abs(raw * scale - scaled) > 1e-6) {
    issues.push({ field, issue: 'precision' });
    return undefined;
  }
  return scaled / scale;
}

/** Reads the values of an `in` condition: 1 to 20 distinct values of the enum. */
function readValues(raw: unknown, spec: MeasureSpec, field: string, issues: ErrorDetail[]): string[] | undefined {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CATALOG_LIMITS.inValues) {
    issues.push({ field, issue: raw === undefined ? 'required' : 'size' });
    return undefined;
  }
  const found: string[] = [];
  raw.forEach((item: unknown, position) => {
    if (typeof item !== 'string' || !(spec.values as readonly string[]).includes(item)) {
      issues.push({ field: `${field}.${String(position)}`, issue: 'unknown' });
    } else if (found.includes(item)) {
      issues.push({ field: `${field}.${String(position)}`, issue: 'duplicate' });
    } else {
      found.push(item);
    }
  });
  return found.sort();
}

/** Reads the value and the second value of a condition by the kind of the measure. */
function readValue(raw: Record<string, unknown>, spec: MeasureSpec, operator: string, path: string, issues: ErrorDetail[]): Pick<Condition, 'value' | 'valueTo'> {
  const between = spec.kind === 'number' && operator === 'between';
  if (!between && raw['valueTo'] !== undefined) {
    issues.push({ field: `${path}.valueTo`, issue: 'unknown' });
  }
  if (spec.kind === 'tag') {
    if (raw['value'] !== undefined) {
      issues.push({ field: `${path}.value`, issue: 'unknown' });
    }
    return {};
  }
  if (spec.kind === 'enum') {
    const values = readValues(raw['value'], spec, `${path}.value`, issues);
    return values === undefined ? {} : { value: values };
  }
  if (spec.kind === 'boolean') {
    if (typeof raw['value'] !== 'boolean') {
      issues.push({ field: `${path}.value`, issue: raw['value'] === undefined ? 'required' : 'type' });
      return {};
    }
    return { value: raw['value'] };
  }
  const value = readNumber(raw['value'], spec, `${path}.value`, issues);
  if (!between) {
    return value === undefined ? {} : { value };
  }
  const valueTo = readNumber(raw['valueTo'], spec, `${path}.valueTo`, issues);
  if (value !== undefined && valueTo !== undefined && value > valueTo) {
    issues.push({ field: `${path}.valueTo`, issue: 'beforeValue' });
  }
  return { ...(value === undefined ? {} : { value }), ...(valueTo === undefined ? {} : { valueTo }) };
}

/** Reads one condition: the measure and the operator from the catalog, the window and the parameter only where the measure has them. */
function parseCondition(raw: unknown, mode: FilterMode, path: string, issues: ErrorDetail[]): Condition | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, CONDITION_KEYS, path, issues);
  const { measure } = raw;
  if (typeof measure !== 'string' || !Object.hasOwn(CATALOG_MEASURES, measure)) {
    issues.push({ field: `${path}.measure`, issue: measure === undefined ? 'required' : 'unknown' });
    return undefined;
  }
  const spec: MeasureSpec = CATALOG_MEASURES[measure as MeasureName];
  if (!(mode === 'rule' ? spec.rule : spec.segment)) {
    issues.push({ field: `${path}.measure`, issue: 'forbidden' });
  }
  const { operator } = raw;
  if (typeof operator !== 'string' || !(CATALOG_OPERATORS[spec.kind] as readonly string[]).includes(operator)) {
    issues.push({ field: `${path}.operator`, issue: operator === undefined ? 'required' : 'unknown' });
    return undefined;
  }
  let window: CatalogWindow | undefined;
  if (spec.windows.length === 0) {
    if (raw['window'] !== undefined) {
      issues.push({ field: `${path}.window`, issue: 'unknown' });
    }
  } else if (typeof raw['window'] !== 'string' || !(spec.windows as readonly string[]).includes(raw['window'])) {
    issues.push({ field: `${path}.window`, issue: raw['window'] === undefined ? 'required' : 'unknown' });
  } else {
    window = raw['window'] as CatalogWindow;
  }
  let param: string | undefined;
  if (spec.param === null) {
    if (raw['param'] !== undefined) {
      issues.push({ field: `${path}.param`, issue: 'unknown' });
    }
  } else if (typeof raw['param'] !== 'string' || !OBJECT_ID_PATTERN.test(raw['param'])) {
    issues.push({ field: `${path}.param`, issue: raw['param'] === undefined ? 'required' : 'format' });
  } else {
    param = raw['param'];
  }
  const values = readValue(raw, spec, operator, path, issues);
  if (issues.length > before) {
    return undefined;
  }
  return { measure: measure as MeasureName, operator, ...values, ...(window === undefined ? {} : { window }), ...(param === undefined ? {} : { param }) };
}

/** Reads a `match`. */
function readMatch(raw: unknown, field: string, issues: ErrorDetail[]): 'all' | 'any' {
  if (raw !== 'all' && raw !== 'any') {
    issues.push({ field, issue: raw === undefined ? 'required' : 'unknown' });
    return 'all';
  }
  return raw;
}

/**
 * Validates and normalizes a filter of conditions by allowlist: ONE level of groups, at most 5 groups and 20 conditions in all, every measure, operator, window and enum value from the closed
 * catalog, numbers finite and inside the range of their measure, the values of an `in` sorted, the keys a condition does not need dropped; an unknown key is refused. A rule cannot use a
 * measure that is segment-only (RFM, margin, tag). Issues name the path and a code, never the value sent.
 *
 * @param raw The filter as sent.
 * @param mode Whether the filter is a rule or a segment.
 * @param path Path of the filter, for the issues.
 * @param issues Where the issues go.
 * @returns The normalized filter, or `undefined` when an issue was found.
 */
export function parseFilter(raw: unknown, mode: FilterMode, path: string, issues: ErrorDetail[]): ConditionFilter | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, ['match', 'groups'], path, issues);
  const match = readMatch(raw['match'], `${path}.match`, issues);
  const rawGroups = raw['groups'];
  if (!Array.isArray(rawGroups) || rawGroups.length < 1 || rawGroups.length > CATALOG_LIMITS.groups) {
    issues.push({ field: `${path}.groups`, issue: Array.isArray(rawGroups) ? 'size' : rawGroups === undefined ? 'required' : 'type' });
    return undefined;
  }
  const groups: ConditionGroup[] = [];
  let total = 0;
  rawGroups.forEach((rawGroup: unknown, index) => {
    const groupPath = `${path}.groups.${String(index)}`;
    if (!isPlainObject(rawGroup)) {
      issues.push({ field: groupPath, issue: 'type' });
      return;
    }
    rejectUnknownKeys(rawGroup, ['match', 'conditions'], groupPath, issues);
    const groupMatch = readMatch(rawGroup['match'], `${groupPath}.match`, issues);
    const list = rawGroup['conditions'];
    if (!Array.isArray(list) || list.length < 1 || list.length > CATALOG_LIMITS.conditions) {
      issues.push({ field: `${groupPath}.conditions`, issue: Array.isArray(list) ? 'size' : list === undefined ? 'required' : 'type' });
      return;
    }
    total += list.length;
    if (total > CATALOG_LIMITS.conditions) {
      // the conditions of the groups are not looked at: the filter is too big
      issues.push({ field: `${groupPath}.conditions`, issue: 'tooMany' });
      return;
    }
    const conditions: Condition[] = [];
    list.forEach((item: unknown, position) => {
      const condition = parseCondition(item, mode, `${groupPath}.conditions.${String(position)}`, issues);
      if (condition !== undefined) {
        conditions.push(condition);
      }
    });
    groups.push({ match: groupMatch, conditions });
  });
  return issues.length > before ? undefined : { match, groups };
}

/**
 * What a filter uses, from its conditions.
 *
 * @param filter A normalized filter.
 * @returns The traits.
 */
export function traitsOf(filter: ConditionFilter): FilterTraits {
  const products = new Set<string>();
  const tags = new Set<string>();
  const windows = new Set<CatalogWindow>();
  let usesContactData = false;
  let usesMargin = false;
  let usesStatus = false;
  let usesDays = false;
  for (const group of filter.groups) {
    for (const condition of group.conditions) {
      const spec: MeasureSpec = CATALOG_MEASURES[condition.measure];
      usesContactData ||= spec.contact;
      usesMargin ||= spec.margin;
      usesStatus ||= condition.measure === 'status';
      usesDays ||= condition.measure === 'daysSinceLastVisit' || condition.measure === 'daysSinceFirstVisit';
      if (condition.window !== undefined) {
        windows.add(condition.window);
      }
      if (spec.param === 'productId') {
        products.add(condition.param as string);
      } else if (spec.param === 'tagId') {
        tags.add(condition.param as string);
      }
    }
  }
  const ordered = (['30d', '90d', 'window'] as const).filter((window) => windows.has(window));
  return { usesContactData, usesMargin, productIds: [...products].sort(), tagIds: [...tags].sort(), windows: ordered, minMonths: Math.max(1, ...ordered.map((window) => WINDOW_MIN_MONTHS[window])), usesStatus, usesDays };
}
