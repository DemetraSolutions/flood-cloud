import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { CRM_PATHS } from '../../src/crm/route.ts';
import { TRENDS_MONTHS, TRENDS_SECTIONS } from '../../src/crm/trends-schema.ts';
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes, AGGREGATE_ROUTES } from '../../src/routes.ts';
import { DIMENSIONS, DIMENSION_NAMES, MEASURES, MEASURE_NAMES } from '../../src/semantic/catalog.ts';
import type { DimensionName, MeasureName } from '../../src/semantic/catalog.ts';
import { VIEWS } from '../../src/views/registry.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { signToken } from '../helpers/keys.ts';
import type { TokenParts } from '../helpers/keys.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { ELIGIBLE, FAMILY, MARKER, OPTED_OUT_AMOUNT, PV, WHALE_TOTAL, cid, customerAmounts, personal, privacyContacts, privacySales, seedPrivacyFixture } from '../helpers/privacy-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
/** 2 December 2026, 11:00 in Rome: the last month that is over is November. */
const clock = { now: Date.parse('2026-12-02T10:00:00Z') };
/** What the logger of the service wrote. */
const logged: string[] = [];

before(async () => {
  fixture = await openFixtureClient();
  await seedPrivacyFixture(fixture, prefix);
  stats = await openStats(prefix);
  server = createStatsServer({
    router: createRouter(createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now) as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'debug', write: (line) => void logged.push(line), now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 262_144,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${String(await server.listen(0, '127.0.0.1'))}`;
});

after(async () => {
  await server.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

/** The token of an AI client: aggregate customer data, a user name only, acting for a user of role SA. */
function token(family: 'stats' | 'crm', crm: Record<string, unknown> = {}): TokenParts {
  const actor = { kind: 'user', id: 'b'.repeat(24), role: 'SA' };
  return { ctx: { groupId: PV.group, family, ...(family === 'crm' ? { crm: { contactData: true, margin: false, profilingMonths: 12, ...crm } } : {}), places: 'all', um: false, lang: 'it', userLabels: 'userName', customerData: 'aggregate', actor } };
}

/** What one call answered, byte for byte. */
interface Answer {
  readonly label: string;
  readonly status: number;
  readonly text: string;
}

/** Every answer of the suite, kept raw: the checks of the end read these bytes. */
const answers: Answer[] = [];

/** Sends a signed `POST` and keeps the raw bytes of the answer (a plain answer or a stream). */
async function raw(label: string, path: string, body: Record<string, unknown>, parts: TokenParts): Promise<Answer> {
  const text = JSON.stringify(body);
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(clock.now / 1000), method: 'POST', target: path, body: text, ...parts });
  const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}` }, body: text });
  const answer = { label, status: response.status, text: Buffer.from(await response.arrayBuffer()).toString('utf8') };
  answers.push(answer);
  return answer;
}

/** The data of a plain answer. */
const dataOf = (answer: Answer): any => {
  assert.equal(answer.status, 200, `${answer.label}: ${answer.text.slice(0, 300)}`);
  return (JSON.parse(answer.text) as { data: unknown }).data;
};

/** The lines of a stream. */
const linesOf = (answer: Answer): Array<Record<string, any>> => {
  assert.equal(answer.status, 200, `${answer.label}: ${answer.text.slice(0, 300)}`);
  return answer.text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, any>);
};

/**
 * Calls a route in JSON and, when it has one, in a stream, and checks that the two say the same.
 *
 * @returns The data of the plain answer.
 */
async function both(label: string, path: string, body: Record<string, unknown>, parts: TokenParts, streamed: boolean = true): Promise<any> {
  const plain = dataOf(await raw(label, path, body, parts));
  if (streamed) {
    const lines = linesOf(await raw(`${label} (stream)`, `${path}/stream`, body, parts));
    assert.ok(lines.slice(0, -1).every((line) => line['type'] === 'progress'), label);
    assert.deepEqual(lines.at(-1), { type: 'result', data: plain }, label);
  }
  return plain;
}

