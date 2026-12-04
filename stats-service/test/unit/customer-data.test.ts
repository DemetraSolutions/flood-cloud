import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAdvancedExport, parseAdvancedRequest } from '../../src/advanced/schema.ts';
import { describeCatalog } from '../../src/catalog/describe.ts';
import { buildBodySchemas } from '../../src/catalog/json-schemas.ts';
import { parseCompareExportRequest, parseCompareRequest } from '../../src/compare/compare.schema.ts';
import { AGGREGATE_CRM_PATHS, CRM_PATHS, crmContext } from '../../src/crm/route.ts';
import { parseExportRequest } from '../../src/export/report.schema.ts';
import { ADVANCED_REPORT_GUIDES } from '../../src/guides/advanced-report.ts';
import { aggregateGuide, editedLines } from '../../src/guides/guide.ts';
import { AGGREGATE_GUIDES, GUIDES, guidesFor } from '../../src/guides/guides.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { AGGREGATE_ROUTES, createRoutes } from '../../src/routes.ts';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { context } from '../helpers/semantic.ts';

const ID = '1'.repeat(24);
const queries = [{ id: 'q', measures: ['revenue'] }];
const period = { from: '2026-05-04', to: '2026-05-05' };

/** The problems a validation reports, `[]` when it accepts. */
function problems(run: () => unknown): ErrorDetail[] {
  try {
    run();
    return [];
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    return [...(error.details ?? [])];
  }
}

test('the query: with aggregate customer data the dimension customer and the filter customers are forbidden, with the field only', () => {
  const aggregate = { customerData: 'aggregate' } as const;
  assert.deepEqual(problems(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] }, aggregate)), [{ field: 'queries.0.dimensions.0', issue: 'forbidden' }]);
  // as the second dimension too
  assert.deepEqual(problems(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['place', 'customer'] }] }, aggregate)), [{ field: 'queries.0.dimensions.1', issue: 'forbidden' }]);
  // the filter: present is enough, whatever it holds
  for (const customers of [[ID], [], 'x', null, 5, { $ne: 1 }, ['not-an-id']]) {
    assert.deepEqual(problems(() => parseQueryRequest({ ...period, filters: { customers }, queries }, aggregate)), [{ field: 'filters.customers', issue: 'forbidden' }], JSON.stringify(customers));
  }
  // closed in doubt: no option is aggregate
  assert.deepEqual(problems(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] })), [{ field: 'queries.0.dimensions.0', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseQueryRequest({ ...period, filters: { customers: [ID] }, queries })), [{ field: 'filters.customers', issue: 'forbidden' }]);
  // the rest of the filters and dimensions are as ever
  assert.deepEqual(problems(() => parseQueryRequest({ ...period, filters: { operators: [ID] }, queries: [{ id: 'q', measures: ['customersCount'], dimensions: ['place'] }] }, aggregate)), []);
  // with the full data the customer is read as ever
  const full = { customerData: 'full' } as const;
  assert.deepEqual(problems(() => parseQueryRequest({ ...period, filters: { customers: [ID] }, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] }, full)), []);
  assert.deepEqual(problems(() => parseQueryRequest({ ...period, filters: { customers: [] }, queries }, full)), [{ field: 'filters.customers', issue: 'size' }]);
});

