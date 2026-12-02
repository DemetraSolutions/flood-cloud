import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG_LIMITS, CATALOG_MEASURES, CATALOG_OPERATORS, CATALOG_WINDOWS, WINDOW_MIN_MONTHS } from '../../src/crm/catalog.ts';
import { parseFilter, traitsOf } from '../../src/crm/conditions.ts';
import type { ConditionFilter, FilterMode } from '../../src/crm/conditions.ts';
import { matchesFilter } from '../../src/crm/evaluator.ts';
import type { EvalFacts } from '../../src/crm/evaluator.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';

const id = 'a1'.repeat(12);
const one = (condition: Record<string, unknown>, match = 'all'): Record<string, unknown> => ({ match, groups: [{ match: 'all', conditions: [condition] }] });

/** Parses and gives back the issues. */
function parse(raw: unknown, mode: FilterMode = 'segment'): { filter: ConditionFilter | undefined; issues: ErrorDetail[] } {
  const issues: ErrorDetail[] = [];
  const filter = parseFilter(raw, mode, 'f', issues);
  return { filter, issues };
}
const issuesOf = (condition: unknown, mode: FilterMode = 'segment'): ErrorDetail[] => parse(typeof condition === 'object' && condition !== null && 'groups' in condition ? condition : one(condition as Record<string, unknown>), mode).issues;
const at = (suffix: string): string => `f.groups.0.conditions.0.${suffix}`;

test('the catalog is closed data: every measure has operators of its kind, the windows and the params it needs', () => {
  assert.equal(Object.isFrozen(CATALOG_MEASURES) && Object.isFrozen(CATALOG_OPERATORS) && Object.isFrozen(CATALOG_LIMITS), true);
  assert.deepEqual([...CATALOG_WINDOWS], ['30d', '90d', 'window']);
  assert.deepEqual(WINDOW_MIN_MONTHS, { '30d': 1, '90d': 3, window: 1 });
  for (const spec of Object.values(CATALOG_MEASURES)) {
    assert.ok(spec.kind in CATALOG_OPERATORS);
    // the kinds that carry no number have no range
    assert.equal('min' in spec, spec.kind === 'number');
  }
  // the segment-only and the sensitive measures
  const names = (pick: (spec: (typeof CATALOG_MEASURES)[keyof typeof CATALOG_MEASURES]) => boolean): string[] => Object.entries(CATALOG_MEASURES).filter(([, spec]) => pick(spec)).map(([name]) => name);
  assert.deepEqual(names((spec) => !spec.rule), ['rfmSegment', 'margin', 'tag']);
  assert.deepEqual(names((spec) => spec.margin), ['margin']);
  assert.deepEqual(names((spec) => spec.contact), ['hasCard', 'hasEmail', 'hasPhone', 'points', 'birthMonth']);
  assert.deepEqual(names((spec) => spec.param !== null), ['productQuantity', 'tag']);
  assert.ok(names((spec) => !spec.segment).length === 0);
});

test('a valid filter is normalized: the keys a condition does not need are absent, the values of an `in` are sorted, numbers have their decimals', () => {
  const { filter, issues } = parse({
    match: 'any',
    groups: [
      { match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 3, window: '30d' }, { measure: 'revenue', operator: 'between', value: 10.5, valueTo: 20, window: 'window' }, { measure: 'status', operator: 'in', value: ['returning', 'new'] }] },
      { match: 'any', conditions: [{ measure: 'productQuantity', operator: 'eq', value: 1.25, window: '90d', param: id }, { measure: 'tag', operator: 'hasNot', param: id }, { measure: 'hasEmail', operator: 'is', value: false }, { measure: 'margin', operator: 'lte', value: -5.5, window: 'window' }] },
    ],
  });
  assert.deepEqual(issues, []);
  assert.deepEqual(filter, {
    match: 'any',
    groups: [
      { match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 3, window: '30d' }, { measure: 'revenue', operator: 'between', value: 10.5, valueTo: 20, window: 'window' }, { measure: 'status', operator: 'in', value: ['new', 'returning'] }] },
      { match: 'any', conditions: [{ measure: 'productQuantity', operator: 'eq', value: 1.25, window: '90d', param: id }, { measure: 'tag', operator: 'hasNot', param: id }, { measure: 'hasEmail', operator: 'is', value: false }, { measure: 'margin', operator: 'lte', value: -5.5, window: 'window' }] },
    ],
  });
  const traits = traitsOf(filter as ConditionFilter);
  assert.deepEqual(traits, { usesContactData: true, usesMargin: true, productIds: [id], tagIds: [id], windows: ['30d', '90d', 'window'], minMonths: 3, usesStatus: true, usesDays: false });
  assert.deepEqual(traitsOf(parse(one({ measure: 'daysSinceLastVisit', operator: 'gte', value: 1 })).filter as ConditionFilter), { usesContactData: false, usesMargin: false, productIds: [], tagIds: [], windows: [], minMonths: 1, usesStatus: false, usesDays: true });
  assert.equal(traitsOf(parse(one({ measure: 'daysSinceFirstVisit', operator: 'gte', value: 1 })).filter as ConditionFilter).usesDays, true);
});