const PERIOD = { from: '2026-09-01', to: '2026-11-30' };
const STATS = token('stats');
/** The sets of measures that can be asked together (a query has one level, one kind of document). */
const MEASURE_SETS: Array<{ name: string; measures: MeasureName[] }> = [];
for (const level of ['sale', 'line', 'win', 'log', 'document'] as const) {
  const measures = MEASURE_NAMES.filter((name) => MEASURES[name].level === level && (MEASURES[name] as { requires?: string }).requires === undefined);
  if (level === 'document') {
    for (const type of ['invoice', 'credit-note', 'deferred']) {
      const ofType = measures.filter((name) => (MEASURES[name] as { documentType?: string }).documentType === type);
      if (ofType.length > 0) {
        MEASURE_SETS.push({ name: `${level}:${type}`, measures: ofType });
      }
    }
  } else {
    MEASURE_SETS.push({ name: level, measures });
  }
}
// the measures that need a dimension, and the ones a dimension that expands a sale can sum
MEASURE_SETS.push({ name: 'expansionSafe', measures: MEASURE_NAMES.filter((name) => (MEASURES[name] as { expansionSafe?: boolean }).expansionSafe === true && MEASURES[name].level === 'sale' && (MEASURES[name] as { requires?: string }).requires === undefined) });
MEASURE_SETS.push({ name: 'invoicePayments', measures: ['invoicePaymentAmount', 'invoicePaymentCount'] });
MEASURE_SETS.push({ name: 'paymentAmount', measures: ['paymentAmount'] }, { name: 'specificPaymentAmount', measures: ['specificPaymentAmount'] });

test('query: every dimension the token may group by, in JSON and in a stream', async () => {
  // the dimension `customer` is not one of them: it is refused, with no value in the refusal
  const refused = await raw('query by customer', '/internal/v1/query', { ...PERIOD, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] }, STATS);
  assert.equal(refused.status, 422);
  const allowed = DIMENSION_NAMES.filter((name) => name !== 'customer');
  assert.equal(allowed.length, DIMENSION_NAMES.length - 1);
  const asked = new Map<DimensionName, string[]>();
  for (const dimension of allowed) {
    for (const set of MEASURE_SETS) {
      const body = { ...PERIOD, queries: [{ id: 'q', measures: set.measures, dimensions: [dimension], limit: 1000 }] };
      const probe = await raw(`query ${dimension} x ${set.name}`, '/internal/v1/query', body, STATS);
      if (probe.status === 200) {
        asked.set(dimension, [...(asked.get(dimension) ?? []), set.name]);
        const lines = linesOf(await raw(`query ${dimension} x ${set.name} (stream)`, '/internal/v1/query/stream', body, STATS));
        assert.deepEqual(lines.at(-1), { type: 'result', data: dataOf(probe) }, dimension);
      } else {
        assert.equal(probe.status, 422, `${dimension} x ${set.name}`);
      }
    }
  }
  // every dimension was asked at least once, with measures of its own level
  for (const dimension of allowed) {
    assert.ok((asked.get(dimension) ?? []).length > 0, `no accepted set of measures for ${dimension}`);
  }
  // two dimensions, a period dimension and the operator (the hidden one is never named, the visible one is by its user name)
  const pair = await both('query month x operator', '/internal/v1/query', { ...PERIOD, queries: [{ id: 'q', measures: ['revenue', 'salesCount', 'customersCount'], dimensions: ['month', 'operator'], limit: 1000 }] }, STATS);
  assert.ok(JSON.stringify(pair).includes('cassiera'));
  assert.ok(DIMENSIONS.customer.level === 'sale');
});

test('compare: two periods, with a reference too, in JSON and in a stream', async () => {
  const queries = [
    { id: 'sales', measures: ['revenue', 'salesCount', 'customersCount', 'averageTicket'], dimensions: ['place'], limit: 100 },
    { id: 'lines', measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: 100 },
    { id: 'days', measures: ['revenue'], dimensions: ['weekday'], limit: 100 },
  ];
  const two = await both('compare two periods', '/internal/v1/compare', { a: { from: '2026-01-01', to: '2026-01-31' }, b: PERIOD, queries }, STATS);
  assert.ok(JSON.stringify(two).length > 500);
  await both('compare by reference', '/internal/v1/compare', { a: { reference: 'previous' }, b: PERIOD, queries }, STATS);
  await both('compare by reference of the year', '/internal/v1/compare', { a: { reference: 'previousYear' }, b: PERIOD, queries }, STATS);
  const refused = await raw('compare by customer', '/internal/v1/compare', { a: PERIOD, b: PERIOD, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['customer'] }] }, STATS);
  assert.equal(refused.status, 422);
});

