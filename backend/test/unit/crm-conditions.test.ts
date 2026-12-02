import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CRM_CATALOG, CRM_MEASURE_IDS, CRM_TAG_COLORS, windowFits } from '../../src/modules/crm/crm.catalog.ts';
import { checkFilter, traitsOf } from '../../src/modules/crm/crm.conditions.ts';
import type { CrmFilter } from '../../src/modules/crm/crm.conditions.ts';
import { SEGMENT_LIBRARY, TAG_LIBRARY } from '../../src/modules/crm/crm.library.ts';

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ID2 = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const one = (condition: unknown) => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });
const visits = (extra: Record<string, unknown> = {}) => ({ measure: 'visits', operator: 'gte', value: 3, window: 'window', ...extra });
const issues = (raw: unknown, mode: 'rule' | 'segment' = 'segment', months = 12): Array<[string, string]> => {
  const result = checkFilter(raw, mode, 'filter', months);
  assert.equal(result.ok, false, JSON.stringify(raw));
  return result.ok ? [] : result.issues.map((issue) => [issue.field, issue.issue]);
};
const okay = (raw: unknown, mode: 'rule' | 'segment' = 'segment', months = 12) => {
  const result = checkFilter(raw, mode, 'filter', months);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.ok ? result.checked : (undefined as never);
};
const C = 'filter.groups[0].conditions[0]';

describe('the catalog of the conditions', () => {
  it('derives the backend view from the shared block and knows which windows fit', () => {
    assert.deepEqual(CRM_MEASURE_IDS, Object.keys(CRM_CATALOG.measures));
    assert.equal(CRM_CATALOG.measures.rfmSegment.segmentOnly, true);
    assert.equal(CRM_CATALOG.measures.visits.segmentOnly, false);
    assert.equal(CRM_CATALOG.measures.margin.ruleAllowed, false);
    assert.equal(CRM_CATALOG.limits.placeSets, 4);
    assert.equal(CRM_CATALOG.limits.segments, 100);
    assert.ok(CRM_TAG_COLORS.includes('gray'));
    assert.deepEqual([windowFits('30d', 1), windowFits('90d', 2), windowFits('90d', 3), windowFits('window', 1)], [true, false, true, true]);
  });

  it('accepts every entry of the two libraries as a rule or a segment, in the shortest profiling window', () => {
    for (const template of TAG_LIBRARY.filter((entry) => entry.rule !== undefined)) {
      assert.ok(checkFilter(template.rule!.filter, 'rule', 'rule.filter', 1).ok, template.code);
    }
    for (const template of SEGMENT_LIBRARY) {
      assert.ok(checkFilter(template.filter, 'segment', 'filter', 1).ok, template.code);
    }
  });
});

