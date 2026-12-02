import { crmCatalog, crmFilter } from '../../../testing/crm';
import {
  conditionCount,
  conditionIndexOf,
  conditionOn,
  conditionPath,
  ConditionDraft,
  draftIssues,
  draftOf,
  emptyFilter,
  FilterDraft,
  filterOf,
  filterPathOf,
  measureOf,
  measuresFor,
  operatorsOf,
} from './crm-condition-model';
import { CatalogMeasure } from './crm-definitions.types';

const catalog = crmCatalog();
const measure = (id: string) => measureOf(catalog, id) as CatalogMeasure;

function condition(over: Partial<ConditionDraft> = {}): ConditionDraft {
  return {
    measure: 'visits',
    operator: 'gte',
    value: '5',
    valueTo: '',
    values: [],
    flag: 'yes',
    window: 'window',
    param: '',
    ...over,
  };
}

const draftOfOne = (one: ConditionDraft): FilterDraft => ({
  match: 'all',
  groups: [{ match: 'all', conditions: [one] }],
});
const issuesOf = (one: ConditionDraft, mode: 'rule' | 'segment' = 'segment') =>
  draftIssues(draftOfOne(one), catalog, mode);

describe('catalog helpers', () => {
  it('builds the path of a condition and of one of its fields', () => {
    expect(conditionPath(1, 2)).toBe('groups[1].conditions[2]');
    expect(conditionPath(1, 2, 'value')).toBe('groups[1].conditions[2].value');
  });

  it('finds a measure and does not know an unknown one', () => {
    expect(measureOf(catalog, 'visits')?.id).toBe('visits');
    expect(measureOf(catalog, 'nope')).toBeUndefined();
  });

  it('offers a rule only the measures a rule may use, and a segment all the usable ones', () => {
    const closed = crmCatalog({
      measures: crmCatalog().measures.map((one) =>
        one.id === 'points' ? { ...one, usable: false } : one,
      ),
    });
    const rule = measuresFor(closed, 'rule').map((one) => one.id);
    const segment = measuresFor(closed, 'segment').map((one) => one.id);
    expect(rule).toContain('visits');
    expect(rule).not.toContain('rfmSegment');
    expect(rule).not.toContain('points');
    expect(segment).toContain('rfmSegment');
    expect(segment).toContain('margin');
    expect(segment).not.toContain('points');
  });

  it('gives the operators of the kind of a measure', () => {
    expect(operatorsOf(catalog, measure('visits'))).toEqual(['gte', 'lte', 'eq', 'between']);
    expect(operatorsOf(catalog, measure('status'))).toEqual(['in']);
  });

  it('starts a condition with the first operator and the first window the group allows', () => {
    const narrow = crmCatalog({ windows: ['90d'] });
    expect(conditionOn(narrow, measure('visits'))).toMatchObject({
      measure: 'visits',
      operator: 'gte',
      window: '90d',
      value: '',
      flag: 'yes',
    });
    expect(conditionOn(catalog, measure('daysSinceLastVisit')).window).toBe('');
  });

  it('starts a filter with one group and one condition on the first measure of the mode', () => {
    const rule = emptyFilter(catalog, 'rule');
    expect(rule.match).toBe('all');
    expect(rule.groups).toHaveLength(1);
    expect(rule.groups[0].conditions[0].measure).toBe('visits');
    expect(conditionCount(rule)).toBe(1);
  });

  it('counts the conditions over all the groups', () => {
    const draft: FilterDraft = {
      match: 'any',
      groups: [
        { match: 'all', conditions: [condition(), condition()] },
        { match: 'all', conditions: [condition()] },
      ],
    };
    expect(conditionCount(draft)).toBe(3);
  });
});

describe('draftOf', () => {
  it('turns numbers into text and keeps lists, flags, windows and params', () => {
    const draft = draftOf({
      match: 'any',
      groups: [
        {
          match: 'all',
          conditions: [
            { measure: 'revenue', operator: 'between', value: 10.5, valueTo: 20, window: '30d' },
            { measure: 'status', operator: 'in', value: ['new', 'dormant'] },
            { measure: 'hasEmail', operator: 'is', value: false },
            { measure: 'hasCard', operator: 'is', value: true },
            { measure: 'tag', operator: 'has', param: 'tag-1' },
          ],
        },
      ],
    });
    expect(draft.match).toBe('any');
    const [revenue, status, no, yes, tag] = draft.groups[0].conditions;
    expect(revenue).toMatchObject({ value: '10.5', valueTo: '20', window: '30d', flag: 'yes' });
    expect(status).toMatchObject({ value: '', values: ['new', 'dormant'], window: '', param: '' });
    expect(no.flag).toBe('no');
    expect(yes.flag).toBe('yes');
    expect(tag).toMatchObject({ value: '', valueTo: '', values: [], param: 'tag-1' });
  });
});