test('the comparison, the advanced report and the exports: the same refusal, on every side and under the prefix of the export', () => {
  const sides = (a: object, b: object): Record<string, unknown> => ({ a: { period: 'today', ...a }, b: { period: 'yesterday', ...b }, queries });
  assert.deepEqual(problems(() => parseCompareRequest(sides({ filters: { customers: [ID] } }, {}), 'aggregate')), [{ field: 'a.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseCompareRequest(sides({}, { filters: { customers: [ID] } }), 'aggregate')), [{ field: 'b.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseCompareRequest({ ...sides({}, {}), queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] }, 'aggregate')).map((detail) => detail.issue), ['forbidden']);
  assert.deepEqual(problems(() => parseCompareRequest(sides({ filters: { customers: [ID] } }, {}))), [{ field: 'a.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseCompareRequest(sides({ filters: { customers: [ID] } }, {}), 'full')), []);

  assert.deepEqual(problems(() => parseAdvancedRequest({ ...period, filters: { customers: [ID] } }, 'aggregate')), [{ field: 'filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseAdvancedRequest({ ...period, filters: { customers: [ID] } })), [{ field: 'filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseAdvancedRequest({ ...period, filters: { operators: [ID] } }, 'aggregate')), []);
  assert.deepEqual(problems(() => parseAdvancedRequest({ ...period, filters: { customers: [ID] } }, 'full')), []);

  // the files: the same schemas
  assert.deepEqual(problems(() => parseAdvancedExport({ format: 'csv', query: { ...period, filters: { customers: [ID] } } }, 'aggregate')), [{ field: 'query.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseAdvancedExport({ format: 'csv', query: { ...period, filters: { customers: [ID] } } }, 'full')), []);
  const exported = { format: 'csv', query: { ...period, filters: { customers: [ID] }, queries } };
  assert.deepEqual(problems(() => parseExportRequest(exported, 'aggregate')).filter((detail) => detail.field.startsWith('query')), [{ field: 'query.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseExportRequest(exported, 'full')).filter((detail) => detail.field.startsWith('query')), []);
  const compared = { format: 'csv', query: sides({ filters: { customers: [ID] } }, {}) };
  assert.deepEqual(problems(() => parseCompareExportRequest(compared, 'aggregate')), [{ field: 'query.a.filters.customers', issue: 'forbidden' }]);
  assert.deepEqual(problems(() => parseCompareExportRequest(compared, 'full')), []);
});

test('the description of the layer for aggregate customer data has no customer dimension, no customer filter and no text about them', () => {
  for (const lang of ['it', 'en']) {
    const full = describeCatalog(lang, 'full');
    const aggregate = describeCatalog(lang, 'aggregate');
    assert.ok(full.dimensions.some((dimension) => dimension.name === 'customer'));
    assert.ok(full.filters.some((filter) => filter.name === 'customers'));
    assert.ok(!aggregate.dimensions.some((dimension) => dimension.name === 'customer'));
    assert.ok(!aggregate.levels.some((level) => level.dimensions.includes('customer' as never)));
    assert.deepEqual(aggregate.filters.map((filter) => filter.name), ['categories', 'operators', 'sentBy', 'freeProduct', 'tgm']);
    assert.equal(aggregate.dimensions.length, full.dimensions.length - 1);
    // the measure that counts them stays: it is an aggregate
    assert.ok(aggregate.measures.some((measure) => measure.name === 'customersCount'));
    // the rules keep every code and lose the words about the filter
    assert.deepEqual(aggregate.request.rules.map((rule) => rule.code), full.request.rules.map((rule) => rule.code));
    const rules = JSON.stringify(aggregate.request.rules);
    assert.ok(!/customers/.test(rules), rules);
    assert.ok(!/customers/.test(aggregate.bodies.advancedReport) && /customers/.test(full.bodies.advancedReport));
    // the schemas
    const text = JSON.stringify(aggregate.schemas);
    assert.ok(!/"customers?"/.test(text), 'no schema has the dimension or the filter of the customers');
    assert.ok(/"customers"/.test(JSON.stringify(full.schemas)) && /"customer"/.test(JSON.stringify(full.schemas)));
    assert.deepEqual(aggregate.schemas, buildBodySchemas('aggregate'));
    // and nothing in the dimensions, the filters or the schemas is called customer(s), by name
    assert.ok(!JSON.stringify([aggregate.dimensions, aggregate.filters, aggregate.levels]).includes('"customer"'));
    assert.ok(!JSON.stringify([aggregate.dimensions, aggregate.filters]).includes('"customers"'));
  }
});

test('the guides for aggregate customer data leave out the customers and the CRM, and the lines about the filter are changed or removed', () => {
  const aggregate = guidesFor('it', 'aggregate');
  const full = guidesFor('it', 'full');
  assert.equal(full.length, GUIDES.length);
  assert.ok(aggregate.length < full.length);
  assert.ok(!aggregate.some((guide) => guide.id.startsWith('customers.') || guide.id.startsWith('crm.')));
  assert.ok(full.some((guide) => guide.id.startsWith('customers.')) && full.some((guide) => guide.id.startsWith('crm.')));
  // what is left is whole: every related guide is in the answer, and every other guide is the same as for the full data
  const ids = new Set(aggregate.map((guide) => guide.id));
  assert.ok(aggregate.every((guide) => guide.related.every((id) => ids.has(id))));
  assert.equal(AGGREGATE_GUIDES.length, aggregate.length);
  for (const lang of ['it', 'en']) {
    for (const guide of guidesFor(lang, 'aggregate')) {
      assert.ok(!/clienti scelti|«Clienti»|customers chosen|«Customers»|né cliente|nor a customer/.test(guide.text), `${guide.id} still speaks of the customers filter`);
    }
  }
  const changed = full.filter((guide) => aggregate.some((other) => other.id === guide.id && other.text !== guide.text)).map((guide) => guide.id);
  assert.deepEqual(changed, ['advancedReport.blocks', 'advancedReport.documents', 'advancedReport.logs']);
});

test('a guide with an aggregate text gives it; a line to edit that is not in the text is a defect', () => {
  const guide = { id: 'a.b', title: { it: 'T', en: 'T' }, text: { it: 'uno\ndue', en: 'one\ntwo' }, related: [], aggregate: { text: { it: 'uno', en: 'one' } } };
  assert.deepEqual(aggregateGuide(guide), { id: 'a.b', title: guide.title, text: { it: 'uno', en: 'one' }, related: [] });
  const { aggregate: _own, ...plain } = guide;
  assert.equal(aggregateGuide(plain), plain);
  assert.deepEqual(editedLines(guide.text, [{ from: { it: 'due', en: 'two' }, to: null }]), { it: 'uno', en: 'one' });
  assert.deepEqual(editedLines(guide.text, [{ from: { it: 'due', en: 'two' }, to: { it: 'tre', en: 'three' } }]), { it: 'uno\ntre', en: 'one\nthree' });
  assert.throws(() => editedLines(guide.text, [{ from: { it: 'quattro', en: 'four' }, to: null }]), /guide line not found: quattro/);
  assert.throws(() => editedLines(guide.text, [{ from: { it: 'due', en: 'four' }, to: null }]), /guide line not found: four/);
  assert.ok(ADVANCED_REPORT_GUIDES.some((one) => one.aggregate !== undefined));
});

/** The routes a token with aggregate customer data may call: written here as a list of its own, so that a new route needs a decision in two places. */
const SAFE_WITH_AGGREGATE = [
  '/internal/v1/catalog',
  '/internal/v1/guides',
  '/internal/v1/query',
  '/internal/v1/query/stream',
  '/internal/v1/views',
  '/internal/v1/views/stream',
  '/internal/v1/advanced-report',
  '/internal/v1/advanced-report/stream',
  '/internal/v1/compare',
  '/internal/v1/compare/stream',
  '/internal/v1/crm/trends',
  '/internal/v1/crm/trends/stream',
];

test('inventory of the routes: every one refuses a token with aggregate customer data, except the explicit list of safe ones', async () => {
  const routes = createRoutes(undefined as never, { queryMaxTimeMs: 1000 });
  assert.deepEqual([...AGGREGATE_ROUTES].sort(), [...SAFE_WITH_AGGREGATE].sort());
  assert.ok(routes.length > SAFE_WITH_AGGREGATE.length);
  const refused: string[] = [];
  for (const route of routes) {
    if (SAFE_WITH_AGGREGATE.includes(route.path)) {
      continue;
    }
    // the databases are not even given: the refusal is before anything is read
    const input = { context: context({ customerData: 'aggregate', userLabels: 'userName' }), body: {}, signal: new AbortController().signal, requestId: 'r' };
    await assert.rejects(Promise.resolve().then(() => route.handler(input)), (error: unknown) => error instanceof HttpError && error.status === 401 && error.code === 'UNAUTHORIZED');
    refused.push(route.path);
  }
  // the exports and the whole CRM
  assert.ok(refused.includes('/internal/v1/export') && refused.includes('/internal/v1/export/stream'));
  assert.ok(refused.includes('/internal/v1/advanced-report/export') && refused.includes('/internal/v1/compare/export/stream'));
  // every route of the CRM but the trends
  assert.equal(refused.filter((path) => path.startsWith('/internal/v1/crm/')).length, Object.keys(CRM_PATHS).length - 2);
  assert.equal(refused.length + SAFE_WITH_AGGREGATE.length, routes.length);
});

test('the CRM door has its own allowlist by path: the trends answer to aggregate customer data only, every other path to full only', () => {
  assert.deepEqual([...AGGREGATE_CRM_PATHS].sort(), [CRM_PATHS.trends, CRM_PATHS.trendsStream].sort());
  const crm = { contactData: true, margin: true, profilingMonths: 12 };
  const aggregate = { ...context({ family: 'crm', crm, customerData: 'aggregate', userLabels: 'userName' }) };
  const full = { ...aggregate, customerData: 'full' as const, userLabels: 'full' as const };
  for (const path of Object.values(CRM_PATHS)) {
    const trends = AGGREGATE_CRM_PATHS.has(path);
    assert.equal(crmContext(trends ? aggregate : full, path).crm.profilingMonths, 12, path);
    assert.throws(() => crmContext(trends ? full : aggregate, path), (error: unknown) => error instanceof HttpError && error.status === 401, path);
  }
});