test('advanced report: every switch, in JSON and in a stream; the exports are closed to the token', async () => {
  // the days are asked for 62 days at most: the three months in two halves that overlap
  for (const half of [{ from: '2026-09-01', to: '2026-10-31' }, { from: '2026-10-01', to: '2026-11-30' }]) {
    const report = await both(`advanced all ${half.from}`, '/internal/v1/advanced-report', { ...half, days: true, categories: true, products: true, logs: true }, STATS);
    assert.ok(JSON.stringify(report).length > 1000);
  }
  for (const flag of ['categories', 'products', 'logs']) {
    await both(`advanced ${flag}`, '/internal/v1/advanced-report', { ...PERIOD, [flag]: true }, STATS);
  }
  await both('advanced plain', '/internal/v1/advanced-report', { ...PERIOD }, STATS);
  const refused = await raw('advanced with the filter of customers', '/internal/v1/advanced-report', { ...PERIOD, filters: { customers: [cid(FAMILY.regular, 1)] } }, STATS);
  assert.equal(refused.status, 422);
  // the exports write files with the same data: no route of the allowlist, so a plain 401
  const exportBody = { format: 'csv', query: { ...PERIOD, days: true } };
  for (const path of ['/internal/v1/advanced-report/export', '/internal/v1/advanced-report/export/stream', '/internal/v1/compare/export', '/internal/v1/export']) {
    assert.equal((await raw(`export ${path}`, path, exportBody, STATS)).status, 401, path);
  }
});

test('the views: the fourteen, with their parameters, the reference and the tables where they have them, in JSON and in a stream', async () => {
  assert.equal(VIEWS.length, 14);
  let calls = 0;
  for (const view of VIEWS) {
    const spec = view.params.jsonSchema.properties as Record<string, { enum: string[] }>;
    const variants: Array<Record<string, string>> = [{}];
    for (const [name, schema] of Object.entries(spec)) {
      for (const value of schema.enum) {
        variants.push({ [name]: value });
      }
    }
    for (const params of variants) {
      const sides = view.sides === 'today' ? {} : view.sides === 'two' ? { a: { from: '2026-06-01', to: '2026-08-31' }, b: PERIOD } : view.sides === 'reference' ? { ...PERIOD, reference: 'previous' } : { ...PERIOD };
      const body = { view: view.id, params, ...sides };
      await both(`view ${view.id} ${JSON.stringify(params)}`, '/internal/v1/views', body, STATS);
      calls += 1;
    }
    // a reference and the raw tables, where the view takes them
    if (view.sides === 'one' && view.reference === 'optional') {
      await both(`view ${view.id} by reference`, '/internal/v1/views', { view: view.id, ...PERIOD, reference: 'previousYear' }, STATS);
    }
    if (view.tables) {
      await both(`view ${view.id} with tables`, '/internal/v1/views', { view: view.id, ...(view.sides === 'two' ? { a: { from: '2026-06-01', to: '2026-08-31' }, b: PERIOD } : PERIOD), tables: true }, STATS);
    }
  }
  assert.ok(calls >= 12);
});

test('the catalog and the guides: no dimension of customers, nothing personal', async () => {
  const catalog = await raw('catalog', '/internal/v1/catalog', {}, STATS);
  assert.equal(catalog.status, 200);
  const english = await raw('catalog en', '/internal/v1/catalog', {}, { ctx: { ...(STATS.ctx as object), lang: 'en' } });
  assert.equal(english.status, 200);
  const guides = await raw('guides', '/internal/v1/guides', {}, STATS);
  assert.equal(guides.status, 200);
  assert.equal((await raw('guides en', '/internal/v1/guides', {}, { ctx: { ...(STATS.ctx as object), lang: 'en' } })).status, 200);
  // the aggregate catalog has no dimension `customer` and no filter `customers` (the schemas of the bodies)
  assert.ok(!JSON.stringify(dataOf(catalog).dimensions).includes('"customer"'));
  assert.ok(!JSON.stringify(dataOf(catalog)).includes('"customers"'));
});

