import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { inputOf } from '../../src/shared/validation/middleware.ts';
import { bodyIssues, statsPlacesOf, statsShapeOf, statsUmBody, validateStatsBody, validateStatsExportBody } from '../../src/modules/stats/stats.schemas.ts';
import { validate } from '../../src/shared/validation/schema.ts';

const ID = (n: number): string => n.toString(16).padStart(24, '0');

/** Runs the middleware on a body; returns what the controller would read, or the error. */
function run(body: unknown): { value?: unknown; error?: AppError } {
  const res = { locals: {} } as unknown as Response;
  try {
    validateStatsBody()({ body } as Request, res, () => undefined);
  } catch (error) {
    return { error: error as AppError };
  }
  return { value: inputOf(res, 'body') };
}
const issues = (body: unknown): unknown => run(body).error?.details;

describe('validateStatsBody', () => {
  it('lets a JSON object through untouched: the catalog is the statistics service\'s, not repeated here', () => {
    const body = { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'q', measures: ['whatever'] }], unknownToTheBackend: { $where: 'x' } };
    assert.deepEqual(run(body).value, body);
    assert.deepEqual(run({ places: [ID(1), ID(2)] }).value, { places: [ID(1), ID(2)] });
    assert.deepEqual(run({}).value, {});
  });

  it('refuses a missing or non-object body', () => {
    assert.deepEqual(issues(undefined), [{ field: '(body)', issue: 'required' }]);
    for (const body of [null, 'x', 5, true, []]) {
      assert.deepEqual(issues(body), [{ field: '(body)', issue: 'type' }], JSON.stringify(body));
    }
  });

  it('refuses a places that is not a list of 1 to 1000 distinct ids of 24 lowercase hexadecimal characters, naming the entry and never echoing it', () => {
    assert.deepEqual(issues({ places: 'x' }), [{ field: 'places', issue: 'type' }]);
    assert.deepEqual(issues({ places: null }), [{ field: 'places', issue: 'type' }]);
    assert.deepEqual(issues({ places: [] }), [{ field: 'places', issue: 'required' }]);
    assert.deepEqual(issues({ places: Array.from({ length: 1001 }, (_unused, n) => ID(n + 1)) }), [{ field: 'places', issue: 'tooMany' }]);
    assert.equal(run({ places: Array.from({ length: 1000 }, (_unused, n) => ID(n + 1)) }).error, undefined);
    assert.deepEqual(issues({ places: [ID(1), 'ABCDEF012345678901234567', 5, null, { $ne: 1 }, ID(1), 'g'.repeat(24), ID(2) + '0'] }), [
      { field: 'places.1', issue: 'format' },
      { field: 'places.2', issue: 'format' },
      { field: 'places.3', issue: 'format' },
      { field: 'places.4', issue: 'format' },
      { field: 'places.5', issue: 'format' },
      { field: 'places.6', issue: 'format' },
      { field: 'places.7', issue: 'format' },
    ]);
    assert.equal(run({ places: ['SECRET'] }).error?.code, 'VALIDATION_ERROR');
    assert.equal(JSON.stringify(run({ places: ['SECRET'] }).error?.details).includes('SECRET'), false);
  });
});

/** Runs the export middleware on a body. */
function runExport(body: unknown): { value?: unknown; error?: AppError } {
  const res = { locals: {} } as unknown as Response;
  try {
    validateStatsExportBody()({ body } as Request, res, () => undefined);
  } catch (error) {
    return { error: error as AppError };
  }
  return { value: inputOf(res, 'body') };
}
const exportIssues = (body: unknown): unknown => runExport(body).error?.details;
const EXPORT = { format: 'csv', query: { from: '2026-11-01', to: '2026-11-30', queries: [] }, report: { title: 'x', sections: [] } };

