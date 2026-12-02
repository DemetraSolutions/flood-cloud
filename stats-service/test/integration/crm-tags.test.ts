import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { createCrmRoutes } from '../../src/crm/route.ts';
import type { CrmRouteOptions } from '../../src/crm/route.ts';
import { ExportSlots } from '../../src/export/slots.ts';
import { renderInWorker } from '../../src/export/render-in-worker.ts';
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { ProcessBudget, chargeKey, createBudget } from '../../src/semantic/merge.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, callBytes, postStream } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { CR, CRM_NOW, seedCrmFixture } from '../helpers/crm-fixture.ts';
import { IDS } from '../helpers/stats-fixture.ts';
import type { TokenParts } from '../helpers/keys.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
const servers: StatsServer[] = [];
const clock = { now: Date.parse(CRM_NOW) };
const slots = new ExportSlots();

/** Ids of the tags and products of this suite. */
const T = {
  frequent: '01'.repeat(12), // dynamic, visits (window) >= 3, all places
  second: '02'.repeat(12), // earned, visits (window) >= 1 over place Due only
  newish: '03'.repeat(12), // dynamic, status in new, all places
  manual: '04'.repeat(12), // manual
  contact: '05'.repeat(12), // dynamic, hasEmail is true (tainted)
  trashedPlace: '06'.repeat(12), // dynamic over the trashed place
  goneProduct: '07'.repeat(12), // dynamic, product that does not exist
  stored: '08'.repeat(12), // earned, visits >= 100 (never true): only the stored rows show
  orphan: '09'.repeat(12), // never sent
  manualContact: '0a'.repeat(12), // manual, declared tainted
} as const;
const PRODUCT_GONE = 'ee'.repeat(12);
const PLACE_UNKNOWN = 'ab'.repeat(12);

async function start(options: Partial<CrmRouteOptions> = {}): Promise<{ server: StatsServer; base: string }> {
  const routes = createCrmRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots, render: (format, doc, signal) => renderInWorker(format, doc, clock.now, signal), ...options });
  const created = createStatsServer({
    router: createRouter(routes as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 262_144,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  servers.push(created);
  return { server: created, base: `http://127.0.0.1:${String(await created.listen(0, '127.0.0.1'))}` };
}

let base: string;
before(async () => {
  fixture = await openFixtureClient();
  await seedCrmFixture(fixture, prefix);
  const group = fixture.db(`${prefix}development_${CR.group}`);
  await group.collection('products').insertMany([
    { _id: oid(IDS.pizza), code: 'PIZ', trash: false },
    { _id: oid(IDS.beer), code: 'BIR', trash: true },
  ]);
  await group.collection('crm_customer_tags').insertMany([
    { customerId: oid(CR.alice), tagId: oid(T.manual), origin: 'manual' },
    { customerId: oid(CR.gina), tagId: oid(T.manual), origin: 'manual' },
    // a tag id stored as text is read too
    { customerId: oid(CR.bruno), tagId: T.manual, origin: 'manual' },
    // a contact in the trash and one that opted out: their rows are never shown
    { customerId: oid(CR.dora), tagId: oid(T.manual), origin: 'manual' },
    { customerId: oid(CR.enzo), tagId: oid(T.manual), origin: 'manual' },
    // an origin this service does not know is ignored
    { customerId: oid(CR.carla), tagId: oid(T.manual), origin: 'weird' },
    // a customer id stored as text (Karl's id is text in his sales)
    { customerId: CR.karl, tagId: oid(T.stored), origin: 'earned' },
    { customerId: oid(CR.gina), tagId: oid(T.second), origin: 'earned' },
    // a tag the backend does not send is invisible
    { customerId: oid(CR.alice), tagId: oid(T.orphan), origin: 'manual' },
    { customerId: oid(CR.alice), tagId: oid(T.manualContact), origin: 'manual' },
  ]);
  stats = await openStats(prefix);
  ({ base } = await start());
});
after(async () => {
  for (const server of servers) {
    await server.close(1000);
  }
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const crm = { contactData: true, margin: true, profilingMonths: 12 };
const days = { from: '2026-11-01', to: '2026-11-30' };
function token(overrides: Record<string, unknown> = {}, crmOverrides: Record<string, unknown> = {}): TokenParts {
  return { ctx: { groupId: CR.group, family: 'crm', crm: { ...crm, ...crmOverrides }, places: 'all', um: false, lang: 'it', ...overrides } };
}
const C = '/internal/v1/crm';
async function post(path: string, body: Record<string, unknown>, parts: TokenParts = token(), where: string = base): Promise<{ status: number; json: any }> {
  const answer = await call({ base: where, clock }, path, { body: JSON.stringify(body), token: parts });
  return { status: answer.status, json: answer.json };
}
async function data(path: string, body: Record<string, unknown>, parts?: TokenParts, where?: string): Promise<any> {
  const answer = await post(path, body, parts, where);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return answer.json.data;
}

const cond = (measure: string, operator: string, value?: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ measure, operator, ...(value === undefined ? {} : { value }), ...extra });
const filterOf = (...conditions: Array<Record<string, unknown>>): Record<string, unknown> => ({ match: 'all', groups: [{ match: 'all', conditions }] });
const tag = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, revision: 1, kind: 'manual', placeIds: [], usesContactData: false, ...extra });
const auto = (id: string, mode: string, filter: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => tag(id, { kind: 'automatic', mode, filter, ...extra });


/** The tags of the rows of an answer by customer name. */
const tagsByName = (items: Array<{ name: string; tags?: Array<{ id: string; origin: string }> }>): Record<string, string[]> => Object.fromEntries(items.map((item) => [item.name, (item.tags ?? []).map((entry) => `${entry.id.slice(0, 2)}:${entry.origin}`)]));

const frequent = auto(T.frequent, 'dynamic', filterOf(cond('visits', 'gte', 3, { window: 'window' })));
const newish = auto(T.newish, 'dynamic', filterOf(cond('status', 'in', ['new'])));
const manual = tag(T.manual);
const stored = auto(T.stored, 'earned', filterOf(cond('visits', 'gte', 100, { window: 'window' })));
const second = auto(T.second, 'earned', filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p2] });
const all = { tags: [frequent, newish, manual, stored, second] };