describe('checkFilter: the shape', () => {
  it('refuses anything that is not a filter of one level of groups', () => {
    assert.deepEqual(issues(undefined), [['filter', 'required']]);
    assert.deepEqual(issues(null), [['filter', 'type']]);
    assert.deepEqual(issues([]), [['filter', 'type']]);
    assert.deepEqual(issues('x'), [['filter', 'type']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all', conditions: [visits()] }], extra: 1 }), [['filter.extra', 'unknown']]);
    assert.deepEqual(issues({ groups: [] }), [['filter.match', 'required'], ['filter.groups', 'required']]);
    assert.deepEqual(issues({ match: 'some', groups: [] }), [['filter.match', 'enum'], ['filter.groups', 'required']]);
    assert.deepEqual(issues({ match: 5, groups: [] }), [['filter.match', 'type'], ['filter.groups', 'required']]);
    assert.deepEqual(issues({ match: 'all' }), [['filter.groups', 'required']]);
    assert.deepEqual(issues({ match: 'all', groups: 'x' }), [['filter.groups', 'type']]);
    assert.deepEqual(issues({ match: 'all', groups: Array(6).fill({ match: 'all', conditions: [visits()] }) }), [['filter.groups', 'tooMany']]);
    assert.deepEqual(issues({ match: 'all', groups: ['x'] }), [['filter.groups[0]', 'type']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ conditions: [visits()] }] }), [['filter.groups[0].match', 'required']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all', conditions: [visits()], extra: 1 }] }), [['filter.groups[0].extra', 'unknown']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all' }] }), [['filter.groups[0].conditions', 'required']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all', conditions: 'x' }] }), [['filter.groups[0].conditions', 'type']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all', conditions: [] }] }), [['filter.groups[0].conditions', 'required']]);
    assert.deepEqual(issues({ match: 'all', groups: [{ match: 'all', conditions: [visits()] }, { match: 'all', conditions: [] }, { match: 'all', conditions: Array(21).fill(visits()) }, { match: 'all', conditions: Array(2).fill(visits()) }] }), [['filter.groups[1].conditions', 'required'], ['filter.groups[2].conditions', 'tooMany']]);
    assert.deepEqual(issues(one('x')), [[C, 'type']]);
    assert.deepEqual(issues(one(visits({ extra: 1 }))), [[`${C}.extra`, 'unknown']]);
  });

  it('accepts 20 conditions in 5 groups at most and normalizes: the keys that do not apply are dropped, an `in` is sorted', () => {
    const many = { match: 'any', groups: [0, 1, 2, 3, 4].map(() => ({ match: 'all', conditions: Array(4).fill(visits()) })) };
    assert.equal(okay(many).filter.groups.length, 5);
    assert.deepEqual(okay(one({ measure: 'status', operator: 'in', value: ['returning', 'new'] })).filter, one({ measure: 'status', operator: 'in', value: ['new', 'returning'] }));
    assert.deepEqual(okay(one(visits({ operator: 'between', value: 2, valueTo: 8 })), 'rule').filter, one(visits({ operator: 'between', value: 2, valueTo: 8 })));
    const stripped = okay(one(visits({ value: -0 }))).filter.groups[0]!.conditions[0]!;
    assert.ok(Object.is(stripped.value, 0), 'minus zero is stored as zero');
  });
});