const T = '/internal/v1/crm/trends';
const rule = (condition: Record<string, unknown>): Record<string, unknown> => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });
const ID = (n: number): string => n.toString(16).padStart(2, '0').repeat(12);
const often = { id: ID(0x61), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule({ measure: 'visits', operator: 'gte', value: 2, window: 'window' }), usesContactData: false };
const march = { id: ID(0x62), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule({ measure: 'birthMonth', operator: 'eq', value: 3 }), usesContactData: true };
const july = { id: ID(0x63), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule({ measure: 'birthMonth', operator: 'eq', value: 7 }), usesContactData: true };
const manualTen = { id: PV.tagTen, revision: 1, kind: 'manual', placeIds: [], usesContactData: false };
const manualOne = { id: PV.tagOne, revision: 1, kind: 'manual', placeIds: [], usesContactData: false };
const segmentOf = (id: string, filter: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, filter, usesContactData: false, usesMargin: false, ...extra });
const SEGMENTS = [
  segmentOf(ID(0x71), rule({ measure: 'status', operator: 'in', value: ['returning'] })),
  segmentOf(ID(0x72), rule({ measure: 'birthMonth', operator: 'eq', value: 3 }), { usesContactData: true }),
  segmentOf(ID(0x73), rule({ measure: 'birthMonth', operator: 'eq', value: 7 }), { usesContactData: true }),
  segmentOf(ID(0x74), rule({ measure: 'tag', operator: 'has', param: PV.tagOne })),
  segmentOf(ID(0x75), rule({ measure: 'tag', operator: 'has', param: PV.tagTen })),
  segmentOf(ID(0x76), rule({ measure: 'visits', operator: 'gte', value: 10, window: 'window' })),
];
const TAGS = [often, march, july, manualTen, manualOne];

/** The body of a section of the trends. */
function trendsBody(section: string, months: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { section, to: '2026-11', months, ...(section === 'tags' ? { tagging: { tags: TAGS } } : {}), ...(section === 'segments' ? { segments: SEGMENTS, tagging: { tags: [manualOne, manualTen] } } : {}), ...extra };
}

test('trends: the six sections, the four lengths, the perimeters and the data of contact on and off, in JSON and in a stream', async () => {
  assert.equal(TRENDS_SECTIONS.length, 6);
  const results = new Map<string, any>();
  for (const section of TRENDS_SECTIONS) {
    for (const months of TRENDS_MONTHS) {
      for (const contactData of [true, false]) {
        const data = await both(`trends ${section} ${String(months)} contact=${String(contactData)}`, T, trendsBody(section, months), token('crm', { contactData }));
        results.set(`${section}/${String(months)}/${String(contactData)}`, data);
      }
    }
    // a company and a place
    await both(`trends ${section} company`, T, trendsBody(section, 3, { companyId: PV.company2 }), token('crm'));
    await both(`trends ${section} place`, T, trendsBody(section, 3, { placeId: PV.p1 }), token('crm'));
  }
  // the opted out customer, the one in the trash and the copy without an id are counted nowhere: 43 customers are active in the 3 months of the period... (the 30 regulars, the 12 new ones, the one of the band 10+)
  const overview = results.get('overview/3/true').result;
  assert.equal(overview.status, 'ok');
  assert.equal(overview.activeCustomers, ELIGIBLE);
  // the same 43 in the twelve months (every customer of the fixture bought in the year)
  assert.equal(results.get('overview/12/true').result.activeCustomers, ELIGIBLE);
  // the band of ten visits has ONE customer: no count, no amount, no share of an amount
  const band = overview.frequency.find((cell: { bucket: string }) => cell.bucket === '10+');
  assert.deepEqual(band, { bucket: '10+', customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true });
  // new and returning have counts only
  for (const side of ['new', 'returning']) {
    assert.ok(!('revenue' in overview[side]) && !('revenueShare' in overview[side]), side);
  }
  // the birthdays: twelve in March are counted, the one in July is hidden (with another month)
  const birthdays = results.get('birthdays/3/true').result;
  assert.equal(birthdays.status, 'ok');
  // (a month with 1 or 2 customers is hidden together with the smallest other month that has some: March goes with July, the 13 are the total of the two)
  assert.equal(birthdays.withBirthDate, 13);
  assert.deepEqual(birthdays.months[6], { month: 7, customers: null, customerShare: null, suppressed: true });
  assert.deepEqual(birthdays.months[2], { month: 3, customers: null, customerShare: null, suppressed: true });
  // without the data of contact there is nothing to say
  assert.equal(results.get('birthdays/3/false').result.status, 'unavailable');
  // the tags: the one with a single customer is hidden, the one with ten is counted
  const tags = new Map<string, any>(results.get('tags/3/true').result.items.map((item: { id: string }) => [item.id, item]));
  assert.deepEqual(tags.get(PV.tagOne), { id: PV.tagOne, state: 'ok', customers: null, share: null, suppressed: true });
  assert.equal(tags.get(PV.tagTen).customers, 10);
  assert.equal(tags.get(july.id).suppressed, true);
  // the segment of the band 10+ has one customer: hidden
  const segments = new Map<string, any>(results.get('segments/3/true').result.items.map((item: { id: string }) => [item.id, item]));
  assert.equal(segments.get(ID(0x76)).suppressed, true);
  assert.equal(segments.get(ID(0x74)).suppressed, true);
  assert.equal(segments.get(ID(0x75)).customers, 10);
});