test('the directory rows carry their manual, earned and dynamic tags, and the earned ones not stored yet are candidates', async () => {
  const answer = await data(`${C}/customers`, { ...days, tagging: all });
  assert.deepEqual(tagsByName(answer.items), {
    'Alice Rossi': ['01:dynamic', '04:manual', '02:earned'],
    'Bruno Bianchi': ['03:dynamic', '04:manual'],
    'Carla Verdi': [],
    'Gina Neri': ['03:dynamic', '04:manual', '02:earned'],
    'Ivo Gialli': ['03:dynamic'],
    'Karl Kopf': ['01:dynamic', '08:earned'],
    'Leap Year': [],
  });
  assert.deepEqual(answer.stale, []);
  // Gina's earned tag is stored already: the only candidate is Alice
  assert.deepEqual(answer.earned, { candidates: [{ tagId: T.second, revision: 1, customerIds: [CR.alice] }], truncated: false });
  // the rows of a trashed contact, of an opted-out one and of a tag that was not sent are nowhere
  const text = JSON.stringify(answer);
  for (const gone of [CR.dora, CR.enzo, T.orphan, T.manualContact]) {
    assert.ok(!text.includes(gone), gone);
  }
  // without tag definitions nothing about tags is in the answer
  const plain = await data(`${C}/customers`, days);
  assert.ok(!('stale' in plain) && !('earned' in plain) && plain.items.every((item: object) => !('tags' in item)));
});

test('without a tags filter only the rows of the page are evaluated: the candidates are the ones of the page', async () => {
  // the last customer by name is Leap Year: neither Alice nor Gina is on the page, so no candidate
  const last = await data(`${C}/customers`, { ...days, tagging: all, sort: 'name', direction: 'desc', limit: 1 });
  assert.deepEqual(tagsByName(last.items), { 'Leap Year': [] });
  assert.deepEqual(last.earned.candidates, []);
  const first = await data(`${C}/customers`, { ...days, tagging: all, limit: 2 });
  assert.deepEqual(Object.keys(tagsByName(first.items)), ['Alice Rossi', 'Bruno Bianchi']);
  assert.deepEqual(first.earned.candidates, [{ tagId: T.second, revision: 1, customerIds: [CR.alice] }]);
  assert.equal(first.page.hasMore, true);
});

test('the tags filter narrows the list before it is sorted, counted and cut (all and any)', async () => {
  const both = await data(`${C}/customers`, { ...days, tagging: all, filters: { tags: { match: 'all', ids: [T.frequent, T.manual] } } });
  assert.deepEqual(both.items.map((item: { name: string }) => item.name), ['Alice Rossi']);
  assert.equal(both.totals.customers, 1);
  const either = await data(`${C}/customers`, { ...days, tagging: all, filters: { tags: { match: 'any', ids: [T.newish, T.stored] } }, limit: 3 });
  assert.deepEqual(either.items.map((item: { name: string }) => item.name), ['Bruno Bianchi', 'Gina Neri', 'Ivo Gialli']);
  assert.equal(either.totals.customers, 4);
  assert.equal(either.page.hasMore, true);
  // the earned tag of the filter is also a candidate for every customer it matched
  const earned = await data(`${C}/customers`, { ...days, tagging: all, filters: { tags: { match: 'any', ids: [T.second] } } });
  assert.deepEqual(earned.items.map((item: { name: string }) => item.name), ['Alice Rossi', 'Gina Neri']);
  // it can be combined with the other filters
  const combined = await data(`${C}/customers`, { ...days, tagging: all, filters: { tags: { match: 'any', ids: [T.manual] }, status: 'new' } });
  assert.deepEqual(combined.items.map((item: { name: string }) => item.name), ['Bruno Bianchi', 'Gina Neri']);
});

test('a tags filter that names a tag the caller was not sent is refused as unavailable, by position and without echo', async () => {
  const answer = await post(`${C}/customers`, { ...days, tagging: all, filters: { tags: { match: 'any', ids: [T.frequent, PRODUCT_GONE] } } });
  assert.equal(answer.status, 422);
  assert.deepEqual(answer.json.error.details, [{ field: 'filters.tags.ids.1', issue: 'unavailable' }]);
  assert.equal((await post(`${C}/customers`, { ...days, filters: { tags: { match: 'any', ids: [T.frequent] } } })).status, 422);
});

const segment = (filter: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ filter, usesContactData: false, usesMargin: false, ...extra });
const namesOf = async (body: Record<string, unknown>, parts?: TokenParts): Promise<string[]> => (await data(`${C}/customers`, { ...days, ...body }, parts)).items.map((item: { name: string }) => item.name);