test('the filter is refused by allowlist: shape, caps, measures, operators, windows, params, values and unknown keys', () => {
  assert.deepEqual(parse('x').issues, [{ field: 'f', issue: 'type' }]);
  assert.deepEqual(parse([]).issues, [{ field: 'f', issue: 'type' }]);
  assert.deepEqual(parse({ match: 'all', groups: [], extra: 1 }).issues, [{ field: 'f.extra', issue: 'unknown' }, { field: 'f.groups', issue: 'size' }]);
  assert.deepEqual(parse({ match: 'x' }).issues, [{ field: 'f.match', issue: 'unknown' }, { field: 'f.groups', issue: 'required' }]);
  assert.deepEqual(parse({ groups: 'x' }).issues, [{ field: 'f.match', issue: 'required' }, { field: 'f.groups', issue: 'type' }]);
  const sixGroups = { match: 'all', groups: Array.from({ length: 6 }, () => ({ match: 'all', conditions: [{ measure: 'hasCard', operator: 'is', value: true }] })) };
  assert.deepEqual(parse(sixGroups).issues, [{ field: 'f.groups', issue: 'size' }]);
  // a group: a plain object with a match and 1 to 20 conditions
  assert.deepEqual(parse({ match: 'all', groups: ['x'] }).issues, [{ field: 'f.groups.0', issue: 'type' }]);
  assert.deepEqual(parse({ match: 'all', groups: [{ match: 'all', conditions: [], more: 1 }] }).issues, [{ field: 'f.groups.0.more', issue: 'unknown' }, { field: 'f.groups.0.conditions', issue: 'size' }]);
  assert.deepEqual(parse({ match: 'all', groups: [{}] }).issues, [{ field: 'f.groups.0.match', issue: 'required' }, { field: 'f.groups.0.conditions', issue: 'required' }]);
  assert.deepEqual(parse({ match: 'all', groups: [{ match: 'all', conditions: {} }] }).issues, [{ field: 'f.groups.0.conditions', issue: 'type' }]);
  const flag = { measure: 'hasCard', operator: 'is', value: true };
  assert.deepEqual(parse({ match: 'all', groups: [{ match: 'all', conditions: Array.from({ length: 21 }, () => flag) }] }).issues, [{ field: 'f.groups.0.conditions', issue: 'size' }]);
  // 20 conditions in all: 12 + 9
  const group = (count: number): Record<string, unknown> => ({ match: 'all', conditions: Array.from({ length: count }, () => flag) });
  assert.deepEqual(parse({ match: 'all', groups: [group(12), group(9)] }).issues, [{ field: 'f.groups.1.conditions', issue: 'tooMany' }]);
  assert.equal(parse({ match: 'all', groups: [group(12), group(8)] }).issues.length, 0);
  // a condition
  assert.deepEqual(issuesOf({ match: 'all', groups: [{ match: 'all', conditions: ['x'] }] }), [{ field: at('').slice(0, -1), issue: 'type' }]);
  assert.deepEqual(issuesOf({}), [{ field: at('measure'), issue: 'required' }]);
  assert.deepEqual(issuesOf({ measure: 'revenue; drop', operator: 'gte', value: 1, window: 'window' }), [{ field: at('measure'), issue: 'unknown' }]);
  for (const measure of ['__proto__', 'constructor', 'toString', 5]) {
    assert.deepEqual(issuesOf({ measure, operator: 'gte', value: 1 }), [{ field: at('measure'), issue: 'unknown' }]);
  }
  assert.deepEqual(issuesOf({ measure: 'visits', value: 1, window: 'window' }), [{ field: at('operator'), issue: 'required' }]);
  for (const operator of ['in', '$gt', 'constructor', 7]) {
    assert.deepEqual(issuesOf({ measure: 'visits', operator, value: 1, window: 'window' }), [{ field: at('operator'), issue: 'unknown' }]);
  }
  assert.deepEqual(issuesOf({ measure: 'visits', operator: 'gte', value: 1, extra: 1, window: 'window' }), [{ field: at('extra'), issue: 'unknown' }]);
  // windows
  assert.deepEqual(issuesOf({ measure: 'visits', operator: 'gte', value: 1 }), [{ field: at('window'), issue: 'required' }]);
  assert.deepEqual(issuesOf({ measure: 'visits', operator: 'gte', value: 1, window: '7d' }), [{ field: at('window'), issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ measure: 'margin', operator: 'gte', value: 1, window: '30d' }), [{ field: at('window'), issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ measure: 'status', operator: 'in', value: ['new'], window: 'window' }), [{ field: at('window'), issue: 'unknown' }]);
  // params
  assert.deepEqual(issuesOf({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window' }), [{ field: at('param'), issue: 'required' }]);
  assert.deepEqual(issuesOf({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: id.toUpperCase() }), [{ field: at('param'), issue: 'format' }]);
  assert.deepEqual(issuesOf({ measure: 'visits', operator: 'gte', value: 1, window: 'window', param: id }), [{ field: at('param'), issue: 'unknown' }]);
  // numbers: range, precision, finiteness, between
  const num = (extra: Record<string, unknown>): ErrorDetail[] => issuesOf({ measure: 'revenue', operator: 'gte', window: 'window', ...extra });
  assert.deepEqual(num({}), [{ field: at('value'), issue: 'required' }]);
  for (const value of [-1, 1_000_000_001, Infinity, NaN, '5', null, true]) {
    assert.deepEqual(num({ value }), [{ field: at('value'), issue: 'range' }]);
  }
  assert.deepEqual(num({ value: 1.005 }), [{ field: at('value'), issue: 'precision' }]);
  assert.deepEqual(num({ value: 1, valueTo: 2 }), [{ field: at('valueTo'), issue: 'unknown' }]);
  assert.deepEqual(num({ operator: 'between', value: 1 }), [{ field: at('valueTo'), issue: 'required' }]);
  assert.deepEqual(num({ operator: 'between', value: 5, valueTo: 1 }), [{ field: at('valueTo'), issue: 'beforeValue' }]);
  assert.deepEqual(num({ operator: 'between', value: -1, valueTo: 1 }), [{ field: at('value'), issue: 'range' }]);
  assert.deepEqual(issuesOf({ measure: 'visits', operator: 'eq', value: 1.5, window: 'window' }), [{ field: at('value'), issue: 'precision' }]);
  assert.deepEqual(issuesOf({ measure: 'birthMonth', operator: 'eq', value: 13 }), [{ field: at('value'), issue: 'range' }]);
  // enums
  const en = (value: unknown): ErrorDetail[] => issuesOf({ measure: 'status', operator: 'in', value });
  assert.deepEqual(en(undefined), [{ field: at('value'), issue: 'required' }]);
  assert.deepEqual(en('new'), [{ field: at('value'), issue: 'size' }]);
  assert.deepEqual(en([]), [{ field: at('value'), issue: 'size' }]);
  assert.deepEqual(en(['new', 'old', 5, 'new']), [{ field: at('value.1'), issue: 'unknown' }, { field: at('value.2'), issue: 'unknown' }, { field: at('value.3'), issue: 'duplicate' }]);
  assert.deepEqual(issuesOf({ measure: 'rfmSegment', operator: 'in', value: Array.from({ length: 21 }, () => 'lost') }), [{ field: at('value'), issue: 'size' }]);
  assert.deepEqual(issuesOf({ measure: 'status', operator: 'in', value: ['new'], valueTo: 1 }), [{ field: at('valueTo'), issue: 'unknown' }]);
  // booleans and tags
  assert.deepEqual(issuesOf({ measure: 'hasCard', operator: 'is' }), [{ field: at('value'), issue: 'required' }]);
  assert.deepEqual(issuesOf({ measure: 'hasCard', operator: 'is', value: 'yes' }), [{ field: at('value'), issue: 'type' }]);
  assert.deepEqual(issuesOf({ measure: 'tag', operator: 'has', param: id, value: true }), [{ field: at('value'), issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ measure: 'tag', operator: 'has', param: id, valueTo: 1 }), [{ field: at('valueTo'), issue: 'unknown' }]);
});

test('a rule cannot use the measures that are segment-only: RFM, margin, tags', () => {
  for (const condition of [{ measure: 'rfmSegment', operator: 'in', value: ['lost'] }, { measure: 'margin', operator: 'gte', value: 1, window: 'window' }, { measure: 'tag', operator: 'has', param: id }]) {
    assert.deepEqual(issuesOf(condition, 'rule'), [{ field: at('measure'), issue: 'forbidden' }]);
    assert.deepEqual(issuesOf(condition, 'segment'), []);
  }
  assert.deepEqual(issuesOf({ measure: 'hasEmail', operator: 'is', value: true }, 'rule'), []);
});

/** The facts of a customer for the evaluator. */
function facts(extra: Partial<EvalFacts> = {}): EvalFacts {
  return {
    windows: { window: { visits: 4, sales: 5, revenue: 105, averageTicket: 21 }, '30d': { visits: 0, sales: 0, revenue: 0, averageTicket: null } },
    products: new Map([[id, { window: 3.5 }]]),
    daysSinceLastVisit: 10,
    daysSinceFirstVisit: 300,
    status: 'returning',
    rfmSegment: 'champions',
    margin: 25.5,
    contact: { cards: 1, hasEmail: true, hasPhone: false, points: 120, birthMonth: 12 },
    tags: new Set([id]),
    ...extra,
  };
}
const holds = (condition: Record<string, unknown>, given: EvalFacts = facts()): boolean => matchesFilter(parse(one(condition)).filter as ConditionFilter, given);

test('the evaluator reads a closed map of measures and operators; an absent fact makes the condition false', () => {
  assert.equal(holds({ measure: 'visits', operator: 'gte', value: 4, window: 'window' }), true);
  assert.equal(holds({ measure: 'visits', operator: 'lte', value: 3, window: 'window' }), false);
  assert.equal(holds({ measure: 'visits', operator: 'eq', value: 0, window: '30d' }), true);
  assert.equal(holds({ measure: 'sales', operator: 'between', value: 5, valueTo: 6, window: 'window' }), true);
  assert.equal(holds({ measure: 'sales', operator: 'between', value: 6, valueTo: 7, window: 'window' }), false);
  assert.equal(holds({ measure: 'revenue', operator: 'gte', value: 105, window: 'window' }), true);
  assert.equal(holds({ measure: 'averageTicket', operator: 'eq', value: 21, window: 'window' }), true);
  // no sale in the window: no average ticket, and a window that was not counted is absent too
  assert.equal(holds({ measure: 'averageTicket', operator: 'gte', value: 0, window: '30d' }), false);
  assert.equal(holds({ measure: 'revenue', operator: 'gte', value: 0, window: '90d' }), false);
  assert.equal(holds({ measure: 'visits', operator: 'gte', value: 0, window: '90d' }), false);
  assert.equal(holds({ measure: 'sales', operator: 'gte', value: 0, window: '90d' }), false);
  assert.equal(holds({ measure: 'daysSinceLastVisit', operator: 'between', value: 5, valueTo: 10 }), true);
  assert.equal(holds({ measure: 'daysSinceFirstVisit', operator: 'gte', value: 301 }), false);
  assert.equal(holds({ measure: 'daysSinceLastVisit', operator: 'gte', value: 0 }, facts({ daysSinceLastVisit: null })), false);
  assert.equal(holds({ measure: 'status', operator: 'in', value: ['new', 'returning'] }), true);
  assert.equal(holds({ measure: 'rfmSegment', operator: 'in', value: ['lost'] }), false);
  assert.equal(holds({ measure: 'productQuantity', operator: 'gte', value: 3.5, window: 'window', param: id }), true);
  // a product that was not bought was bought 0 times; so was a window with no quantity
  assert.equal(holds({ measure: 'productQuantity', operator: 'eq', value: 0, window: 'window', param: 'b2'.repeat(12) }), true);
  assert.equal(holds({ measure: 'productQuantity', operator: 'eq', value: 0, window: '30d', param: id }), true);
  assert.equal(holds({ measure: 'margin', operator: 'gte', value: 25.5, window: 'window' }), true);
  assert.equal(holds({ measure: 'margin', operator: 'gte', value: 0, window: 'window' }, facts({ margin: null })), false);
  assert.equal(holds({ measure: 'tag', operator: 'has', param: id }), true);
  assert.equal(holds({ measure: 'tag', operator: 'hasNot', param: id }), false);
  assert.equal(holds({ measure: 'tag', operator: 'hasNot', param: 'b2'.repeat(12) }), true);
  assert.equal(holds({ measure: 'tag', operator: 'hasNot', param: id }, facts({ tags: null })), false);
  assert.equal(holds({ measure: 'hasCard', operator: 'is', value: true }), true);
  assert.equal(holds({ measure: 'hasEmail', operator: 'is', value: true }), true);
  assert.equal(holds({ measure: 'hasPhone', operator: 'is', value: false }), true);
  assert.equal(holds({ measure: 'points', operator: 'gte', value: 121 }), false);
  assert.equal(holds({ measure: 'birthMonth', operator: 'eq', value: 12 }), true);
  // without contact facts (or without a birthday) the conditions on them are false, `is false` included
  const blind = facts({ contact: null });
  for (const measure of ['hasCard', 'hasEmail', 'hasPhone']) {
    assert.equal(holds({ measure, operator: 'is', value: false }, blind), false);
  }
  assert.equal(holds({ measure: 'points', operator: 'gte', value: 0 }, blind), false);
  assert.equal(holds({ measure: 'birthMonth', operator: 'gte', value: 1 }, blind), false);
  assert.equal(holds({ measure: 'birthMonth', operator: 'gte', value: 1 }, facts({ contact: { cards: 0, hasEmail: false, hasPhone: false, points: 0, birthMonth: null } })), false);
});

test('groups: all or any of the conditions, all or any of the groups', () => {
  const yes = { measure: 'hasCard', operator: 'is', value: true };
  const no = { measure: 'hasCard', operator: 'is', value: false };
  const filter = (match: string, groups: Array<[string, Array<Record<string, unknown>>]>): ConditionFilter => parse({ match, groups: groups.map(([groupMatch, conditions]) => ({ match: groupMatch, conditions })) }).filter as ConditionFilter;
  const given = facts();
  assert.equal(matchesFilter(filter('all', [['all', [yes, yes]]]), given), true);
  assert.equal(matchesFilter(filter('all', [['all', [yes, no]]]), given), false);
  assert.equal(matchesFilter(filter('all', [['any', [yes, no]]]), given), true);
  assert.equal(matchesFilter(filter('all', [['any', [no, no]]]), given), false);
  assert.equal(matchesFilter(filter('any', [['all', [no]], ['all', [yes]]]), given), true);
  assert.equal(matchesFilter(filter('any', [['all', [no]], ['all', [no]]]), given), false);
  assert.equal(matchesFilter(filter('all', [['all', [yes]], ['all', [no]]]), given), false);
});
