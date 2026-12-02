import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, RequestHandler, Response } from 'express';
import type { AppError } from '../../src/shared/http/errors.ts';
import { inputOf } from '../../src/shared/validation/middleware.ts';
import { CRM_BODY_LIMIT, CRM_EXPORT_FORMATS, validateCrmBody, validateCrmExportBody } from '../../src/modules/crm/crm.schemas.ts';
import { STATS_BODY_LIMIT } from '../../src/modules/stats/stats.schemas.ts';

const ID = (n: number): string => n.toString(16).padStart(24, '0');

/** Runs a middleware on a body; returns what the controller would read, or the error. */
function run(middleware: RequestHandler, body: unknown): { value?: unknown; error?: AppError } {
  const res = { locals: {} } as unknown as Response;
  let passed = false;
  try {
    middleware({ body } as Request, res, () => {
      passed = true;
    });
  } catch (error) {
    return { error: error as AppError };
  }
  assert.equal(passed, true);
  return { value: inputOf(res, 'body') };
}
const issues = (middleware: RequestHandler, body: unknown): unknown => run(middleware, body).error?.details;
const query = validateCrmBody();
const card = validateCrmBody(true);
const exporting = validateCrmExportBody();

describe('validateCrmBody', () => {
  it('has the body limit of a statistics query and lets any object through untouched: the search term, the cursor, the limit and the filters are the service\'s to validate', () => {
    assert.equal(CRM_BODY_LIMIT, STATS_BODY_LIMIT);
    const body = { places: [ID(1)], period: { from: '2026-01-01', to: '2026-01-31' }, filters: { search: 'ro', segment: 'champions', $where: 'x' }, limit: 5000, cursor: 'zzz' };
    assert.deepEqual(run(query, body).value, body);
    assert.deepEqual(run(query, {}).value, {});
  });

  it('refuses a missing or non-object body', () => {
    assert.deepEqual(issues(query, undefined), [{ field: '(body)', issue: 'required' }]);
    for (const body of [null, 'x', 5, true, []]) {
      assert.deepEqual(issues(query, body), [{ field: '(body)', issue: 'type' }], JSON.stringify(body));
    }
  });

  it('checks the places and the customers filter as the statistics do, naming the field and never echoing a value', () => {
    assert.deepEqual(issues(query, { places: 'x' }), [{ field: 'places', issue: 'type' }]);
    assert.deepEqual(issues(query, { places: [] }), [{ field: 'places', issue: 'required' }]);
    assert.deepEqual(issues(query, { places: [ID(1), 'SECRET-PLACE'] }), [{ field: 'places.1', issue: 'format' }]);
    assert.deepEqual(issues(query, { filters: { customers: ['nope'] } }), [{ field: 'filters.customers.0', issue: 'format' }]);
    assert.ok(!JSON.stringify(issues(query, { places: ['SECRET-PLACE'] })).includes('SECRET'));
  });

  it('demands a customerId of 24 lowercase hexadecimal characters on the card of a customer, and checks one when it is given elsewhere', () => {
    assert.deepEqual(issues(card, {}), [{ field: 'customerId', issue: 'required' }]);
    assert.deepEqual(run(card, { customerId: ID(171) }).value, { customerId: ID(171) });
    for (const customerId of ['', ID(171).toUpperCase(), `${ID(171)}0`, 'a'.repeat(23), 5, null, { $ne: 1 }, [ID(171)]]) {
      assert.deepEqual(issues(card, { customerId }), [{ field: 'customerId', issue: 'format' }], JSON.stringify(customerId));
      assert.deepEqual(issues(query, { customerId }), [{ field: 'customerId', issue: 'format' }], JSON.stringify(customerId));
    }
    assert.deepEqual(run(query, {}).value, {});
    assert.ok(!JSON.stringify(issues(card, { customerId: 'SECRET-ID' })).includes('SECRET'));
  });

  it('reads only an own member: an inherited customerId is not one', () => {
    const inherited = Object.create({ customerId: 'inherited' }) as Record<string, unknown>;
    assert.deepEqual(issues(card, inherited), [{ field: 'customerId', issue: 'required' }]);
  });
});