describe('checkFilter: the conditions', () => {
  it('checks the measure, the operator, and the mode of the filter', () => {
    assert.deepEqual(issues(one({ operator: 'gte', value: 1 })), [[`${C}.measure`, 'required']]);
    assert.deepEqual(issues(one({ measure: 'nope', operator: 'gte', value: 1 })), [[`${C}.measure`, 'enum']]);
    assert.deepEqual(issues(one({ measure: 7, operator: 'gte', value: 1 })), [[`${C}.measure`, 'type']]);
    assert.deepEqual(issues(one({ measure: 'constructor', operator: 'gte', value: 1 })), [[`${C}.measure`, 'enum']]);
    assert.deepEqual(issues(one(visits({ operator: undefined }))), [[`${C}.operator`, 'required']]);
    assert.deepEqual(issues(one(visits({ operator: 'has' }))), [[`${C}.operator`, 'enum']]);
    assert.deepEqual(issues(one(visits({ operator: 4 }))), [[`${C}.operator`, 'type']]);
    assert.deepEqual(issues(one({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }), 'rule'), [[`${C.replace('filter', 'filter')}.measure`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'rfmSegment', operator: 'in', value: ['lost'] }), 'rule'), [[`${C}.measure`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has', param: ID }), 'rule'), [[`${C}.measure`, 'notAllowed']]);
  });

  it('checks the numbers: finite, in range, with their decimals, between in order', () => {
    assert.deepEqual(issues(one(visits({ value: undefined }))), [[`${C}.value`, 'required']]);
    assert.deepEqual(issues(one(visits({ value: '3' }))), [[`${C}.value`, 'type']]);
    assert.deepEqual(issues(one(visits({ value: null }))), [[`${C}.value`, 'type']]);
    assert.deepEqual(issues(one(visits({ value: -1 }))), [[`${C}.value`, 'minimum']]);
    assert.deepEqual(issues(one(visits({ value: 1_000_001 }))), [[`${C}.value`, 'maximum']]);
    assert.deepEqual(issues(one(visits({ value: 1.5 }))), [[`${C}.value`, 'incorrect']]);
    assert.deepEqual(issues(one({ measure: 'revenue', operator: 'gte', value: 1.005, window: 'window' })), [[`${C}.value`, 'incorrect']]);
    assert.deepEqual(okay(one({ measure: 'revenue', operator: 'gte', value: 1.25, window: 'window' })).filter.groups[0]!.conditions[0]!.value, 1.25);
    assert.deepEqual(issues(one(visits({ value: Number.POSITIVE_INFINITY }))).length, 1);
    assert.deepEqual(issues(one(visits({ operator: 'between', value: 5, valueTo: 2 }))), [[`${C}.valueTo`, 'incorrect']]);
    assert.deepEqual(issues(one(visits({ operator: 'between', value: 5 }))), [[`${C}.valueTo`, 'required']]);
    assert.deepEqual(issues(one(visits({ operator: 'between', value: 5, valueTo: 'x' }))), [[`${C}.valueTo`, 'type']]);
    assert.deepEqual(issues(one(visits({ valueTo: 5 }))), [[`${C}.valueTo`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'margin', operator: 'gte', value: -2_000_000_000, window: 'window' })), [[`${C}.value`, 'minimum']]);
    assert.deepEqual(okay(one({ measure: 'margin', operator: 'lte', value: -5, window: 'window' })).usesMargin, true);
  });

  it('checks the lists of an enum: present, 1 to 20, from the list, no repeats', () => {
    const rfm = (value: unknown, extra: Record<string, unknown> = {}) => one({ measure: 'rfmSegment', operator: 'in', value, ...extra });
    assert.deepEqual(issues(rfm(undefined)), [[`${C}.value`, 'required']]);
    assert.deepEqual(issues(rfm('lost')), [[`${C}.value`, 'type']]);
    assert.deepEqual(issues(rfm([])), [[`${C}.value`, 'required']]);
    assert.deepEqual(issues(rfm(['lost', 'champions', 'loyal', 'hibernating', 'atRisk', 'new', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o'])), [[`${C}.value`, 'tooMany']]);
    assert.deepEqual(issues(rfm(['gold'])), [[`${C}.value`, 'enum']]);
    assert.deepEqual(issues(rfm([4])), [[`${C}.value`, 'enum']]);
    assert.deepEqual(issues(rfm(['lost', 'lost'])), [[`${C}.value`, 'incorrect']]);
    assert.deepEqual(issues(rfm(['lost'], { valueTo: 1 })), [[`${C}.valueTo`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'status', operator: 'between', value: ['new'] })), [[`${C}.operator`, 'enum']]);
  });

  it('checks the flags and the conditions on a tag', () => {
    const flag = (value: unknown, extra: Record<string, unknown> = {}) => one({ measure: 'hasEmail', operator: 'is', value, ...extra });
    assert.deepEqual(issues(flag(undefined)), [[`${C}.value`, 'required']]);
    assert.deepEqual(issues(flag('yes')), [[`${C}.value`, 'type']]);
    assert.deepEqual(issues(flag(true, { valueTo: 1 })), [[`${C}.valueTo`, 'notAllowed']]);
    const checked = okay(flag(false));
    assert.deepEqual([checked.usesContactData, checked.usesMargin], [true, false]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has', value: 1, param: ID })), [[`${C}.value`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has', valueTo: 1, param: ID })), [[`${C}.valueTo`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has' })), [[`${C}.param`, 'required']]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has', param: 'x' })), [[`${C}.param`, 'format']]);
    assert.deepEqual(issues(one({ measure: 'tag', operator: 'has', param: ID.toUpperCase() })), [[`${C}.param`, 'format']]);
    const tags = okay(one({ measure: 'tag', operator: 'hasNot', param: ID }));
    assert.deepEqual(tags.tags, [{ path: `${C}.param`, id: ID }]);
  });

  it('checks the windows and the params: required where the measure has them, refused where it has none, never longer than the profiling window', () => {
    assert.deepEqual(issues(one(visits({ window: undefined }))), [[`${C}.window`, 'required']]);
    assert.deepEqual(issues(one(visits({ window: '7d' }))), [[`${C}.window`, 'enum']]);
    assert.deepEqual(issues(one(visits({ window: 30 }))), [[`${C}.window`, 'type']]);
    assert.deepEqual(issues(one(visits({ window: '90d' })), 'segment', 2), [[`${C}.window`, 'notAllowed']]);
    assert.equal(checkFilter(one(visits({ window: '90d' })), 'segment', 'filter', 3).ok, true);
    assert.equal(checkFilter(one(visits({ window: '30d' })), 'segment', 'filter', 1).ok, true);
    assert.deepEqual(issues(one({ measure: 'points', operator: 'gte', value: 1, window: 'window' })), [[`${C}.window`, 'notAllowed']]);
    assert.deepEqual(issues(one({ measure: 'points', operator: 'gte', value: 1, param: ID })), [[`${C}.param`, 'notAllowed']]);
    const product = (extra: Record<string, unknown> = {}) => one({ measure: 'productQuantity', operator: 'gte', value: 1.5, window: 'window', param: ID, ...extra });
    assert.deepEqual(issues(product({ param: undefined })), [[`${C}.param`, 'required']]);
    assert.deepEqual(issues(product({ param: 7 })), [[`${C}.param`, 'format']]);
    const cited = okay(one({ measure: 'productQuantity', operator: 'gte', value: 1.5, window: 'window', param: ID }));
    assert.deepEqual(cited.products, [{ path: `${C}.param`, id: ID }]);
  });

  it('lists a product or a tag once however many times it is cited, and flags contact data and margin', () => {
    const twice = { match: 'all', groups: [{ match: 'any', conditions: [{ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: ID }, { measure: 'productQuantity', operator: 'lte', value: 9, window: 'window', param: ID }, { measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: ID2 }, { measure: 'tag', operator: 'has', param: ID }, { measure: 'tag', operator: 'has', param: ID }] }] };
    const checked = okay(twice);
    assert.deepEqual(checked.products.map((reference) => reference.id), [ID, ID2]);
    assert.deepEqual(checked.tags.map((reference) => reference.id), [ID]);
    assert.deepEqual([checked.usesContactData, checked.usesMargin], [false, false]);
    assert.deepEqual(traitsOf(checked.filter), { usesContactData: false, usesMargin: false, tagIds: [ID], productIds: [ID, ID2] });
    const withPoints = okay(one({ measure: 'points', operator: 'gte', value: 1 }));
    assert.deepEqual(traitsOf(withPoints.filter), { usesContactData: true, usesMargin: false, tagIds: [], productIds: [] });
  });

  it('stops reporting after 50 problems, and keeps going for the other conditions after the first problem', () => {
    const bad = { match: 'all', groups: [{ match: 'all', conditions: Array(20).fill({ measure: 'nope', extra1: 1, extra2: 2 }) }] };
    assert.equal(issues(bad).length, 50);
    const two = { match: 'all', groups: [{ match: 'all', conditions: [visits({ value: -1 }), visits({ value: 1.5 })] }] };
    assert.deepEqual(issues(two), [[`${C}.value`, 'minimum'], ['filter.groups[0].conditions[1].value', 'incorrect']]);
  });

  it('never trusts a prototype key of the client', () => {
    const polluted = JSON.parse('{"match":"all","groups":[{"match":"all","conditions":[{"measure":"visits","operator":"gte","value":3,"window":"window","__proto__":{"x":1},"constructor":1}]}]}');
    assert.deepEqual(issues(polluted).map(([, issue]) => issue), ['unknown', 'unknown']);
  });
});