test('the routes the token may not call answer 401, with nothing in the answer', async () => {
  const closed = Object.values(CRM_PATHS).filter((path) => !path.includes('/trends'));
  assert.ok(closed.length > 5);
  for (const path of closed) {
    const answer = await raw(`closed ${path}`, path, {}, STATS);
    assert.equal(answer.status, 401, path);
    assert.deepEqual(JSON.parse(answer.text).error.code, 'UNAUTHORIZED');
  }
  // and the token of the backoffice (full) may not read the trends
  assert.equal((await raw('trends of a session', T, trendsBody('overview', 3), { ctx: { ...(token('crm').ctx as object), customerData: 'full', userLabels: 'full' } })).status, 401);
  assert.ok(AGGREGATE_ROUTES.size >= 12);
});

/** Every number written in a text, as a number (the digits of a longer word of letters and digits are not numbers). */
function numbersOf(text: string): Set<number> {
  const found = new Set<number>();
  for (const match of text.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w])/g)) {
    found.add(Number(match[0]));
  }
  return found;
}

test('no leak: the bytes of every answer of the suite hold nothing of any customer', () => {
  // the suite has really asked for a lot of things and every answer is alive
  assert.ok(answers.length > 250, String(answers.length));
  const ok = answers.filter((one) => one.status === 200);
  assert.ok(ok.length > 200);
  assert.ok(ok.reduce((sum, one) => sum + one.text.length, 0) > 200_000);
  const everything = [...answers.map((one) => one.text), ...logged].join('\n');
  const lower = everything.toLowerCase();
  const upper = everything.toUpperCase();
  // 1. no personal text at all: the marker of every name, surname, company name, e-mail, telephone and card, of the contact and of the copy in the sales
  assert.ok(!lower.includes(MARKER), 'a personal text starts with the marker');
  // 2. one by one, so that a failure names the value
  const everyone = [
    ...Array.from({ length: 30 }, (_, at) => personal(FAMILY.regular, at + 1)),
    ...Array.from({ length: 12 }, (_, at) => personal(FAMILY.fresh, at + 1)),
    personal(FAMILY.whale, 1),
    personal(FAMILY.optedOut, 1),
    personal(FAMILY.trashed, 1),
  ];
  assert.equal(everyone.length, 45);
  for (const who of everyone) {
    for (const value of [who.id, who.id.toUpperCase(), ...Object.values(who.contact), ...Object.values(who.copy)]) {
      assert.ok(!everything.includes(value), `a personal value is in an answer: ${value}`);
      assert.ok(!lower.includes(value.toLowerCase()), `a personal value is in an answer: ${value}`);
    }
    if (who.birth !== null) {
      const [year, month, day] = who.birth.split('-') as [string, string, string];
      for (const value of [who.birth, `${day}/${month}`, `${day}-${month}-${year}`, `${day}/${month}/${year}`, `${year}${month}${day}`]) {
        assert.ok(!everything.includes(value), `a date of birth is in an answer: ${value}`);
      }
    }
  }
  assert.ok(!upper.includes('ZQ'));
  // 3. the contacts are never read whole: no hex id of a contact, in any case, wherever it is (all the ids of the fixture)
  const ids = new Set<string>([...privacyContacts().map((contact) => (contact['_id'] as { toHexString(): string }).toHexString())]);
  for (const one of privacySales()) {
    const customer = one['customer'] as { _id?: { toHexString(): string } } | null;
    if (customer?._id !== undefined) {
      ids.add(customer._id.toHexString());
    }
  }
  assert.equal(ids.size, 45);
  for (const id of ids) {
    assert.ok(!lower.includes(id), `an id of a customer is in an answer: ${id}`);
  }
  // 4. no amount of a single customer, rounded or not
  // (the log is read for the texts above; its figures are durations in milliseconds, which may be any integer)
  const written = numbersOf(answers.map((one) => one.text).join('\n'));
  const amounts = new Set(customerAmounts());
  for (const value of [...amounts, WHALE_TOTAL, Math.round(WHALE_TOTAL), Math.round(WHALE_TOTAL / 10) * 10, Math.round(OPTED_OUT_AMOUNT)]) {
    assert.ok(!written.has(value), `an amount of a single customer is in an answer: ${String(value)}`);
  }
  // 5. the hidden operator is never named, the visible one only by his user name
  assert.ok(everything.includes('"hidden":true'));
  assert.ok(everything.includes('cassiera'));
  // 6. the names the guides and the catalog use for the customers are generic words, no value
  assert.ok(!lower.includes('@zqtest'));
});