describe('validateCrmExportBody', () => {
  it('takes exactly a csv, xlsx or pdf format and a query, and stores the body', () => {
    assert.deepEqual([...CRM_EXPORT_FORMATS], ['csv', 'xlsx', 'pdf']);
    for (const format of CRM_EXPORT_FORMATS) {
      assert.deepEqual(run(exporting, { format, query: {} }).value, { format, query: {} });
    }
    const body = { format: 'csv', query: { places: [ID(1)], filters: { search: 'ro' } } };
    assert.deepEqual(run(exporting, body).value, body);
  });

  it('refuses a missing or non-object body, an unknown key (a report, the layout is fixed), any other format and a missing or bad query', () => {
    assert.deepEqual(issues(exporting, undefined), [{ field: '(body)', issue: 'required' }]);
    assert.deepEqual(issues(exporting, []), [{ field: '(body)', issue: 'type' }]);
    assert.deepEqual(issues(exporting, { query: {} }), [{ field: 'format', issue: 'required' }]);
    assert.deepEqual(issues(exporting, { format: 'csv' }), [{ field: 'query', issue: 'required' }]);
    for (const format of ['docx', 'CSV', 5, null]) {
      assert.deepEqual(issues(exporting, { format, query: {} }), [{ field: 'format', issue: 'unknown' }], String(format));
    }
    assert.deepEqual(issues(exporting, { format: 'csv', query: 'x' }), [{ field: 'query', issue: 'type' }]);
    assert.deepEqual(issues(exporting, { format: 'csv', query: {}, report: {}, extra: 1 }), [{ field: 'report', issue: 'unknown' }, { field: 'extra', issue: 'unknown' }]);
  });

  it('checks the query like a query of the CRM, under query.', () => {
    assert.deepEqual(issues(exporting, { format: 'csv', query: { places: ['SECRET'], customerId: 'SECRET' } }), [{ field: 'query.places.0', issue: 'format' }, { field: 'query.customerId', issue: 'format' }]);
  });
});

describe('validateCrmBody: the tags and the segments of a request', () => {
  const ID1 = ID(1);
  const withFilters = (filters: unknown) => ({ filters });
  const tagIssues = (filters: unknown, middleware: RequestHandler = query, prefix = '') => issues(middleware, middleware === exporting ? { format: 'csv', query: withFilters(filters) } : withFilters(filters));

  it('refuses the members only the backend writes, whatever they hold', () => {
    for (const key of ['tagging', 'earned', 'ruleScopes', 'stale']) {
      assert.deepEqual(issues(query, { [key]: {} }), [{ field: key, issue: 'unknown' }], key);
      assert.deepEqual(issues(exporting, { format: 'csv', query: { [key]: 1 } }), [{ field: `query.${key}`, issue: 'unknown' }], key);
    }
  });

  it('checks the tags filter: an object with a match and 1 to 20 distinct ids', () => {
    assert.equal(run(query, withFilters({ tags: { match: 'any', ids: [ID1] } })).error, undefined);
    assert.deepEqual(tagIssues({ tags: 'x' }), [{ field: 'filters.tags', issue: 'type' }]);
    assert.deepEqual(tagIssues({ tags: [] }), [{ field: 'filters.tags', issue: 'type' }]);
    assert.deepEqual(tagIssues({ tags: { ids: [ID1], extra: 1 , match: 'all' } }), [{ field: 'filters.tags.extra', issue: 'unknown' }]);
    assert.deepEqual(tagIssues({ tags: { ids: [ID1] } }), [{ field: 'filters.tags.match', issue: 'required' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'some', ids: [ID1] } }), [{ field: 'filters.tags.match', issue: 'enum' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'all' } }), [{ field: 'filters.tags.ids', issue: 'required' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'all', ids: 'x' } }), [{ field: 'filters.tags.ids', issue: 'type' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'all', ids: [] } }), [{ field: 'filters.tags.ids', issue: 'required' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'all', ids: Array.from({ length: 21 }, (_, n) => ID(n + 1)) } }), [{ field: 'filters.tags.ids', issue: 'tooMany' }]);
    assert.deepEqual(tagIssues({ tags: { match: 'all', ids: [ID1, 'NOPE', 5, ID1] } }), [{ field: 'filters.tags.ids.1', issue: 'format' }, { field: 'filters.tags.ids.2', issue: 'format' }, { field: 'filters.tags.ids.3', issue: 'incorrect' }]);
  });

  it('checks the id of a segment, and takes the RFM text but never an object', () => {
    assert.equal(run(query, withFilters({ segmentId: ID1 })).error, undefined);
    assert.deepEqual(tagIssues({ segmentId: 'x' }), [{ field: 'filters.segmentId', issue: 'format' }]);
    assert.deepEqual(tagIssues({ segmentId: 7 }), [{ field: 'filters.segmentId', issue: 'type' }]);
    assert.equal(run(query, withFilters({ segment: 'champions' })).error, undefined);
    assert.deepEqual(tagIssues({ segment: { id: ID1 } }), [{ field: 'filters.segment', issue: 'notAllowed' }]);
    assert.deepEqual(issues(exporting, { format: 'csv', query: withFilters({ segment: {} }) }), [{ field: 'query.filters.segment', issue: 'notAllowed' }]);
    assert.equal(run(query, { filters: 'x' }).error, undefined, 'a filters member that is not an object is the service\'s to refuse');
  });
});