describe('filterOf', () => {
  it('writes a number with the comma as a decimal point and no keys that do not apply', () => {
    const filter = filterOf(draftOfOne(condition({ measure: 'revenue', value: ' 10,5 ' })), catalog);
    expect(filter).toEqual({
      match: 'all',
      groups: [
        {
          match: 'all',
          conditions: [{ measure: 'revenue', operator: 'gte', value: 10.5, window: 'window' }],
        },
      ],
    });
  });

  it('writes valueTo only for a between and a window only for a measure that has them', () => {
    const between = filterOf(
      draftOfOne(condition({ operator: 'between', value: '1', valueTo: '9' })),
      catalog,
    );
    expect(between.groups[0].conditions[0]).toEqual({
      measure: 'visits',
      operator: 'between',
      value: 1,
      valueTo: 9,
      window: 'window',
    });
    const days = filterOf(
      draftOfOne(condition({ measure: 'daysSinceLastVisit', window: '' })),
      catalog,
    );
    expect(days.groups[0].conditions[0]).toEqual({
      measure: 'daysSinceLastVisit',
      operator: 'gte',
      value: 5,
    });
  });

  it('sorts the values of an enum', () => {
    const filter = filterOf(
      draftOfOne(
        condition({ measure: 'status', operator: 'in', values: ['returning', 'dormant', 'new'], window: '' }),
      ),
      catalog,
    );
    expect(filter.groups[0].conditions[0].value).toEqual(['dormant', 'new', 'returning']);
  });

  it('writes a yes or no answer', () => {
    const yes = filterOf(
      draftOfOne(condition({ measure: 'hasCard', operator: 'is', flag: 'yes', window: '' })),
      catalog,
    );
    const no = filterOf(
      draftOfOne(condition({ measure: 'hasCard', operator: 'is', flag: 'no', window: '' })),
      catalog,
    );
    expect(yes.groups[0].conditions[0].value).toBe(true);
    expect(no.groups[0].conditions[0].value).toBe(false);
  });

  it('writes the param of a quantity and a tag condition without a value', () => {
    const filter = filterOf(
      draftOfOne(condition({ measure: 'productQuantity', param: 'p1', value: '2' })),
      catalog,
    );
    expect(filter.groups[0].conditions[0]).toEqual({
      measure: 'productQuantity',
      operator: 'gte',
      value: 2,
      window: 'window',
      param: 'p1',
    });
    const tag = filterOf(
      draftOfOne(condition({ measure: 'tag', operator: 'has', param: 't1', window: '' })),
      catalog,
    );
    expect(tag.groups[0].conditions[0]).toEqual({ measure: 'tag', operator: 'has', param: 't1' });
  });

  it('round trips with draftOf', () => {
    const filter = crmFilter({ measure: 'visits', operator: 'gte', value: 12, window: 'window' });
    expect(filterOf(draftOf(filter), catalog)).toEqual(filter);
  });
});