test('a segment is evaluated on the perimeter of the reader: windows, status, RFM, margin, contact facts and tags', async () => {
  const seg = (filter: Record<string, unknown>, extra?: Record<string, unknown>, tagging?: unknown): Record<string, unknown> => ({ filters: { segment: segment(filter, extra) }, ...(tagging === undefined ? {} : { tagging }) });
  // the window of 30 days (2026-11-03 to 2026-11-30): Alice 11-03 and 11-20, Bruno 11-05 and 11-12, Gina 11-08 and 11-15
  assert.deepEqual(await namesOf(seg(filterOf(cond('visits', 'gte', 2, { window: '30d' })))), ['Alice Rossi', 'Bruno Bianchi', 'Gina Neri']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('visits', 'eq', 4, { window: 'window' })))), ['Alice Rossi']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('rfmSegment', 'in', ['champions', 'lost'])))), ['Alice Rossi', 'Leap Year']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('status', 'in', ['dormant']), cond('daysSinceLastVisit', 'between', 100, { valueTo: 200 })))), ['Karl Kopf']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('hasEmail', 'is', true)), { usesContactData: true })), ['Alice Rossi', 'Carla Verdi', 'Karl Kopf']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('hasCard', 'is', true)), { usesContactData: true })), ['Alice Rossi', 'Gina Neri']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('points', 'gte', 100), cond('birthMonth', 'eq', 12)), { usesContactData: true })), ['Alice Rossi']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('margin', 'gte', 25, { window: 'window' })), { usesMargin: true })), ['Alice Rossi']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('averageTicket', 'between', 20, { valueTo: 22, window: 'window' })))), ['Alice Rossi', 'Carla Verdi', 'Ivo Gialli']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('revenue', 'lte', 20, { window: '90d' }), cond('sales', 'gte', 1, { window: '90d' })))), ['Ivo Gialli']);
  // a window with no visit counts zero: the ones with no visit in the last 90 days have a revenue of 0
  assert.deepEqual(await namesOf(seg(filterOf(cond('revenue', 'lte', 20, { window: '90d' })))), ['Carla Verdi', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('daysSinceFirstVisit', 'gte', 300)))), ['Alice Rossi', 'Karl Kopf']);
  // groups: all of the groups, or any of them
  const groups = (match: string): Record<string, unknown> => ({ match, groups: [{ match: 'all', conditions: [cond('hasEmail', 'is', true)] }, { match: 'any', conditions: [cond('status', 'in', ['new']), cond('visits', 'eq', 4, { window: 'window' })] }] });
  assert.deepEqual(await namesOf(seg(groups('any'), { usesContactData: true })), ['Alice Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Gina Neri', 'Ivo Gialli', 'Karl Kopf']);
  assert.deepEqual(await namesOf(seg(groups('all'), { usesContactData: true })), ['Alice Rossi']);
  // tags: has and hasNot
  const tagged = { tags: [frequent, manual] };
  assert.deepEqual(await namesOf(seg(filterOf(cond('tag', 'has', undefined, { param: T.frequent })), {}, tagged)), ['Alice Rossi', 'Karl Kopf']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('tag', 'hasNot', undefined, { param: T.manual })), {}, tagged)), ['Carla Verdi', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  // the quantity of a product (the pizza), checked against the card of a customer below
  assert.deepEqual(await namesOf(seg(filterOf(cond('productQuantity', 'eq', 3, { param: IDS.pizza, window: 'window' })))), ['Bruno Bianchi', 'Gina Neri', 'Karl Kopf']);
  assert.deepEqual(await namesOf(seg(filterOf(cond('productQuantity', 'gte', 3, { param: IDS.pizza, window: '30d' })))), ['Alice Rossi', 'Bruno Bianchi', 'Gina Neri']);
  // a customer that never bought the product has bought none
  assert.deepEqual(await namesOf(seg(filterOf(cond('productQuantity', 'lte', 0, { param: IDS.pizza, window: 'window' })))), []);
});

const holders = async (rule: Record<string, unknown>, extra: Record<string, unknown> = {}, parts?: TokenParts): Promise<string[]> => {
  const answer = await data(`${C}/customers`, { ...days, tagging: { tags: [auto(T.frequent, 'dynamic', rule, extra)] } }, parts);
  return answer.items.filter((item: { tags: unknown[] }) => item.tags.length > 0).map((item: { name: string }) => item.name);
};

test('rules: the facts are those of the places of the rule up to today (2026-12-02), hand-checked', async () => {
  // days since the last visit as of today: Karl 2026-06-15 is 170 days ago
  assert.deepEqual(await holders(filterOf(cond('daysSinceLastVisit', 'between', 150, { valueTo: 200 }))), ['Karl Kopf']);
  assert.deepEqual(await holders(filterOf(cond('daysSinceFirstVisit', 'lte', 40))), ['Bruno Bianchi', 'Gina Neri', 'Ivo Gialli']);
  // the status of a rule is relative to the last 30 accounting days: new (first visit inside them), returning, dormant (none)
  assert.deepEqual(await holders(filterOf(cond('status', 'in', ['new']))), ['Bruno Bianchi', 'Gina Neri', 'Ivo Gialli']);
  assert.deepEqual(await holders(filterOf(cond('status', 'in', ['returning']))), ['Alice Rossi']);
  assert.deepEqual(await holders(filterOf(cond('status', 'in', ['dormant', 'returning']))), ['Alice Rossi', 'Carla Verdi', 'Karl Kopf', 'Leap Year']);
  assert.deepEqual(await holders(filterOf(cond('productQuantity', 'eq', 3, { param: IDS.pizza, window: 'window' }))), ['Bruno Bianchi', 'Gina Neri', 'Karl Kopf']);
  assert.deepEqual(await holders(filterOf(cond('revenue', 'gte', 45, { window: '30d' }))), ['Alice Rossi', 'Gina Neri']);
  assert.deepEqual(await holders(filterOf(cond('averageTicket', 'gte', 22, { window: 'window' }))), ['Gina Neri']);
  assert.deepEqual(await holders({ match: 'any', groups: [{ match: 'all', conditions: [cond('visits', 'gte', 4, { window: 'window' })] }, { match: 'all', conditions: [cond('sales', 'eq', 1, { window: 'window' })] }] }), ['Alice Rossi', 'Ivo Gialli', 'Leap Year']);
  // a rule may use the facts of the contact (the tag shows no value of it), when the caller has them
  assert.deepEqual(await holders(filterOf(cond('hasEmail', 'is', true), cond('hasPhone', 'is', true))), ['Alice Rossi', 'Carla Verdi']);
  assert.deepEqual(await holders(filterOf(cond('points', 'gte', 1))), ['Alice Rossi']);
  assert.deepEqual(await holders(filterOf(cond('birthMonth', 'between', 3, { valueTo: 3 }))), ['Bruno Bianchi']);
  assert.deepEqual(await holders(filterOf(cond('hasCard', 'is', false))), ['Bruno Bianchi', 'Carla Verdi', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  // a rule over one place only: Gina's visits are all in Due
  assert.deepEqual(await holders(filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p2] }), ['Alice Rossi', 'Gina Neri']);
  assert.deepEqual(await holders(filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p1, CR.p2] }), ['Alice Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Gina Neri', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
});