describe('validateStatsExportBody', () => {
  it('lets a body of the right minimum form through untouched, for every format', () => {
    for (const format of ['csv', 'xlsx', 'pdf']) {
      assert.deepEqual(runExport({ ...EXPORT, format }).value, { ...EXPORT, format });
    }
    assert.equal(runExport({ ...EXPORT, query: { places: [ID(1)] } }).error, undefined);
  });

  it('refuses a missing or non-object body', () => {
    assert.deepEqual(exportIssues(undefined), [{ field: '(body)', issue: 'required' }]);
    for (const body of [null, 'x', 5, []]) {
      assert.deepEqual(exportIssues(body), [{ field: '(body)', issue: 'type' }], JSON.stringify(body));
    }
  });

  it('refuses unknown keys, a missing or unknown format, and a query or report that is missing or not an object', () => {
    assert.deepEqual(exportIssues({}), [
      { field: 'format', issue: 'required' },
      { field: 'query', issue: 'required' },
      { field: 'report', issue: 'required' },
    ]);
    assert.deepEqual(exportIssues({ ...EXPORT, extra: 1, format: 'docx' }), [
      { field: 'extra', issue: 'unknown' },
      { field: 'format', issue: 'unknown' },
    ]);
    for (const format of [5, null, ['csv'], 'CSV']) {
      assert.deepEqual(exportIssues({ ...EXPORT, format }), [{ field: 'format', issue: 'unknown' }], JSON.stringify(format));
    }
    for (const value of ['x', 5, null, []]) {
      assert.deepEqual(exportIssues({ ...EXPORT, query: value, report: value }), [{ field: 'query', issue: 'type' }, { field: 'report', issue: 'type' }], JSON.stringify(value));
    }
  });

  it('checks the places of the query as a query does, under query.places', () => {
    const query = (places: unknown) => ({ ...EXPORT, query: { places } });
    assert.deepEqual(exportIssues(query('x')), [{ field: 'query.places', issue: 'type' }]);
    assert.deepEqual(exportIssues(query([])), [{ field: 'query.places', issue: 'required' }]);
    assert.deepEqual(exportIssues(query(Array.from({ length: 1001 }, (_unused, n) => ID(n + 1)))), [{ field: 'query.places', issue: 'tooMany' }]);
    assert.deepEqual(exportIssues(query([ID(1), 'nope', ID(1)])), [{ field: 'query.places.1', issue: 'format' }, { field: 'query.places.2', issue: 'format' }]);
  });
});