test('no leak: every answer of the trends is made of the allowed keys and of nothing but counts, shares, rounded amounts, ids that the client sent and names of segments', () => {
  const allowedKeys = new Set([
    'data', 'type', 'phase', 'done', 'total', 'section', 'meta', 'result', 'period', 'from', 'to', 'window', 'months', 'horizon', 'historyFrom', 'dataSince', 'places', 'minCustomers', 'amountsRoundedTo',
    'status', 'activeCustomers', 'new', 'returning', 'dormant', 'customers', 'customerShare', 'revenue', 'revenueShare', 'suppressed', 'asOf', 'frequency', 'bucket', 'concentration', 'top10Share', 'top10PercentShare',
    'cohorts', 'month', 'returns', 'rate', 'complete', 'method', 'discriminating', 'recency', 'monetary', 'segments', 'segment', 'withBirthDate', 'items', 'id', 'state', 'share', 'population',
  ]);
  const sent = new Set<string>([PV.p1, PV.p2, PV.tagTen, PV.tagOne, ...TAGS.map((one) => one.id), ...SEGMENTS.map((one) => one['id'] as string)]);
  const words = new Set(['ok', 'insufficient', 'unavailable', 'stale', 'history', 'window', 'result', 'progress', 'customers', 'overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments', '1', '2-3', '4-9', '10+', 'quintiles', 'terciles']);
  const rfm = ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost'];
  let checked = 0;
  const walk = (value: unknown, key: string): void => {
    if (Array.isArray(value)) {
      value.forEach((one) => walk(one, key));
    } else if (typeof value === 'object' && value !== null) {
      for (const [name, one] of Object.entries(value)) {
        assert.ok(allowedKeys.has(name), `a key that is not allowed: ${name}`);
        walk(one, name);
      }
    } else if (typeof value === 'string') {
      assert.ok(words.has(value) || rfm.includes(value) || sent.has(value) || /^\d{4}-\d{2}(-\d{2})?$/.test(value), `a text that is not allowed: ${value} (${key})`);
    } else if (typeof value === 'number') {
      checked += 1;
      if (['customers', 'activeCustomers', 'withBirthDate', 'population'].includes(key)) {
        assert.ok(value === 0 || value >= 10, `${key} ${String(value)} stands for fewer than 10 customers`);
      }
      if (key === 'revenue') {
        assert.equal(value % 10, 0);
      }
    }
  };
  const trends = answers.filter((one) => one.label.startsWith('trends') && one.status === 200);
  assert.ok(trends.length >= 6 * 4 * 2 * 2);
  for (const answer of trends) {
    walk(answer.label.endsWith('(stream)') ? linesOf(answer) : JSON.parse(answer.text), 'root');
  }
  assert.ok(checked > 1000);
});