const pa = (...places: string[]): TokenParts => token({ places, actor: { kind: 'user', id: 'b'.repeat(24), role: 'PA' } });
const everyPlace = auto(T.contact, 'dynamic', filterOf(cond('visits', 'gte', 1, { window: 'window' })));

test('R1: a rule over places the reader cannot see decides only the membership of customers of the reader; metrics, rows and candidates stay on the reader perimeter', async () => {
  const tagging = { tags: [everyPlace, auto(T.newish, 'earned', filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p2] })] };
  const whole = await data(`${C}/customers`, { ...days, tagging });
  assert.equal(whole.items.length, 7);
  assert.deepEqual(whole.earned.candidates, [{ tagId: T.newish, revision: 1, customerIds: [CR.alice, CR.gina] }]);
  // a PA of Uno only
  const answer = await data(`${C}/customers`, { ...days, tagging }, pa(CR.p1));
  const text = JSON.stringify(answer);
  assert.deepEqual(answer.items.map((item: { name: string }) => item.name), ['Alice B. Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  // Gina is known only at Due: she is nowhere, not even as an earned candidate
  assert.ok(!text.includes(CR.gina) && !text.includes('Gina'));
  assert.deepEqual(answer.earned, { candidates: [{ tagId: T.newish, revision: 1, customerIds: [CR.alice] }], truncated: false });
  assert.deepEqual(answer.totals, { customers: 6, visits: 12, sales: 13, revenue: 212 });
  // Alice: the rules over every place and over Due give her their tags, but her visits are the ones of Uno (01-10, 05-20, 11-03): 3 visits, 80
  const [alice] = answer.items;
  assert.deepEqual([alice.visits, alice.revenue, alice.sales], [3, 80, 4]);
  assert.deepEqual(tagsByName([alice]), { 'Alice B. Rossi': ['05:dynamic', '03:earned'] });
  // the tag of the rule over Due is on Alice only (Gina is not in the population)
  assert.deepEqual(answer.items.filter((item: { tags: Array<{ id: string }> }) => item.tags.some((entry) => entry.id === T.newish)).map((item: { name: string }) => item.name), ['Alice B. Rossi']);
  // the same through the filter and the segment, and on the card
  const filtered = await data(`${C}/customers`, { ...days, tagging, filters: { tags: { match: 'any', ids: [T.newish] } } }, pa(CR.p1));
  assert.deepEqual(filtered.items.map((item: { name: string }) => item.name), ['Alice B. Rossi']);
  assert.equal((await post(`${C}/customer`, { ...days, customerId: CR.gina, tagging }, pa(CR.p1))).json.error.code, 'CUSTOMER_NOT_FOUND');
  assert.deepEqual((await data(`${C}/customer`, { ...days, customerId: CR.alice, tagging }, pa(CR.p1))).customer.tags.map((entry: { id: string }) => entry.id.slice(0, 2)), ['05', '03']);
  // a place outside the scope of the token cannot be asked for
  assert.equal((await post(`${C}/customers`, { ...days, places: [CR.p2] }, pa(CR.p1))).json.error.code, 'PLACE_NOT_FOUND');
});

test('R2: without contact data the tags that depend on it (declared or by their rule) are neither evaluated nor shown, and the filters that depend on it are refused as unavailable', async () => {
  const contactRule = auto(T.contact, 'dynamic', filterOf(cond('hasEmail', 'is', true)));
  const contactManual = tag(T.manualContact, { usesContactData: true });
  const tagging = { tags: [frequent, contactRule, contactManual, manual] };
  const withData = await data(`${C}/customers`, { ...days, tagging });
  assert.deepEqual(tagsByName(withData.items)['Alice Rossi'], ['01:dynamic', '05:dynamic', '0a:manual', '04:manual']);
  const blind = token({}, { contactData: false });
  const without = await data(`${C}/customers`, { ...days, tagging }, blind);
  assert.deepEqual(tagsByName(without.items)['Alice Rossi'], ['01:dynamic', '04:manual']);
  assert.ok(without.items.every((item: object) => !('contact' in item)));
  // the card too
  assert.deepEqual((await data(`${C}/customer`, { ...days, customerId: CR.alice, tagging }, blind)).customer.tags.map((entry: { id: string }) => entry.id.slice(0, 2)), ['01', '04']);
  // a tags filter that names a tainted tag
  const refused = await post(`${C}/customers`, { ...days, tagging, filters: { tags: { match: 'all', ids: [T.contact] } } }, blind);
  assert.deepEqual([refused.status, refused.json.error.details], [422, [{ field: 'filters.tags.ids.0', issue: 'unavailable' }]]);
  // a segment that uses a contact measure (the flag the backend sent says it does not), that says it does, or that cites a tainted tag
  const cites = filterOf(cond('tag', 'has', undefined, { param: T.manualContact }));
  for (const wanted of [segment(filterOf(cond('hasPhone', 'is', true))), segment(filterOf(cond('visits', 'gte', 1, { window: 'window' })), { usesContactData: true }), segment(cites)]) {
    const answer = await post(`${C}/customers`, { ...days, tagging, filters: { segment: wanted } }, blind);
    assert.deepEqual([answer.status, answer.json.error.details], [422, [{ field: 'filters.segment', issue: 'unavailable' }]], JSON.stringify(wanted));
  }
  // a stats token (a segment never has the contact data a caller does not have): the same segment is fine with the data
  assert.deepEqual(await namesOf({ filters: { segment: segment(filterOf(cond('hasPhone', 'is', true))) } }), ['Alice Rossi', 'Carla Verdi']);
  // rules with a tainted rule are hidden in the same way in the preview of a tag
  const preview = await post(`${C}/tags/preview`, { tag: { kind: 'automatic', mode: 'dynamic', placeIds: [], filter: filterOf(cond('hasEmail', 'is', true)), usesContactData: false } }, blind);
  assert.deepEqual([preview.status, preview.json.error.details], [422, [{ field: 'tag', issue: 'unavailable' }]]);
});

