import {
  CatalogMeasure,
  CrmCondition,
  CrmFilter,
  CrmMatch,
  CrmWindow,
  RuleCatalog,
} from './crm-definitions.types';

/** What a filter is written for: a rule of an automatic tag, or a saved segment. */
export type FilterMode = 'rule' | 'segment';

/** One condition as the user is editing it: every value is the text of a control. */
export interface ConditionDraft {
  measure: string;
  operator: string;
  /** The number of a numeric condition (text, as typed). */
  value: string;
  /** The upper end of a `between` (text, as typed). */
  valueTo: string;
  /** The values of an `in`. */
  values: string[];
  /** The answer of a yes or no condition. */
  flag: 'yes' | 'no';
  window: string;
  /** The product or the tag a condition names. */
  param: string;
}

/** A group of conditions as the user is editing it. */
export interface GroupDraft {
  match: CrmMatch;
  conditions: ConditionDraft[];
}

/** A filter as the user is editing it: one level of groups. */
export interface FilterDraft {
  match: CrmMatch;
  groups: GroupDraft[];
}

/** The problems of a draft by path (`groups[0].conditions[1].value`), as issue codes. */
export type DraftIssues = Readonly<Record<string, string>>;

const NUMBER = /^-?\d{1,15}([.,]\d+)?$/;

/** The path of a field of a condition, as the server writes it (relative to the filter). */
export function conditionPath(group: number, condition: number, field = ''): string {
  const base = `groups[${String(group)}].conditions[${String(condition)}]`;
  return field === '' ? base : `${base}.${field}`;
}

/** The measure of the catalog with an id, `undefined` for one the catalog does not know. */
export function measureOf(catalog: RuleCatalog, id: string): CatalogMeasure | undefined {
  return catalog.measures.find((measure) => measure.id === id);
}

/** The measures a filter of this mode may use: the reader's usable ones, and for a rule only the allowed ones. */
export function measuresFor(catalog: RuleCatalog, mode: FilterMode): readonly CatalogMeasure[] {
  return catalog.measures.filter(
    (measure) => measure.usable && (mode === 'segment' || measure.ruleAllowed),
  );
}

/** The operators of a measure. */
export function operatorsOf(catalog: RuleCatalog, measure: CatalogMeasure): readonly string[] {
  return catalog.operators[measure.kind];
}

/**
 * A condition on a measure, with the first operator and window it allows: what the editor shows
 * when a measure is chosen.
 *
 * @param catalog The catalog.
 * @param measure The measure.
 */
export function conditionOn(catalog: RuleCatalog, measure: CatalogMeasure): ConditionDraft {
  const windows = measure.windows.filter((window) => catalog.windows.includes(window));
  return {
    measure: measure.id,
    operator: operatorsOf(catalog, measure)[0],
    value: '',
    valueTo: '',
    values: [],
    flag: 'yes',
    window: windows[0] ?? '',
    param: '',
  };
}

/** A new filter: one group with one condition on the first measure the mode allows. */
export function emptyFilter(catalog: RuleCatalog, mode: FilterMode): FilterDraft {
  return {
    match: 'all',
    groups: [{ match: 'all', conditions: [conditionOn(catalog, measuresFor(catalog, mode)[0])] }],
  };
}

/** The most conditions of a draft, over all its groups. */
export function conditionCount(draft: FilterDraft): number {
  return draft.groups.reduce((total, group) => total + group.conditions.length, 0);
}

/**
 * The draft of a filter the server has: numbers become text, the other values are kept.
 *
 * @param filter The filter as the server stores it.
 */
export function draftOf(filter: CrmFilter): FilterDraft {
  return {
    match: filter.match,
    groups: filter.groups.map((group) => ({
      match: group.match,
      conditions: group.conditions.map((condition) => ({
        measure: condition.measure,
        operator: condition.operator,
        value: typeof condition.value === 'number' ? String(condition.value) : '',
        valueTo: condition.valueTo === undefined ? '' : String(condition.valueTo),
        values: Array.isArray(condition.value) ? [...(condition.value as string[])] : [],
        flag: condition.value === false ? 'no' : 'yes',
        window: condition.window ?? '',
        param: condition.param ?? '',
      })),
    })),
  };
}

const numberOf = (text: string): number => Number(text.trim().replace(',', '.'));

/** How many decimals a text of a number has. */
function decimalsOf(text: string): number {
  const at = text.trim().search(/[.,]/);
  return at < 0 ? 0 : text.trim().length - at - 1;
}