describe('statsUmBody', () => {
  it('accepts a PIN of 3 to 6 digits and nothing else, and no other key', () => {
    for (const pin of ['123', '1234', '123456', '000']) {
      assert.deepEqual(validate(statsUmBody, { pin }, '(body)'), { pin });
    }
    for (const body of [{}, { pin: '12' }, { pin: '1234567' }, { pin: 'abcd' }, { pin: 1234 }, { pin: null }, { pin: '1234', extra: 1 }, { pin: ' 1234' }]) {
      assert.throws(() => validate(statsUmBody, body, '(body)'), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR', JSON.stringify(body));
    }
  });
});

/** Runs a middleware on a body; returns what the controller would read, or the error. */
function runWith(middleware: RequestHandler, body: unknown): { value?: unknown; error?: AppError } {
  const res = { locals: {} } as unknown as Response;
  try {
    middleware({ body } as Request, res, () => undefined);
  } catch (error) {
    return { error: error as AppError };
  }
  return { value: inputOf(res, 'body') };
}

describe('the filter by customers of a query', () => {
  const customers = (value: unknown): unknown => run({ filters: { customers: value } }).error?.details;
  it('lets 1 to 50 distinct ids through, and everything else of the filters to the statistics service', () => {
    assert.equal(run({ filters: { customers: [ID(1), ID(2)] } }).error, undefined);
    assert.equal(run({ filters: { customers: Array.from({ length: 50 }, (_unused, n) => ID(n + 1)) } }).error, undefined);
    for (const filters of [undefined, {}, { operators: [ID(1)] }, 'x', null, [], 5]) {
      assert.equal(run({ filters }).error, undefined, JSON.stringify(filters));
    }
    assert.equal(run({ filters: { __proto__: { customers: 'x' } } }).error, undefined, 'a prototype member is not a member');
  });

  it('refuses a customers that is not a list, is empty, is too long or holds anything but distinct lowercase ids, never echoing a value', () => {
    assert.deepEqual(customers('x'), [{ field: 'filters.customers', issue: 'type' }]);
    assert.deepEqual(customers(null), [{ field: 'filters.customers', issue: 'type' }]);
    assert.deepEqual(customers([]), [{ field: 'filters.customers', issue: 'required' }]);
    assert.deepEqual(customers(Array.from({ length: 51 }, (_unused, n) => ID(n + 1))), [{ field: 'filters.customers', issue: 'tooMany' }]);
    assert.deepEqual(customers([ID(1), { $ne: 1 }, 'ABCDEF012345678901234567', ID(1), 5]), [
      { field: 'filters.customers.1', issue: 'format' },
      { field: 'filters.customers.2', issue: 'format' },
      { field: 'filters.customers.3', issue: 'format' },
      { field: 'filters.customers.4', issue: 'format' },
    ]);
  });

  it('is checked in an export under query.filters.customers, together with the places', () => {
    const query = { places: 'x', filters: { customers: [] } };
    assert.deepEqual(exportIssues({ ...EXPORT, query }), [{ field: 'query.places', issue: 'type' }, { field: 'query.filters.customers', issue: 'required' }]);
  });
});

describe('the body of a comparison', () => {
  const compare = validateStatsBody('compare');
  const issuesOf = (body: unknown): unknown => runWith(compare, body).error?.details;
  const SIDE = { from: '2026-11-01', to: '2026-11-30' };

  it('lets two objects a and b through untouched, with or without places', () => {
    const body = { a: { ...SIDE, places: [ID(1)] }, b: { ...SIDE }, queries: [{ id: 'q' }] };
    assert.deepEqual(runWith(compare, body).value, body);
  });

  it('refuses a body that is missing, not an object, or has an a or a b that is missing or not an object', () => {
    assert.deepEqual(issuesOf(undefined), [{ field: '(body)', issue: 'required' }]);
    assert.deepEqual(issuesOf([]), [{ field: '(body)', issue: 'type' }]);
    assert.deepEqual(issuesOf({}), [{ field: 'a', issue: 'required' }, { field: 'b', issue: 'required' }]);
    assert.deepEqual(issuesOf({ a: 'x', b: [] }), [{ field: 'a', issue: 'type' }, { field: 'b', issue: 'type' }]);
  });

  it('checks the places and the customers of both sides, under a. and b.', () => {
    assert.deepEqual(issuesOf({ a: { places: [] }, b: { places: [ID(1), 'nope'], filters: { customers: 'x' } } }), [
      { field: 'a.places', issue: 'required' },
      { field: 'b.places.1', issue: 'format' },
      { field: 'b.filters.customers', issue: 'type' },
    ]);
  });

  it('checks an export the same way, under query.a. and query.b., with the report optional', () => {
    const exporter = validateStatsExportBody('compare', false);
    const body = { format: 'pdf', query: { a: SIDE, b: { ...SIDE, places: [ID(2)] } } };
    assert.deepEqual(runWith(exporter, body).value, body);
    assert.equal(runWith(exporter, { ...body, report: { title: 'x' } }).error, undefined);
    assert.deepEqual(runWith(exporter, { ...body, report: 5 }).error?.details, [{ field: 'report', issue: 'type' }]);
    assert.deepEqual(runWith(exporter, { format: 'csv', query: { a: { places: 'x' }, b: 1 } }).error?.details, [{ field: 'query.a.places', issue: 'type' }, { field: 'query.b', issue: 'type' }]);
    assert.deepEqual(runWith(exporter, { format: 'csv' }).error?.details, [{ field: 'query', issue: 'required' }]);
    assert.deepEqual(runWith(validateStatsExportBody(), { format: 'csv', query: {} }).error?.details, [{ field: 'report', issue: 'required' }]);
  });
});

describe('statsPlacesOf', () => {
  it('is the places of a query, and for a comparison the union of both sides, open when either names none', () => {
    assert.deepEqual(statsPlacesOf('single', { places: [ID(1)] }), { named: [ID(1)], open: false, fields: ['places'] });
    assert.deepEqual(statsPlacesOf('single', {}), { named: [], open: true, fields: ['places'] });
    assert.deepEqual(statsPlacesOf('compare', { a: { places: [ID(1), ID(2)] }, b: { places: [ID(2), ID(3)] } }), { named: [ID(1), ID(2), ID(3)], open: false, fields: ['a.places', 'b.places'] });
    assert.deepEqual(statsPlacesOf('compare', { a: { places: [ID(1)] }, b: {} }), { named: [ID(1)], open: true, fields: ['a.places', 'b.places'] });
    assert.deepEqual(statsPlacesOf('compare', { a: {}, b: { places: [ID(1)] } }), { named: [ID(1)], open: true, fields: ['a.places', 'b.places'] });
    assert.deepEqual(statsPlacesOf('compare', { a: {}, b: {} }), { named: [], open: true, fields: ['a.places', 'b.places'] });
  });
});

describe('the shape of a named view', () => {
  const view = (body: unknown): unknown => bodyIssues(body as object, 'view', '');
  const SIDE = { from: '2026-11-01', to: '2026-11-30' };

  it('lets through a view of one period and one of two sides, with the params as plain values', () => {
    assert.deepEqual(view({ view: 'abc', params: { measure: 'revenue' }, period: 'thisMonth', places: [ID(1)] }), []);
    assert.deepEqual(view({ view: 'margins' }), []);
    assert.deepEqual(view({ view: 'compareWaterfalls', tables: true, a: { ...SIDE, places: [ID(1)], filters: { operators: [ID(9)] } }, b: SIDE }), []);
    assert.deepEqual(view({ view: 'growth', reference: 'previous', tables: false }), []);
  });

  it('is the structure of the two perimeters: both sides or none, and no places at the top level beside them', () => {
    assert.deepEqual(view({ a: SIDE }), [{ field: 'b', issue: 'required' }]);
    assert.deepEqual(view({ b: SIDE }), [{ field: 'a', issue: 'required' }]);
    assert.deepEqual(view({ a: 5, b: [] }), [{ field: 'a', issue: 'type' }, { field: 'b', issue: 'type' }]);
    assert.deepEqual(view({ a: SIDE, b: SIDE, places: [ID(1)] }), [{ field: 'places', issue: 'forbidden' }]);
    assert.deepEqual(view({ a: SIDE, b: SIDE, places: 'x' }), [{ field: 'places', issue: 'forbidden' }]);
    assert.deepEqual(view({ a: { places: ['x'] }, b: { places: [] } }), [{ field: 'a.places.0', issue: 'format' }, { field: 'b.places', issue: 'required' }]);
    assert.deepEqual(view({ places: [ID(1), ID(1)] }), [{ field: 'places.1', issue: 'format' }]);
    assert.deepEqual(bodyIssues({ a: { places: 5 }, b: {} }, 'view', 'query.'), [{ field: 'query.a.places', issue: 'type' }]);
  });

  it('refuses the customers of a filter and any queries, at the top level and in each side, and never checks the ids it refuses', () => {
    assert.deepEqual(view({ filters: { customers: [ID(1)] } }), [{ field: 'filters.customers', issue: 'forbidden' }]);
    assert.deepEqual(view({ filters: { customers: 'x' } }), [{ field: 'filters.customers', issue: 'forbidden' }]);
    assert.deepEqual(view({ queries: [] }), [{ field: 'queries', issue: 'forbidden' }]);
    assert.deepEqual(view({ filters: 5, queries: 5 }), [{ field: 'queries', issue: 'forbidden' }]);
    assert.deepEqual(view({ a: { filters: { customers: [] }, queries: [] }, b: { filters: { customers: [] }, queries: [{ id: 'x' }] } }), [
      { field: 'a.queries', issue: 'forbidden' },
      { field: 'a.filters.customers', issue: 'forbidden' },
      { field: 'b.queries', issue: 'forbidden' },
      { field: 'b.filters.customers', issue: 'forbidden' },
    ]);
  });

  it('refuses params that are not an object of plain values: no key with a dollar, no object or list as a value', () => {
    assert.deepEqual(view({ params: 'x' }), [{ field: 'params', issue: 'type' }]);
    assert.deepEqual(view({ params: [] }), [{ field: 'params', issue: 'type' }]);
    assert.deepEqual(view({ params: { $where: 'x', measure: { $ne: 'margin' }, other: ['a'], fine: null, n: 1, s: 'x', b: true } }), [
      { field: 'params.$where', issue: 'forbidden' },
      { field: 'params.measure', issue: 'type' },
      { field: 'params.other', issue: 'type' },
    ]);
    assert.deepEqual(view({ params: { ['k'.repeat(100) + '$']: 1, ['$' + 'k'.repeat(100)]: 1 } }), [{ field: `params.${'$' + 'k'.repeat(63)}`, issue: 'forbidden' }]);
  });

  it('has tables a boolean when it is there', () => {
    assert.deepEqual(view({ tables: 'yes' }), [{ field: 'tables', issue: 'type' }]);
    assert.deepEqual(view({ tables: null }), [{ field: 'tables', issue: 'type' }]);
  });

  it('is read for its places as one query, or as the two sides when both are there', () => {
    assert.deepEqual(statsPlacesOf('view', { places: [ID(1)] }), { named: [ID(1)], open: false, fields: ['places'] });
    assert.deepEqual(statsPlacesOf('view', {}), { named: [], open: true, fields: ['places'] });
    assert.deepEqual(statsPlacesOf('view', { a: { places: [ID(1), ID(2)] }, b: { places: [ID(2), ID(3)] } }), { named: [ID(1), ID(2), ID(3)], open: false, fields: ['a.places', 'b.places'] });
    assert.deepEqual(statsPlacesOf('view', { a: { places: [ID(1)] }, b: {} }), { named: [ID(1)], open: true, fields: ['a.places', 'b.places'] });
    assert.deepEqual(statsPlacesOf('view', { a: {}, b: { places: [ID(1)] } }), { named: [ID(1)], open: true, fields: ['a.places', 'b.places'] });
  });

  it('gives a shape to every resource of the service', () => {
    assert.deepEqual(['query', 'advanced-report', 'compare', 'views'].map((resource) => statsShapeOf(resource as never)), ['single', 'single', 'compare', 'view']);
    assert.equal(statsShapeOf(undefined), 'single');
  });

  it('is the middleware of the routes of the views: the body it stores, or the problems of the shape', () => {
    const body = { view: 'abc', period: 'today', places: [ID(1)] };
    const ok = { locals: {} } as unknown as Response;
    validateStatsBody('view')({ body } as Request, ok, () => undefined);
    assert.deepEqual(inputOf(ok, 'body'), body);
    assert.throws(
      () => validateStatsBody('view')({ body: { view: 'abc', filters: { customers: [ID(1)] } } } as Request, { locals: {} } as unknown as Response, () => undefined),
      (error: AppError) => error.code === 'VALIDATION_ERROR' && JSON.stringify(error.details) === JSON.stringify([{ field: 'filters.customers', issue: 'forbidden' }]),
    );
  });
});