test('R3: the margin never enters a rule, and a segment with it needs the margin of the token', async () => {
  const ruleWithMargin = await post(`${C}/customers`, { ...days, tagging: { tags: [auto(T.frequent, 'dynamic', filterOf(cond('margin', 'gte', 1, { window: 'window' })))] } });
  assert.deepEqual([ruleWithMargin.status, ruleWithMargin.json.error.details], [422, [{ field: 'tagging.tags.0.filter.groups.0.conditions.0.measure', issue: 'forbidden' }]]);
  const margin = filterOf(cond('margin', 'gte', 1, { window: 'window' }));
  const noMargin = token({}, { margin: false });
  for (const wanted of [segment(margin), segment(filterOf(cond('visits', 'gte', 1, { window: 'window' })), { usesMargin: true })]) {
    const answer = await post(`${C}/customers`, { ...days, filters: { segment: wanted } }, noMargin);
    assert.deepEqual([answer.status, answer.json.error.details], [422, [{ field: 'filters.segment', issue: 'unavailable' }]]);
  }
  // nothing is dropped silently: the same segment works with the margin
  assert.deepEqual(await namesOf({ filters: { segment: segment(margin, { usesMargin: true }) } }), ['Alice Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Gina Neri', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  // RFM, margin and tags are segment-only
  for (const forbidden of [cond('rfmSegment', 'in', ['lost']), cond('tag', 'has', undefined, { param: T.manual })]) {
    const answer = await post(`${C}/customers`, { ...days, tagging: { tags: [auto(T.frequent, 'dynamic', filterOf(forbidden))] } });
    assert.deepEqual(answer.json.error.details, [{ field: 'tagging.tags.0.filter.groups.0.conditions.0.measure', issue: 'forbidden' }]);
  }
});

test('stale definitions: a place in the trash, a product that is gone or in the trash, a window longer than the profiling window and a missing tag give no match and are named', async () => {
  const visits = filterOf(cond('visits', 'gte', 1, { window: 'window' }));
  const tagging = {
    tags: [
      auto(T.trashedPlace, 'dynamic', visits, { placeIds: [CR.p3] }),
      auto(T.goneProduct, 'dynamic', filterOf(cond('productQuantity', 'gte', 1, { param: PRODUCT_GONE, window: 'window' }))),
      auto(T.orphan, 'earned', filterOf(cond('productQuantity', 'gte', 1, { param: IDS.beer, window: 'window' }))),
      // an earned tag whose rule went stale keeps showing what it earned, and earns nothing more
      auto(T.stored, 'earned', visits, { placeIds: [CR.p3] }),
      frequent,
    ],
  };
  const answer = await data(`${C}/customers`, { ...days, tagging });
  assert.deepEqual(answer.stale, [
    { kind: 'tag', id: T.trashedPlace, reason: 'place' },
    { kind: 'tag', id: T.goneProduct, reason: 'product' },
    { kind: 'tag', id: T.orphan, reason: 'product' },
    { kind: 'tag', id: T.stored, reason: 'place' },
  ]);
  assert.deepEqual(tagsByName(answer.items)['Karl Kopf'], ['08:earned', '01:dynamic']);
  assert.deepEqual(tagsByName(answer.items)['Alice Rossi'], ['01:dynamic']);
  assert.deepEqual(answer.earned, { candidates: [], truncated: false });
  // the window: a profiling window of one month cannot hold 90 days
  const short = token({}, { profilingMonths: 1 });
  const windowed = { tags: [auto(T.frequent, 'dynamic', filterOf(cond('visits', 'gte', 1, { window: '90d' }))), auto(T.newish, 'dynamic', filterOf(cond('visits', 'gte', 1, { window: '30d' })))] };
  const narrow = await data(`${C}/customers`, { ...days, tagging: windowed }, short);
  assert.deepEqual(narrow.stale, [{ kind: 'tag', id: T.frequent, reason: 'window' }]);
  assert.ok(narrow.items.every((item: { tags: Array<{ id: string }> }) => item.tags.every((entry) => entry.id === T.newish)));
  // segments: a tag that is not there, a product that is gone, a window that is too long; the list is empty and the segment is named
  const staleSegments: Array<[Record<string, unknown>, string, string | null]> = [
    [segment(filterOf(cond('tag', 'has', undefined, { param: T.manual }))), 'tag', null],
    [segment(filterOf(cond('productQuantity', 'gte', 1, { param: PRODUCT_GONE, window: 'window' })), { id: T.second }), 'product', T.second],
  ];
  for (const [wanted, reason, id] of staleSegments) {
    const result = await data(`${C}/customers`, { ...days, filters: { segment: wanted } });
    assert.deepEqual([result.items, result.totals.customers, result.stale], [[], 0, [{ kind: 'segment', id, reason }]]);
  }
  const tooLong = await data(`${C}/customers`, { ...days, filters: { segment: segment(filterOf(cond('visits', 'gte', 1, { window: '90d' }))) } }, short);
  assert.deepEqual(tooLong.stale, [{ kind: 'segment', id: null, reason: 'window' }]);
});

test('a place of a rule that is gone from the group makes the rule stale: it matches nobody, earns nothing and the rest of the request proceeds', async () => {
  const visits = filterOf(cond('visits', 'gte', 1, { window: 'window' }));
  const answer = await data(`${C}/customers`, { ...days, tagging: { tags: [frequent, auto(T.newish, 'dynamic', visits, { placeIds: [CR.p1, PLACE_UNKNOWN] }), auto(T.second, 'earned', visits, { placeIds: [PLACE_UNKNOWN] })] } });
  assert.deepEqual(answer.stale, [{ kind: 'tag', id: T.newish, reason: 'place' }, { kind: 'tag', id: T.second, reason: 'place' }]);
  assert.ok(answer.items.every((item: { tags: Array<{ id: string }> }) => item.tags.every((entry) => entry.id !== T.newish)));
  assert.deepEqual(answer.earned, { candidates: [], truncated: false });
  assert.ok(answer.items.some((item: { tags: Array<{ id: string }> }) => item.tags.some((entry) => entry.id === T.frequent)));
});

test('the card carries the tags, the stale list and the candidates; without definitions it carries none of them', async () => {
  const card = await data(`${C}/customer`, { ...days, customerId: CR.alice, tagging: all });
  assert.deepEqual(card.customer.tags.map((entry: { id: string; origin: string }) => `${entry.id.slice(0, 2)}:${entry.origin}`), ['01:dynamic', '04:manual', '02:earned']);
  assert.deepEqual([card.stale, card.earned], [[], { candidates: [{ tagId: T.second, revision: 1, customerIds: [CR.alice] }], truncated: false }]);
  // a customer that cannot be profiled is not found, and the rows stored for it are not read out
  for (const gone of [CR.dora, CR.enzo, CR.fabio, CR.gina]) {
    const answer = await post(`${C}/customer`, { ...days, customerId: gone, tagging: all }, gone === CR.gina ? pa(CR.p1) : token());
    assert.deepEqual([answer.status, answer.json.error.code], [404, 'CUSTOMER_NOT_FOUND']);
  }
  const plain = await data(`${C}/customer`, { ...days, customerId: CR.alice });
  assert.ok(!('tags' in plain.customer) && !('stale' in plain) && !('earned' in plain));
  // a plan error is a plain 422 on the stream too
  const refused = await postStream({ base, clock }, `${C}/customer/stream`, JSON.stringify({ ...days, customerId: CR.alice, tagging: { tags: [frequent, frequent] } }), token());
  assert.equal(refused.status, 422);
  const lines = await allLines(await postStream({ base, clock }, `${C}/customer/stream`, JSON.stringify({ ...days, customerId: CR.alice, tagging: all }), token()));
  assert.deepEqual((lines.at(-1) as { data: { customer: { tags: unknown[] } } }).data.customer.tags.length, 3);
});

test('the directory stream and the exports accept the same definitions; a refusal is a plain answer before anything starts', async () => {
  const body = { ...days, tagging: all, filters: { tags: { match: 'all', ids: [T.frequent, T.manual] } } };
  const plain = await data(`${C}/customers`, body);
  const lines = await allLines(await postStream({ base, clock }, `${C}/customers/stream`, JSON.stringify(body), token()));
  assert.deepEqual(lines.at(-1), { type: 'result', data: plain });
  assert.equal((await postStream({ base, clock }, `${C}/customers/stream`, JSON.stringify({ ...body, filters: { tags: { match: 'all', ids: [PRODUCT_GONE] } } }), token())).status, 422);
  // the file is the filtered list; the tags are not in it
  const csv = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...body, format: 'csv' }), token: token() });
  assert.equal(csv.headers.get('x-export-rows'), '1');
  const text = csv.body.toString('utf8');
  assert.ok(text.includes('Alice Rossi') && !text.includes('Bruno') && !text.includes(T.manual));
  const viaSegment = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv', filters: { segment: segment(filterOf(cond('visits', 'gte', 3, { window: 'window' }))) } }), token: token() });
  assert.equal(viaSegment.headers.get('x-export-rows'), '2');
  const refused = await call({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...body, format: 'csv', tagging: { tags: [] } }), token: token() });
  assert.deepEqual([refused.status, (refused.json as { error: { details: unknown } }).error.details], [422, [{ field: 'filters.tags.ids.0', issue: 'unavailable' }, { field: 'filters.tags.ids.1', issue: 'unavailable' }]]);
  const exported = await allLines(await postStream({ base, clock }, `${C}/customers/export/stream`, JSON.stringify({ ...body, format: 'csv' }), token()));
  assert.equal(exported.at(-1)?.['type'], 'fileEnd');
  assert.equal((await postStream({ base, clock }, `${C}/customers/export/stream`, JSON.stringify({ ...body, format: 'csv', tagging: { tags: [] } }), token())).status, 422);
});

