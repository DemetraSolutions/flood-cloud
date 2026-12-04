import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { MAX_PAGE_DAYS, MAX_PAGE_PLACE_DAYS } from '../../src/advanced/execute.ts';
import { CATALOG_PATH, createCatalogRoutes } from '../../src/catalog/catalog.route.ts';
import { describeCatalog, descriptionLang } from '../../src/catalog/describe.ts';
import type { CatalogDescription } from '../../src/catalog/describe.ts';
import { buildBodySchemas } from '../../src/catalog/json-schemas.ts';
import { DIMENSION_TEXTS, MEASURE_TEXTS, RULE_TEXTS } from '../../src/catalog/texts.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { DIMENSIONS, DIMENSION_NAMES, MEASURES, MEASURE_NAMES } from '../../src/semantic/catalog.ts';
import { MAX_LIMIT } from '../../src/semantic/compile.ts';
import { MAX_DIMENSIONS, MAX_MEASURES, MAX_PERIOD_DAYS, MAX_QUERIES, parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { call } from '../helpers/harness.ts';

let server: StatsServer;
let base: string;
const clock = { now: Date.now() };

before(async () => {
  server = createStatsServer({
    router: createRouter(createCatalogRoutes()),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: async () => undefined,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 10_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${await server.listen(0, '127.0.0.1')}`;
});
after(async () => {
  await server.close(1000);
});

const ask = (ctx: Record<string, unknown> = {}, body = '{}') => call({ base, clock }, CATALOG_PATH, { body, token: { target: CATALOG_PATH, body, ctx } });
const catalogOf = async (ctx: Record<string, unknown>): Promise<CatalogDescription> => ((await ask(ctx)).json as { data: CatalogDescription }).data;

test('every measure and dimension of the catalog is described, in both languages, and nothing else', () => {
  assert.deepEqual(Object.keys(MEASURE_TEXTS).sort(), [...MEASURE_NAMES].sort());
  assert.deepEqual(Object.keys(DIMENSION_TEXTS).sort(), [...DIMENSION_NAMES].sort());
  for (const { text } of Object.values(MEASURE_TEXTS)) {
    assert.ok(text.it.length > 10 && text.en.length > 10);
  }
  for (const { text, values } of Object.values(DIMENSION_TEXTS)) {
    assert.ok(text.it.length > 10 && text.en.length > 10);
    for (const entry of values ?? []) {
      assert.ok(entry.text.it !== '' && entry.text.en !== '');
    }
  }
});

test('the route answers the description in the language of the token, English for any other', async () => {
  const answer = await ask({ lang: 'it' });
  assert.equal(answer.status, 200);
  const italian = (answer.json as { data: CatalogDescription }).data;
  assert.equal(italian.lang, 'it');
  assert.match(italian.measures.find((measure) => measure.name === 'revenue')?.description ?? '', /al netto dei resi/);
  const english = await catalogOf({ lang: 'fr' });
  assert.equal(english.lang, 'en');
  assert.match(english.measures.find((measure) => measure.name === 'revenue')?.description ?? '', /net of refunds/);
  assert.equal(descriptionLang('it'), 'it');
  assert.equal(descriptionLang('en'), 'en');
  assert.equal(descriptionLang('de'), 'en');
  assert.equal(english.measures.length, MEASURE_NAMES.length);
  assert.equal(english.dimensions.length, DIMENSION_NAMES.length);
});

test('a body that is not empty is refused, the token is required', async () => {
  const refused = await ask({}, JSON.stringify({ groupId: 'x' }));
  assert.equal(refused.status, 422);
  assert.deepEqual((refused.json as { error: { details: unknown } }).error.details, [{ field: 'groupId', issue: 'unknown' }]);
  const noToken = await call({ base, clock }, CATALOG_PATH, { token: false });
  assert.equal(noToken.status, 401);
});

test('measures: level, kind, additivity and requirements come from the catalog', async () => {
  const { measures } = await catalogOf({});
  const by = (name: string) => measures.find((measure) => measure.name === name);
  assert.deepEqual(by('revenue'), { name: 'revenue', level: 'sale', kind: 'amount', additive: true, population: 'normal', safeWithExpandingDimensions: false, description: by('revenue')?.description });
  for (const name of ['averageTicket', 'averageDiscount', 'averagePerCover', 'customersCount']) {
    assert.equal(by(name)?.additive, false, name);
  }
  for (const name of ['collected', 'discount', 'lineTax', 'marginAverage', 'salesCount']) {
    assert.equal(by(name)?.additive, true, name);
  }
  assert.equal(by('paymentAmount')?.requiresDimension, 'paymentChannel');
  assert.equal(by('paymentAmount')?.safeWithExpandingDimensions, true);
  assert.equal(by('canceledAmount')?.population, 'canceled');
  assert.equal(by('invoiceCount')?.documentType, 'invoice');
  assert.equal(by('creditNotesAmount')?.documentType, 'credit-note');
  assert.equal(by('quantity')?.kind, 'quantity');
  assert.equal(by('salesCount')?.kind, 'count');
  for (const name of MEASURE_NAMES) {
    assert.equal(by(name)?.level, MEASURES[name].level);
  }
});

test('dimensions: levels, labels, expansion, values and fields come from the catalog', async () => {
  const { dimensions, levels } = await catalogOf({});
  const by = (name: string) => dimensions.find((dimension) => dimension.name === name);
  assert.deepEqual(by('day')?.allowedLevels, ['sale', 'line', 'document', 'win', 'log']);
  assert.equal(by('day')?.temporal, true);
  for (const name of ['week', 'month']) {
    assert.deepEqual(by(name)?.allowedLevels, ['sale', 'line', 'document', 'win', 'log'], name);
    assert.deepEqual([by(name)?.temporal, by(name)?.fields], [true, [name]], name);
  }
  assert.deepEqual(by('timeSlot')?.allowedLevels, ['sale', 'line']);
  assert.equal(by('timeSlot')?.labelled, false);
  assert.equal(by('place')?.labelled, true);
  assert.equal(by('device')?.labelled, true);
  assert.deepEqual(by('paymentChannel')?.allowedLevels, ['sale']);
  assert.equal(by('paymentChannel')?.expandsSales, true);
  assert.deepEqual(by('paymentChannel')?.values?.map((entry) => entry.value), ['cash', 'electronic', 'cheque', 'tickets', 'unpaid', 'fidelityCredit']);
  assert.deepEqual(by('product')?.allowedLevels, ['line']);
  assert.deepEqual(by('product')?.fields, ['product', 'productCode', 'productName']);
  assert.deepEqual(by('specificPayment')?.fields, ['specificPayment', 'specificPaymentType']);
  assert.deepEqual(by('invoiceType')?.allowedLevels, ['document']);
  assert.equal(by('invoiceType')?.documentType, 'invoice');
  assert.deepEqual(by('winProduct')?.allowedLevels, ['win']);
  assert.deepEqual(by('weekday')?.values?.map((entry) => entry.value), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(by('revenue'), undefined);
  assert.equal(by('hour')?.values, undefined);
  assert.deepEqual(levels.map((level) => level.name), ['sale', 'line', 'document', 'win', 'log']);
  assert.ok(levels.find((level) => level.name === 'log')?.dimensions.includes('operator'));
  assert.ok(!levels.find((level) => level.name === 'log')?.dimensions.includes('product'));
  // every dimension is allowed at the level that owns it
  for (const name of DIMENSION_NAMES) {
    assert.ok(by(name)?.allowedLevels.includes(DIMENSIONS[name].level), name);
  }
});

test('the allowed levels agree with what the query validation accepts', async () => {
  const { dimensions, measures } = await catalogOf({});
  const sample: Record<string, string> = { sale: 'revenue', line: 'quantity', document: 'creditNotesAmount', win: 'winsAmount', log: 'logPriceChanges' };
  for (const dimension of dimensions) {
    for (const level of ['sale', 'line', 'document', 'win', 'log'] as const) {
      // a measure of the level that does not need a dimension nor a document type of its own
      const measure = dimension.documentType === 'invoice' && level === 'document' ? 'invoiceCount' : (sample[level] as string);
      const accepted = (() => {
        try {
          parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures: [measure], dimensions: [dimension.name] }] }, { customerData: 'full' });
          return true;
        } catch {
          return false;
        }
      })();
      // expanding dimensions are allowed with the measures that can take them: only compare the cases that are not about expansion
      if (dimension.expandsSales && !dimension.allowedLevels.includes(level)) {
        assert.equal(accepted, false, `${dimension.name}/${level}`);
      } else if (!dimension.expandsSales) {
        assert.equal(accepted, dimension.allowedLevels.includes(level), `${dimension.name}/${level}`);
      }
    }
  }
  assert.ok(measures.length > 0);
});

test('limits, periods and rules come from the code that validates', async () => {
  const { request, filters, bodies } = await catalogOf({});
  assert.equal(request.period.maxDays, MAX_PERIOD_DAYS);
  assert.equal(request.period.maxDays, 366);
  assert.deepEqual(request.period.relativePeriods.map((period) => period.name), ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'previousMonth', 'thisYear']);
  assert.equal(request.period.relativePeriods.find((period) => period.name === 'thisYear')?.maxDays, 366);
  assert.equal(request.limits.maxQueries, MAX_QUERIES);
  assert.equal(request.limits.maxMeasuresPerQuery, MAX_MEASURES);
  assert.equal(request.limits.maxDimensionsPerQuery, MAX_DIMENSIONS);
  assert.equal(request.limits.maxRowsPerQuery, MAX_LIMIT);
  assert.equal(request.limits.advancedReportMaxDays, MAX_PAGE_DAYS);
  assert.equal(request.limits.advancedReportMaxPlaceDays, MAX_PAGE_PLACE_DAYS);
  assert.equal(request.othersValue, '__others__');
  assert.ok(new RegExp(request.limits.queryIdPattern).test('ok_id-1'));
  assert.deepEqual(request.rules.map((rule) => rule.code), Object.keys(RULE_TEXTS));
  // the numbers written in the texts are the numbers of the code
  const text = JSON.stringify({ request, bodies });
  for (const number of ['366', '1000', '40', String(MAX_PAGE_DAYS), String(MAX_PAGE_PLACE_DAYS)]) {
    assert.ok(text.includes(number), number);
  }
  assert.deepEqual(filters.map((filter) => filter.name), ['categories', 'operators', 'customers', 'sentBy', 'freeProduct', 'tgm']);
  assert.deepEqual(filters.find((filter) => filter.name === 'categories')?.shape, { type: 'ids', min: 1, max: 50, format: 'objectId (24 lowercase hex)' });
  assert.deepEqual(filters.find((filter) => filter.name === 'tgm')?.levels, ['line', 'win']);
  assert.match(bodies.compare, /b - a/);
});

test('every rule code is an issue the query validation can produce', () => {
  const issuesOf = (body: Record<string, unknown>): string[] => {
    try {
      parseQueryRequest({ period: 'today', ...body });
      return [];
    } catch (error) {
      return ((error as { details: Array<{ issue: string }> }).details).map((detail) => detail.issue);
    }
  };
  const produced = new Set<string>([
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue', 'quantity'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'], dimensions: ['product'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['quantity'] }], filters: {} }).concat(issuesOf({ queries: [{ id: 'q', measures: ['revenue'] }], filters: { categories: ['a'.repeat(24)] } })),
    ...issuesOf({ queries: [{ id: 'q', measures: ['quantity'], dimensions: ['paymentChannel'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['paymentAmount'] }] }).map((issue) => (issue.endsWith('Requires:paymentChannel') ? 'paymentAmountRequires' : issue)),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'], dimensions: ['paymentChannel', 'specificPayment'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['creditNotesAmount'], dimensions: ['product'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['creditNotesAmount'], dimensions: ['invoiceType'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['winsAmount'], dimensions: ['product'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'], dimensions: ['winProduct'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'], dimensions: ['invoiceType'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['logPriceChanges'], dimensions: ['product'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day', 'week'] }] }),
    ...issuesOf({ queries: [{ id: 'q', measures: ['revenue'] }], from: '2020-01-01', to: '2026-01-01', period: undefined }),
  ]);
  for (const code of Object.keys(RULE_TEXTS)) {
    assert.ok(produced.has(code), code);
  }
});

test('the JSON Schemas carry the enums of the catalog and the limits of the validation', async () => {
  const { schemas } = await catalogOf({});
  assert.deepEqual(schemas, buildBodySchemas('full'));
  const queryItems = ((schemas.query['properties'] as Record<string, { items: { properties: Record<string, { items?: { enum: string[] }; maximum?: number }> } }>)['queries'] as { items: { properties: Record<string, { items?: { enum: string[] }; maximum?: number }> } }).items.properties;
  assert.deepEqual(queryItems['measures']?.items?.enum, MEASURE_NAMES);
  assert.deepEqual(queryItems['dimensions']?.items?.enum, DIMENSION_NAMES);
  assert.equal(queryItems['limit']?.maximum, MAX_LIMIT);
  assert.deepEqual(schemas.query['required'], ['queries']);
  assert.deepEqual(schemas.compare['required'], ['a', 'b', 'queries']);
  // only side A may refer to the period of B
  const sides = (schemas.compare['properties'] as Record<string, { properties: Record<string, { enum?: string[] }> }>);
  assert.deepEqual(sides['a']?.properties['reference']?.enum, ['previous', 'previousYear']);
  assert.ok(!('reference' in (sides['b']?.properties ?? {})));
  assert.deepEqual(Object.keys(sides['a']?.properties ?? {}), [...Object.keys(sides['b']?.properties ?? {}), 'reference']);
  assert.equal(schemas.advancedReport['additionalProperties'], false);
  assert.deepEqual(Object.keys(schemas.advancedReport['properties'] as object), ['from', 'to', 'period', 'fromTime', 'toTime', 'places', 'filters', 'days', 'categories', 'products', 'logs']);
  assert.deepEqual(Object.keys(schemas.query['properties'] as object), ['from', 'to', 'period', 'fromTime', 'toTime', 'places', 'filters', 'queries']);
  // the whole answer is plain JSON
  assert.deepEqual(JSON.parse(JSON.stringify(schemas)), schemas);
});

test('the system context (group of all zeros) is accepted on the catalog route', async () => {
  const answer = await ask({ groupId: '0'.repeat(24), actor: { kind: 'user', id: '0'.repeat(24), role: 'SA' }, places: 'all' });
  assert.equal(answer.status, 200);
});