/** The problem of the text of a number for a measure, `undefined` when it is fine. */
function numberIssue(text: string, measure: CatalogMeasure): string | undefined {
  if (text.trim() === '') {
    return 'required';
  }
  if (!NUMBER.test(text.trim())) {
    return 'incorrect';
  }
  const value = numberOf(text);
  if (measure.min !== undefined && value < measure.min) {
    return 'minimum';
  }
  if (measure.max !== undefined && value > measure.max) {
    return 'maximum';
  }
  return decimalsOf(text) > (measure.decimals ?? 0) ? 'precision' : undefined;
}

/**
 * What is wrong with a draft, by path, before it is sent: a number missing or out of range, no
 * value chosen, a product or tag not picked, a window that does not fit. The server checks the
 * same and has the last word.
 *
 * @param draft The draft.
 * @param catalog The catalog.
 * @param mode Rule or segment.
 */
export function draftIssues(draft: FilterDraft, catalog: RuleCatalog, mode: FilterMode): DraftIssues {
  const issues: Record<string, string> = {};
  draft.groups.forEach((group, g) => {
    group.conditions.forEach((condition, c) => {
      const at = (field: string): string => conditionPath(g, c, field);
      const measure = measureOf(catalog, condition.measure);
      if (measure === undefined || (mode === 'rule' && !measure.ruleAllowed)) {
        issues[at('measure')] = 'notAllowed';
        return;
      }
      if (measure.kind === 'number') {
        const low = numberIssue(condition.value, measure);
        if (low !== undefined) {
          issues[at('value')] = low;
        }
        if (condition.operator === 'between') {
          const high = numberIssue(condition.valueTo, measure);
          if (high !== undefined) {
            issues[at('valueTo')] = high;
          } else if (low === undefined && numberOf(condition.valueTo) < numberOf(condition.value)) {
            issues[at('valueTo')] = 'beforeValue';
          }
        }
      } else if (measure.kind === 'enum' && condition.values.length === 0) {
        issues[at('value')] = 'required';
      }
      if (measure.windows.length > 0 && !catalog.windows.includes(condition.window as CrmWindow)) {
        issues[at('window')] = 'notAllowed';
      }
      if (measure.param !== null && condition.param === '') {
        issues[at('param')] = 'required';
      }
    });
  });
  return issues;
}

/** The condition a draft stands for, in the normal form the server stores (keys that do not apply are absent). */
function conditionOf(draft: ConditionDraft, measure: CatalogMeasure): CrmCondition {
  const base = { measure: draft.measure, operator: draft.operator };
  const window = measure.windows.length > 0 ? { window: draft.window as CrmWindow } : {};
  const param = measure.param === null ? {} : { param: draft.param };
  if (measure.kind === 'number') {
    return {
      ...base,
      value: numberOf(draft.value),
      ...(draft.operator === 'between' ? { valueTo: numberOf(draft.valueTo) } : {}),
      ...window,
      ...param,
    };
  }
  if (measure.kind === 'enum') {
    return { ...base, value: [...draft.values].sort(), ...window, ...param };
  }
  if (measure.kind === 'boolean') {
    return { ...base, value: draft.flag === 'yes', ...window, ...param };
  }
  return { ...base, ...window, ...param };
}

/**
 * The filter to send for a valid draft.
 *
 * @param draft The draft (checked with {@link draftIssues}).
 * @param catalog The catalog.
 */
export function filterOf(draft: FilterDraft, catalog: RuleCatalog): CrmFilter {
  return {
    match: draft.match,
    groups: draft.groups.map((group) => ({
      match: group.match,
      conditions: group.conditions.map((condition) =>
        conditionOf(condition, measureOf(catalog, condition.measure) as CatalogMeasure),
      ),
    })),
  };
}

/**
 * The part of a path of the server that belongs to the filter: `rule.filter.groups[0]…` and
 * `filter.groups[0]…` become `groups[0]…`; the filter itself and anything else is `null`.
 *
 * @param field The field of an error detail.
 */
export function filterPathOf(field: string): string | null {
  const match = /^(?:rule\.)?filter\.(.+)$/.exec(field);
  return match === null ? null : match[1];
}

/** Where a path of a condition points: the group and condition indexes, `null` for another path. */
export function conditionIndexOf(path: string): { group: number; condition: number } | null {
  const match = /^groups\[(\d+)\]\.conditions\[(\d+)\]/.exec(path);
  return match === null ? null : { group: Number(match[1]), condition: Number(match[2]) };
}