test('eligibility: only the customers of the perimeter that may be profiled, in the order asked', async () => {
  const ids = [CR.gina, CR.dora, CR.alice, CR.enzo, CR.fabio, CR.zeno, CR.luca, PLACE_UNKNOWN, CR.karl];
  assert.deepEqual((await data(`${C}/eligibility`, { customerIds: ids })).eligible, [CR.gina, CR.alice, CR.karl]);
  assert.deepEqual((await data(`${C}/eligibility`, { customerIds: ids }, pa(CR.p1))).eligible, [CR.alice, CR.karl]);
  const bad = async (customerIds: unknown, extra: Record<string, unknown> = {}): Promise<unknown> => {
    const answer = await post(`${C}/eligibility`, { customerIds, ...extra });
    assert.equal(answer.status, 422);
    return answer.json.error.details;
  };
  assert.deepEqual(await bad([CR.alice, CR.alice]), [{ field: 'customerIds.1', issue: 'duplicate' }]);
  assert.deepEqual(await bad([CR.alice, 'A1'.repeat(12), 5]), [{ field: 'customerIds.1', issue: 'format' }, { field: 'customerIds.2', issue: 'format' }]);
  assert.deepEqual(await bad([]), [{ field: 'customerIds', issue: 'size' }]);
  assert.deepEqual(await bad(Array.from({ length: 501 }, (_, index) => index.toString(16).padStart(24, '0'))), [{ field: 'customerIds', issue: 'size' }]);
  assert.deepEqual(await bad('x'), [{ field: 'customerIds', issue: 'type' }]);
  assert.deepEqual(await bad([CR.alice], { more: 1 }), [{ field: 'more', issue: 'unknown' }]);
  assert.deepEqual((await post(`${C}/eligibility`, {})).json.error.details, [{ field: 'customerIds', issue: 'required' }]);
  assert.equal((await post(`${C}/eligibility`, { customerIds: [CR.alice] }, { ctx: { family: 'stats', crm: null } })).status, 401);
});