describe('draftIssues', () => {
  it('finds nothing wrong with a good draft', () => {
    expect(issuesOf(condition())).toEqual({});
  });

  it('rejects an unknown measure and, for a rule, a measure only a segment may use', () => {
    expect(issuesOf(condition({ measure: 'nope' }))).toEqual({
      'groups[0].conditions[0].measure': 'notAllowed',
    });
    expect(issuesOf(condition({ measure: 'rfmSegment', values: ['lost'] }), 'rule')).toEqual({
      'groups[0].conditions[0].measure': 'notAllowed',
    });
    expect(issuesOf(condition({ measure: 'rfmSegment', values: ['lost'], window: '' }))).toEqual({});
  });

  it('checks the text of a number', () => {
    const at = 'groups[0].conditions[0].value';
    expect(issuesOf(condition({ value: '  ' }))[at]).toBe('required');
    expect(issuesOf(condition({ value: 'abc' }))[at]).toBe('incorrect');
    expect(issuesOf(condition({ value: '-1' }))[at]).toBe('minimum');
    expect(issuesOf(condition({ value: '2000000' }))[at]).toBe('maximum');
    expect(issuesOf(condition({ value: '1,5' }))[at]).toBe('precision');
    expect(issuesOf(condition({ measure: 'revenue', value: '1,55' }))).toEqual({});
    expect(issuesOf(condition({ measure: 'revenue', value: '1.555' }))[at]).toBe('precision');
  });

  it('accepts any number for a measure with no limits and no decimals', () => {
    const open: CatalogMeasure = {
      ...measure('visits'),
      id: 'free',
      windows: [],
      min: undefined,
      max: undefined,
      decimals: undefined,
    };
    const free = crmCatalog({ measures: [open] });
    const draft = draftOfOne(condition({ measure: 'free', value: '-99999', window: '' }));
    expect(draftIssues(draft, free, 'segment')).toEqual({});
    const decimal = draftOfOne(condition({ measure: 'free', value: '1.5', window: '' }));
    expect(draftIssues(decimal, free, 'segment')['groups[0].conditions[0].value']).toBe('precision');
  });

  it('checks the upper end of a between and its order', () => {
    const between = (value: string, valueTo: string) =>
      issuesOf(condition({ operator: 'between', value, valueTo }));
    expect(between('1', '')['groups[0].conditions[0].valueTo']).toBe('required');
    expect(between('1', '9')).toEqual({});
    expect(between('1', '1')).toEqual({});
    expect(between('9', '1')['groups[0].conditions[0].valueTo']).toBe('beforeValue');
    // A wrong lower end is reported alone: the order cannot be told.
    expect(between('x', '1')).toEqual({ 'groups[0].conditions[0].value': 'incorrect' });
    // A wrong lower end and a valid upper end: no order issue.
    expect(between('', '3')).toEqual({ 'groups[0].conditions[0].value': 'required' });
  });

  it('asks for at least one value of an enum', () => {
    const status = condition({ measure: 'status', operator: 'in', window: '' });
    expect(issuesOf(status)).toEqual({ 'groups[0].conditions[0].value': 'required' });
    expect(issuesOf({ ...status, values: ['new'] })).toEqual({});
  });

  it('does not ask a value of a yes or no and of a tag condition', () => {
    expect(issuesOf(condition({ measure: 'hasCard', operator: 'is', window: '' }))).toEqual({});
    expect(
      issuesOf(condition({ measure: 'tag', operator: 'has', window: '', param: 't1' })),
    ).toEqual({});
  });

  it('checks the window against the ones the group allows', () => {
    expect(issuesOf(condition({ window: '' }))).toEqual({
      'groups[0].conditions[0].window': 'notAllowed',
    });
    const narrow = crmCatalog({ windows: ['30d'] });
    expect(
      draftIssues(draftOfOne(condition({ window: 'window' })), narrow, 'segment'),
    ).toEqual({ 'groups[0].conditions[0].window': 'notAllowed' });
    expect(draftIssues(draftOfOne(condition({ window: '30d' })), narrow, 'segment')).toEqual({});
  });

  it('asks for the product of a quantity and the tag of a tag condition', () => {
    expect(issuesOf(condition({ measure: 'productQuantity' }))).toEqual({
      'groups[0].conditions[0].param': 'required',
    });
    expect(
      issuesOf(condition({ measure: 'tag', operator: 'has', window: '' })),
    ).toEqual({ 'groups[0].conditions[0].param': 'required' });
  });

  it('reports each condition of each group by its own path', () => {
    const draft: FilterDraft = {
      match: 'all',
      groups: [
        { match: 'all', conditions: [condition()] },
        { match: 'any', conditions: [condition(), condition({ value: '' })] },
      ],
    };
    expect(draftIssues(draft, catalog, 'segment')).toEqual({
      'groups[1].conditions[1].value': 'required',
    });
  });
});

describe('paths of the server', () => {
  it('takes the filter part of a path of a rule or of a segment', () => {
    expect(filterPathOf('rule.filter.groups[0].conditions[1].value')).toBe(
      'groups[0].conditions[1].value',
    );
    expect(filterPathOf('filter.groups[2]')).toBe('groups[2]');
    expect(filterPathOf('rule.filter')).toBeNull();
    expect(filterPathOf('name')).toBeNull();
  });

  it('reads the indexes of a condition path', () => {
    expect(conditionIndexOf('groups[3].conditions[12].value')).toEqual({ group: 3, condition: 12 });
    expect(conditionIndexOf('groups[3]')).toBeNull();
    expect(conditionIndexOf('name')).toBeNull();
  });
});