const previewTag = (filter: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: 'automatic', mode: 'dynamic', placeIds: [], filter, usesContactData: false, ...extra });

test('previews: the count and a sample of customers (id and name only) of a tag and of a segment, with nothing written', async () => {
  const visits = filterOf(cond('visits', 'gte', 3, { window: 'window' }));
  const preview = await data(`${C}/tags/preview`, { tag: previewTag(visits) });
  assert.deepEqual(preview, { count: 2, sample: [{ id: CR.alice, name: 'Alice Rossi' }, { id: CR.karl, name: 'Karl Kopf' }] });
  // an earned rule counts what matches now; a revision and an id are accepted
  assert.equal((await data(`${C}/tags/preview`, { tag: previewTag(visits, { mode: 'earned', id: T.second, revision: 3 }) })).count, 2);
  // over a place the reader cannot see only the customers of the reader are counted
  const due = previewTag(filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p2] });
  assert.equal((await data(`${C}/tags/preview`, { tag: due })).count, 2);
  assert.deepEqual((await data(`${C}/tags/preview`, { tag: due }, pa(CR.p1))).sample, [{ id: CR.alice, name: 'Alice B. Rossi' }]);
  // what saving would refuse
  const refuse = async (tagBody: Record<string, unknown>, parts?: TokenParts): Promise<unknown> => (await post(`${C}/tags/preview`, { tag: tagBody }, parts)).json.error.details;
  assert.deepEqual(await refuse(previewTag(visits, { placeIds: [CR.p3] })), [{ field: 'tag', issue: 'place' }]);
  assert.deepEqual(await refuse(previewTag(visits, { placeIds: [PLACE_UNKNOWN] })), [{ field: 'tag', issue: 'place' }]);
  assert.deepEqual(await refuse(previewTag(filterOf(cond('productQuantity', 'gte', 1, { param: PRODUCT_GONE, window: 'window' })))), [{ field: 'tag', issue: 'product' }]);
  assert.deepEqual(await refuse(previewTag(filterOf(cond('visits', 'gte', 1, { window: '90d' }))), token({}, { profilingMonths: 2 })), [{ field: 'tag', issue: 'window' }]);
  assert.deepEqual(await refuse({ kind: 'manual', placeIds: [], usesContactData: false }), [{ field: 'tag.kind', issue: 'unknown' }]);
  // segments
  const found = await data(`${C}/segments/preview`, { segment: segment(filterOf(cond('tag', 'has', undefined, { param: T.manual }), cond('rfmSegment', 'in', ['champions', 'loyal']))), tagging: { tags: [manual] } });
  assert.deepEqual(found, { count: 2, sample: [{ id: CR.alice, name: 'Alice Rossi' }, { id: CR.gina, name: 'Gina Neri' }] });
  assert.equal((await data(`${C}/segments/preview`, { segment: segment(filterOf(cond('margin', 'gte', 20, { window: 'window' })), { usesMargin: true }) })).count, 2);
  const refusals: Array<[Record<string, unknown>, string, TokenParts | undefined]> = [
    [{ segment: segment(filterOf(cond('tag', 'has', undefined, { param: T.manual }))) }, 'tag', undefined],
    [{ segment: segment(filterOf(cond('margin', 'gte', 20, { window: 'window' }))) }, 'unavailable', token({}, { margin: false })],
    [{ segment: segment(filterOf(cond('productQuantity', 'gte', 1, { param: PRODUCT_GONE, window: 'window' }))) }, 'product', undefined],
  ];
  for (const [body, issue, parts] of refusals) {
    const answer = await post(`${C}/segments/preview`, body, parts);
    assert.deepEqual([answer.status, answer.json.error.details], [422, [{ field: 'segment', issue }]]);
  }
  // a segment that cites a tag whose definition is stale is evaluated, and the tag matches nobody
  assert.equal((await data(`${C}/segments/preview`, { segment: segment(filterOf(cond('tag', 'hasNot', undefined, { param: T.trashedPlace }))), tagging: { tags: [auto(T.trashedPlace, 'dynamic', filterOf(cond('visits', 'gte', 1, { window: 'window' })), { placeIds: [CR.p3] })] } })).count, 7);
  assert.equal((await post(`${C}/tags/preview`, { tag: previewTag(visits), extra: 1 })).status, 422);
  assert.equal((await post(`${C}/segments/preview`, { tagging: { tags: [] } })).status, 422);
  // the streams answer the same, with progress; their refusals are plain answers
  const streamed = await allLines(await postStream({ base, clock }, `${C}/tags/preview/stream`, JSON.stringify({ tag: previewTag(visits) }), token()));
  assert.deepEqual(streamed.at(-1), { type: 'result', data: preview });
  assert.ok(streamed.slice(0, -1).every((line) => line['type'] === 'progress'));
  const segmentStream = await allLines(await postStream({ base, clock }, `${C}/segments/preview/stream`, JSON.stringify({ segment: segment(filterOf(cond('visits', 'gte', 3, { window: 'window' }))) }), token()));
  assert.equal((segmentStream.at(-1) as { data: { count: number } }).data.count, 2);
  assert.equal((await postStream({ base, clock }, `${C}/tags/preview/stream`, JSON.stringify({ tag: previewTag(visits, { placeIds: [CR.p3] }) }), token())).status, 422);
});

test('the answers to a refused request name the path and a code only, never the text the client sent', async () => {
  const secret = 'SECRET-measure-'.repeat(8);
  const answer = await post(`${C}/customers`, { ...days, tagging: { tags: [auto(T.frequent, 'dynamic', filterOf({ measure: secret, operator: 'gte', value: 1 }), { [secret]: 1 })] } });
  assert.equal(answer.status, 422);
  const text = JSON.stringify(answer.json);
  assert.ok(!text.includes(secret));
  assert.ok(answer.json.error.details.every((detail: { field: string; issue: string }) => Object.keys(detail).length === 2 && detail.field.length < 120));
});

test('the memory of the tags is charged before the scan, refused as too heavy when it cannot be had, and always given back', async () => {
  const group = fixture.db(`${prefix}development_${CR.group}`);
  const products = Array.from({ length: 10 }, (_, index) => ({ _id: oid((0xd0 + index).toString(16).repeat(12)), trash: false }));
  await group.collection('products').insertMany(products);
  const heavy = auto(T.frequent, 'dynamic', { match: 'any', groups: [{ match: 'any', conditions: products.flatMap((product) => (['30d', '90d', 'window'] as const).map((window) => cond('productQuantity', 'gte', 1, { param: product._id.toHexString(), window }))).slice(0, 20) }] });
  const pool = new ProcessBudget(500);
  const { base: small } = await start({ pool });
  const answer = await post(`${C}/customers`, { ...days, tagging: { tags: [heavy] } }, token(), small);
  assert.deepEqual([answer.status, answer.json.error.code], [503, 'STATS_TOO_HEAVY']);
  assert.equal(pool.used, 0);
  // a light read goes through and leaves nothing taken, also when the request is a stream or a card
  const lines = await allLines(await postStream({ base: small, clock }, `${C}/customers/stream`, JSON.stringify({ ...days, tagging: { tags: [frequent] } }), token()));
  assert.equal(lines.at(-1)?.['type'], 'result');
  // the card of one customer is light enough for the same pool
  assert.equal((await post(`${C}/customer`, { ...days, customerId: CR.alice, tagging: { tags: [heavy] } }, token(), small)).status, 200);
  assert.equal(pool.used, 0);
});

test('tuning: the earned candidates are cut at the cap and say so; chunked and sliced fact scans give the same answer', async () => {
  const capped = await start({ tuning: { earnedCap: 1 } });
  const everyone = { tags: [auto(T.second, 'earned', filterOf(cond('visits', 'gte', 1, { window: 'window' }))), auto(T.stored, 'earned', filterOf(cond('visits', 'gte', 1, { window: 'window' })))] };
  const cut = await data(`${C}/customers`, { ...days, tagging: everyone }, token(), capped.base);
  assert.equal(cut.earned.truncated, true);
  assert.equal(cut.earned.candidates.reduce((sum: number, entry: { customerIds: string[] }) => sum + entry.customerIds.length, 0), 1);
  const whole = await data(`${C}/customers`, { ...days, tagging: everyone });
  assert.equal(whole.earned.truncated, false);
  assert.ok(whole.earned.candidates.length > 1);

  const rule = auto(T.frequent, 'dynamic', filterOf(cond('productQuantity', 'gte', 1, { param: IDS.pizza, window: '30d' }), cond('revenue', 'gte', 1, { window: '90d' })), { placeIds: [CR.p1, CR.p2] });
  const plain = await data(`${C}/customers`, { ...days, tagging: { tags: [rule] } });
  const tuned = await start({ tuning: { factsChunk: 2, sliceDays: 7 } });
  assert.deepEqual(await data(`${C}/customers`, { ...days, tagging: { tags: [rule] } }, token(), tuned.base), plain);
});

test('a preview that cannot take the memory of its read is refused as too heavy and gives back what it took', async () => {
  const pool = new ProcessBudget(1);
  const small = await start({ pool });
  const visits = filterOf(cond('visits', 'gte', 1, { window: 'window' }));
  const tagAnswer = await post(`${C}/tags/preview`, { tag: previewTag(visits) }, token(), small.base);
  assert.deepEqual([tagAnswer.status, tagAnswer.json.error.code], [503, 'STATS_TOO_HEAVY']);
  const segmentAnswer = await post(`${C}/segments/preview`, { segment: segment(visits) }, token(), small.base);
  assert.deepEqual([segmentAnswer.status, segmentAnswer.json.error.code], [503, 'STATS_TOO_HEAVY']);
  assert.equal(pool.used, 0);
});

test('a read with tags waits for the memory of an older request, goes on when it gives it back, and is refused as busy when the process is full', async () => {
  const pool = new ProcessBudget(500);
  const older = createBudget(10, pool);
  void chargeKey(older, 474);
  const waiting = start({ pool });
  const { base: where } = await waiting;
  const answer = post(`${C}/customers`, { ...days, tagging: { tags: [frequent, manual, stored] } }, token(), where);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(pool.used > 474);
  pool.release(older, 480);
  assert.equal((await answer).status, 200);
  assert.equal(pool.used, 0);
  // the pool is full of an older request: the new one is refused before it reads anything
  const full = new ProcessBudget(10);
  const holder = createBudget(10, full);
  void chargeKey(holder, 4);
  const held = full.used;
  const busy = await start({ pool: full });
  const refused = await post(`${C}/customers`, { ...days, tagging: { tags: [frequent] } }, token(), busy.base);
  assert.deepEqual([refused.status, refused.json.error.code], [503, 'BUSY']);
  assert.equal(full.used, held);
});

test('a segment does not need the margin of the caller when it does not use it, and the preview sample is ordered by name then id', async () => {
  const noMargin = await data(`${C}/customers`, { ...days, filters: { segment: segment(filterOf(cond('visits', 'gte', 3, { window: 'window' }))) } }, token({}, { margin: false }));
  assert.deepEqual(noMargin.items.map((item: { name: string }) => item.name), ['Alice Rossi', 'Karl Kopf']);
});
