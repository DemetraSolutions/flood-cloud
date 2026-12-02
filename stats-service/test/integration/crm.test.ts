import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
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
import { createRoutes } from '../../src/routes.ts';
import { ProcessBudget } from '../../src/semantic/merge.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, callBytes, postStream, receiveFile } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { CR, CRM_NOW, ED, EMPTY_GROUP, SECRETS, seedBigGroup, seedCrmFixture, seedEdgeGroups } from '../helpers/crm-fixture.ts';
import { unzip } from '../helpers/unzip.ts';
import type { TokenParts } from '../helpers/keys.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let tuned: StatsServer;
let tunedBase: string;
let base: string;
const clock = { now: Date.parse(CRM_NOW) };
const slots = new ExportSlots();
/** Every text the service answered or wrote in this suite: no secret may be in any of them. */
const everything: string[] = [];
const tuning: { sliceDays?: number; maxSliceRows?: number; maxCustomers?: number; rowCap?: number } = {};

/** Starts a server: the whole composition of the service (`null`) or the CRM routes alone with the slots and the limits of the test. */
async function start(options: Partial<CrmRouteOptions> | null): Promise<{ server: StatsServer; base: string }> {
  const routes = options === null ? createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now) : createCrmRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots, render: (format, doc, signal) => renderInWorker(format, doc, clock.now, signal), ...options });
  const created = createStatsServer({
    router: createRouter(routes as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  return { server: created, base: `http://127.0.0.1:${String(await created.listen(0, '127.0.0.1'))}` };
}

before(async () => {
  fixture = await openFixtureClient();
  await seedCrmFixture(fixture, prefix);
  await seedEdgeGroups(fixture, prefix);
  stats = await openStats(prefix);
  ({ server, base } = await start(null));
  // a second server whose limits a test turns by writing into `tuning`
  ({ server: tuned, base: tunedBase } = await start({
    tuning: {
      get sliceDays() {
        return tuning.sliceDays;
      },
      get maxSliceRows() {
        return tuning.maxSliceRows;
      },
      get maxCustomers() {
        return tuning.maxCustomers;
      },
      get rowCap() {
        return tuning.rowCap;
      },
    } as never,
  }));
});
after(async () => {
  await server.close(1000);
  await tuned.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
  const text = everything.join('\n');
  for (const secret of SECRETS) {
    assert.ok(!text.includes(secret), `a secret is in an answer: ${secret}`);
  }
});

const crm = { contactData: true, margin: true, profilingMonths: 12 };
const days = { from: '2026-11-01', to: '2026-11-30' };
const place = (hex: string): string => hex;

/** A token context of the CRM fixture. */
function token(overrides: Record<string, unknown> = {}, crmOverrides: Record<string, unknown> = {}): TokenParts {
  return { ctx: { groupId: CR.group, family: 'crm', crm: { ...crm, ...crmOverrides }, places: 'all', um: false, lang: 'it', ...overrides } };
}

/** Sends a JSON request and keeps what came back. */
async function post(path: string, body: Record<string, unknown>, parts: TokenParts = token(), where: string = base): Promise<{ status: number; json: any; headers: Headers }> {
  const answer = await call({ base: where, clock }, path, { body: JSON.stringify(body), token: parts });
  everything.push(JSON.stringify(answer.json));
  return { status: answer.status, json: answer.json, headers: answer.headers };
}
const data = async (path: string, body: Record<string, unknown>, parts?: TokenParts, where?: string): Promise<any> => {
  const answer = await post(path, body, parts, where);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return answer.json.data;
};
const C = '/internal/v1/crm';
const names = (items: Array<{ name: string | null }>): Array<string | null> => items.map((item) => item.name);

test('the directory of the window: every customer that may be profiled, with facts, status and segment (hand-checked)', async () => {
  const answer = await data(`${C}/customers`, days);
  assert.deepEqual(names(answer.items), ['Alice Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Gina Neri', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  assert.deepEqual(answer.meta.period, days);
  assert.deepEqual(answer.meta.window, { from: '2025-12-01', to: '2026-11-30', months: 12 });
  assert.equal(answer.meta.horizon, 'window');
  assert.equal(answer.meta.dataSince, '2026-01-10');
  assert.deepEqual(answer.meta.places.map((entry: { name: string }) => entry.name), ['Uno', 'Due']);
  const [alice, bruno, carla] = answer.items;
  // Alice: 4 visits (11-03 has two sales), 5 sales, 15 + 40 + 10 + 15 + 25 = 105, the two visits of the period 10 + 15 + 25 = 50
  assert.deepEqual(alice, {
    id: CR.alice, name: 'Alice Rossi', status: 'returning', segment: 'champions', visits: 4, visitsInPeriod: 2, sales: 5, revenue: 105, revenueInPeriod: 50, averageTicket: 21, averagePerVisit: 26.25, firstVisit: '2026-01-10', lastVisit: '2026-11-20', daysSinceLastVisit: 10,
    margin: { amount: 25.91, coverage: 0.4286 },
    contact: { hasEmail: true, hasPhone: true, points: 120, cards: 1 },
  });
  assert.deepEqual([bruno.status, bruno.visits, bruno.revenue, bruno.segment], ['new', 2, 32, 'needAttention']);
  assert.deepEqual([carla.status, carla.visitsInPeriod, carla.daysSinceLastVisit, carla.segment, carla.contact], ['dormant', 0, 234, 'atRisk', { hasEmail: true, hasPhone: true, points: 0, cards: 0 }]);
  assert.deepEqual(answer.items.map((item: { segment: string }) => item.segment), ['champions', 'needAttention', 'atRisk', 'loyal', 'promising', 'loyal', 'lost']);
  assert.deepEqual(answer.totals, { customers: 7, visits: 15, sales: 16, revenue: 282 });
  assert.deepEqual(answer.rfm, { method: 'terciles', customers: 7, discriminating: { recency: true, frequency: true, monetary: true } });
  assert.deepEqual(answer.page, { limit: 50, hasMore: false, nextCursor: null });
});

test('customers whose contact is in the trash, deleted, opted out or missing, and copies without an id, are in no list', async () => {
  const text = JSON.stringify(await data(`${C}/customers`, days));
  for (const gone of [CR.dora, CR.enzo, CR.fabio, CR.zeno, 'Dora', 'Enzo', 'Fabio', 'Zeno', 'Walk', 'Nobody']) {
    assert.ok(!text.includes(gone), gone);
  }
  // searching for them finds nothing
  for (const term of ['dora', 'enzo', 'fabio', 'zeno', 'walk']) {
    assert.deepEqual((await data(`${C}/customers`, { ...days, search: term })).items, []);
  }
  // their card is the same 404 as an id that exists nowhere
  const unknown = await post(`${C}/customer`, { ...days, customerId: 'ab'.repeat(12) });
  assert.equal(unknown.status, 404);
  for (const customerId of [CR.dora, CR.enzo, CR.fabio, CR.zeno]) {
    const answer = await post(`${C}/customer`, { ...days, customerId });
    assert.equal(answer.status, 404);
    assert.deepEqual(answer.json, unknown.json);
  }
});

test('the pages of the directory follow one another with the cursor; the search is a prefix of the name', async () => {
  const whole = (await data(`${C}/customers`, { ...days, sort: 'revenue', direction: 'desc' })).items.map((item: { id: string }) => item.id);
  const collected: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const answer = await data(`${C}/customers`, { ...days, sort: 'revenue', direction: 'desc', limit: 3, ...(cursor === undefined ? {} : { cursor }) });
    collected.push(...answer.items.map((item: { id: string }) => item.id));
    if (answer.page.nextCursor === null) {
      break;
    }
    cursor = answer.page.nextCursor;
  }
  assert.deepEqual(collected, whole);
  assert.deepEqual(whole, [CR.alice, CR.gina, CR.carla, CR.bruno, CR.karl, CR.ivo, CR.leap]);
  assert.deepEqual(names((await data(`${C}/customers`, { ...days, search: 'GI' })).items), ['Gina Neri']);
  assert.deepEqual((await data(`${C}/customers`, { ...days, search: 'neri' })).items, []);
  assert.deepEqual(names((await data(`${C}/customers`, { ...days, filters: { status: 'dormant' }, sort: 'daysSinceLastVisit', direction: 'desc' })).items), ['Leap Year', 'Carla Verdi', 'Karl Kopf']);
  assert.deepEqual(names((await data(`${C}/customers`, { ...days, filters: { segment: 'loyal', minVisits: 3 } })).items), ['Karl Kopf']);
  assert.deepEqual(names((await data(`${C}/customers`, { ...days, filters: { hasCard: true } })).items), ['Alice Rossi', 'Gina Neri']);
});

test('a manager of one place sees only her place: visits, revenue and the name copied there (the multi-place customer)', async () => {
  const pa = token({ places: [place(CR.p1)], actor: { kind: 'user', id: 'b'.repeat(24), role: 'PA' } }, { contactData: false, margin: false });
  const answer = await data(`${C}/customers`, days, pa);
  // Gina bought only in place 2: she does not exist for this manager
  assert.deepEqual(names(answer.items), ['Alice B. Rossi', 'Bruno Bianchi', 'Carla Verdi', 'Ivo Gialli', 'Karl Kopf', 'Leap Year']);
  const [alice] = answer.items;
  // 01-10 (15), 05-20 (40) and 11-03 (10 + 15) in place 1; the visit of place 2 is not hers
  assert.deepEqual([alice.visits, alice.visitsInPeriod, alice.sales, alice.revenue, alice.revenueInPeriod, alice.lastVisit, alice.daysSinceLastVisit], [3, 1, 4, 80, 25, '2026-11-03', 27]);
  assert.ok(alice.contact === undefined && alice.margin === undefined);
  assert.deepEqual(answer.meta.places.map((entry: { id: string }) => entry.id), [CR.p1]);
  // the card of a customer with no sale in her place is the 404 of an unknown id
  const gina = await post(`${C}/customer`, { ...days, customerId: CR.gina }, pa);
  const unknown = await post(`${C}/customer`, { ...days, customerId: 'ab'.repeat(12) }, pa);
  assert.equal(gina.status, 404);
  assert.deepEqual(gina.json, unknown.json);
  // a place outside the scope of the token is a 404 as well, and the search by name cannot see the other place
  assert.equal((await post(`${C}/customers`, { ...days, places: [CR.p2] }, pa)).status, 404);
  assert.deepEqual((await data(`${C}/customers`, { ...days, search: 'gina' }, pa)).items, []);
  const card = await data(`${C}/customer`, { ...days, customerId: CR.alice }, pa);
  assert.deepEqual([card.customer.name, card.customer.visits, card.customer.revenue], ['Alice B. Rossi', 3, 80]);
});

test('without contact data and without margin nothing of the contacts or of the costs is in a row', async () => {
  const bare = token({}, { contactData: false, margin: false });
  const answer = await data(`${C}/customers`, days, bare);
  assert.equal(answer.items.length, 7);
  assert.ok(answer.items.every((item: Record<string, unknown>) => !('contact' in item) && !('margin' in item)));
  const overview = await data(`${C}/overview`, days, bare);
  assert.equal(overview.loyalty, null);
  assert.equal(overview.birthdays, null);
  const card = await data(`${C}/customer`, { ...days, customerId: CR.alice }, bare);
  assert.ok(!('contact' in card.customer) && !('margin' in card.customer));
  // the filter on the cards is a filter on contact data; the birthdays are contact data
  const refused = await post(`${C}/customers`, { ...days, filters: { hasCard: true } }, bare);
  assert.deepEqual([refused.status, refused.json.error.details], [422, [{ field: 'filters.hasCard', issue: 'forbidden' }]]);
  assert.equal((await post(`${C}/birthdays`, {}, bare)).status, 403);
  assert.equal((await post(`${C}/birthdays/export`, { format: 'csv' }, bare)).status, 403);
  // the margin on its own, and the contact data on its own
  assert.ok((await data(`${C}/customers`, days, token({}, { contactData: false }))).items.every((item: Record<string, unknown>) => 'margin' in item && !('contact' in item)));
  assert.ok((await data(`${C}/customers`, days, token({}, { margin: false }))).items.every((item: Record<string, unknown>) => 'contact' in item && !('margin' in item)));
});

test('the card: facts, habits, favourite products, visits by month, margin and contact (hand-checked)', async () => {
  const { customer, meta } = await data(`${C}/customer`, { ...days, customerId: CR.alice });
  assert.equal(meta.horizon, 'window');
  assert.deepEqual([customer.name, customer.status, customer.visits, customer.sales, customer.revenue, customer.averageTicket, customer.averagePerVisit, customer.firstVisit, customer.lastVisit, customer.daysSinceLastVisit], ['Alice Rossi', 'returning', 4, 5, 105, 21, 26.25, '2026-01-10', '2026-11-20', 10]);
  assert.deepEqual(customer.margin, { amount: 25.91, coverage: 0.4286 });
  // the four visits fall on four different weekdays: the tie goes to the lowest (Tuesday, 2); all in the 12:00-18:00 slot, at the counter (the delivery of 11-03 comes second in the code order), paid cash
  assert.deepEqual(customer.habits, {
    weekday: { value: 2, visits: 1, share: 0.25 },
    timeSlot: { value: '12:00-18:00', visits: 4, share: 1 },
    orderChannel: { value: 'counter', visits: 4, share: 1 },
    paymentChannel: { value: 'cash', visits: 4, share: 1 },
  });
  assert.deepEqual(customer.favoriteProducts, [
    { id: 'e2'.repeat(12), code: 'BIR', name: 'Birra', quantity: 8 },
    { id: 'e1'.repeat(12), code: 'PIZ', name: 'Pizza', quantity: 5 },
  ]);
  assert.deepEqual(customer.visitsByMonth, [{ month: '2026-01', visits: 1, revenue: 15 }, { month: '2026-05', visits: 1, revenue: 40 }, { month: '2026-11', visits: 2, revenue: 50 }]);
  assert.deepEqual(customer.contact, { birthday: { month: 12, day: 5 }, hasEmail: true, hasPhone: true, points: 120, cards: 1 });
  // English names for the lines
  assert.equal((await data(`${C}/customer`, { ...days, customerId: CR.alice }, token({ lang: 'en' }))).customer.favoriteProducts[1].name, 'Pizza EN');
  // a customer without birth date, and one whose cards list has an entry that is not a card
  assert.equal((await data(`${C}/customer`, { ...days, customerId: CR.ivo })).customer.contact.birthday, null);
  assert.equal((await data(`${C}/customer`, { ...days, customerId: CR.gina })).customer.contact.cards, 1);
  // a customer whose id is stored as text is found
  assert.equal((await data(`${C}/customer`, { ...days, customerId: CR.karl })).customer.visits, 3);
});

test('the overview: new, returning and dormant (whole history), frequency, concentration, cohorts, RFM, identification (hand-checked)', async () => {
  const overview = await data(`${C}/overview`, days);
  assert.equal(overview.meta.horizon, 'history');
  assert.equal(overview.meta.historyFrom, '2010-01-01');
  assert.equal(overview.meta.dataSince, '2024-05-05');
  // active: Alice, Bruno, Gina, Ivo; new = first sale ever in the period (97); Alice returns (50); dormant: Carla, Karl, Leap and Marco (a sale in 2024 only)
  assert.deepEqual(overview.customers, { active: 4, new: { customers: 3, revenue: 97 }, returning: { customers: 1, revenue: 50 }, dormant: { customers: 4, asOf: '2026-11-30' } });
  assert.deepEqual(overview.frequency.map((row: { bucket: string; customers: number; revenue: number; share: number }) => [row.bucket, row.customers, row.revenue, row.share]), [['1', 1, 20, 0.25], ['2-3', 3, 127, 0.75], ['4-9', 0, 0, 0], ['10+', 0, 0, 0]]);
  assert.deepEqual(overview.concentration, { customers: 4, revenue: 147, top10: { customers: 4, revenue: 147, share: 1 }, top10Percent: { customers: 1, revenue: 50, share: 0.3401 } });
  // cohorts: customers whose first purchase ever is in the window; Alice (first sale 2024) and Marco (2024) are not in any
  assert.deepEqual(
    overview.cohorts.map((cohort: { month: string; customers: number; returns: Array<{ months: number; customers: number; rate: number | null; complete: boolean }> }) => [cohort.month, cohort.customers, cohort.returns.map((entry) => [entry.months, entry.customers, entry.rate, entry.complete])]),
    [
      ['2026-02', 1, [[1, 0, null, true], [3, 0, null, true], [6, 1, null, true], [12, 1, null, false]]],
      ['2026-03', 2, [[1, 1, null, true], [3, 1, null, true], [6, 1, null, true], [12, 1, null, false]]],
      ['2026-11', 3, [[1, 0, null, false], [3, 0, null, false], [6, 0, null, false], [12, 0, null, false]]],
    ],
  );
  assert.deepEqual(overview.rfm.segments.filter((row: { customers: number }) => row.customers > 0).map((row: { segment: string; customers: number; revenue: number }) => [row.segment, row.customers, row.revenue]), [['champions', 1, 105], ['loyal', 2, 75], ['promising', 1, 20], ['needAttention', 1, 32], ['atRisk', 1, 40], ['lost', 1, 10]]);
  assert.equal(overview.rfm.segments.length, 11);
  // all the normal sales of November: 17, 12 with an identified customer (the ones of the customers that opted out and so on are sales all the same), 3 copies without id
  assert.deepEqual(overview.identification.totals, { sales: 17, revenue: 459, identifiedSales: 12, identifiedRevenue: 411, copiesWithoutId: 3, salesShare: 0.7059, revenueShare: 0.8954 });
  assert.deepEqual(overview.identification.months.map((row: { month: string }) => row.month), ['2026-11']);
  assert.deepEqual(overview.birthdays, { days: 7, count: 2 });
  assert.deepEqual(overview.loyalty, {
    scope: 'group',
    months: [{ month: '2026-11', pointsEarned: 30, pointsUsed: 8, creditLoaded: 100, creditUsed: 10 }],
    totals: { pointsEarned: 30, pointsUsed: 8, creditLoaded: 100, creditUsed: 10 },
    activeCards: 2,
    prepaidInCirculation: 75.5,
    pointsHeld: 120,
    cardHolders: 2,
  });
});

test('the loyalty of a manager of one place: only the movements of the sales of her place, no balance of the group', async () => {
  const pa = token({ places: [place(CR.p1)], actor: { kind: 'user', id: 'b'.repeat(24), role: 'PA' } });
  const { loyalty, customers } = await data(`${C}/overview`, days, pa);
  assert.deepEqual(loyalty, {
    scope: 'perimeter',
    months: [{ month: '2026-11', pointsEarned: 10, pointsUsed: 3, creditLoaded: 0, creditUsed: 0 }],
    totals: { pointsEarned: 10, pointsUsed: 3, creditLoaded: 0, creditUsed: 0 },
    activeCards: 2,
    prepaidInCirculation: null,
    pointsHeld: null,
    cardHolders: null,
  });
  assert.equal(customers.active, 3);
  // a token for the whole group that names one place is a perimeter as well
  const one = (await data(`${C}/overview`, { ...days, places: [CR.p1] })).loyalty;
  assert.deepEqual([one.scope, one.prepaidInCirculation, one.pointsHeld, one.cardHolders], ['perimeter', null, null, null]);
  // a perimeter with the two places and the token for the group: still not the whole group
  assert.equal((await data(`${C}/overview`, { ...days, places: [CR.p1, CR.p2] })).loyalty.scope, 'perimeter');
});

test('the birthdays: month and day only, the name of the sales of the perimeter, for contacts that may be profiled', async () => {
  const list = await data(`${C}/birthdays`, {});
  assert.deepEqual(list, { today: '2026-12-02', days: 7, items: [{ id: CR.carla, name: 'Carla Verdi', month: 12, day: 3, inDays: 1 }, { id: CR.alice, name: 'Alice Rossi', month: 12, day: 5, inDays: 3 }] });
  // Luca (no sale), Dora (trash), Enzo (opted out) and Marco (a sale only before the window) are not there; 8 December is the seventh day, 9 December the eighth
  assert.deepEqual((await data(`${C}/birthdays`, { days: 8 })).items.map((item: { day: number }) => item.day), [3, 5]);
  assert.deepEqual((await data(`${C}/birthdays`, { days: 1 })).items, []);
  assert.deepEqual((await data(`${C}/birthdays`, { days: 31 })).items.map((item: { month: number; day: number }) => [item.month, item.day]), [[12, 3], [12, 5]]);
  // the manager of place 1 sees the name copied in her place
  const pa = token({ places: [place(CR.p1)], actor: { kind: 'user', id: 'b'.repeat(24), role: 'PA' } });
  assert.equal((await data(`${C}/birthdays`, { days: 7 }, pa)).items[1].name, 'Alice B. Rossi');
  assert.deepEqual((await data(`${C}/birthdays`, { places: [CR.p2] })).items.map((item: { id: string }) => item.id), [CR.alice]);
});

test('29 February is celebrated on the 28th in a year that has no 29th', async () => {
  const saved = clock.now;
  try {
    clock.now = Date.parse('2027-02-26T10:00:00Z');
    const list = await data(`${C}/birthdays`, { days: 3 });
    assert.deepEqual(list.items.map((item: { id: string; month: number; day: number; inDays: number }) => [item.id, item.month, item.day, item.inDays]), [[CR.leap, 2, 29, 2]]);
    // in a leap year the 28th is the 28th (and the sale of this customer is out of that window)
    clock.now = Date.parse('2028-02-27T10:00:00Z');
    assert.deepEqual((await data(`${C}/birthdays`, { days: 3 })).items, []);
  } finally {
    clock.now = saved;
  }
});

test('the surfaces: a token of one family never opens the routes of the other, and the CRM is closed to the platform roles', async () => {
  assert.equal((await post(`${C}/customers`, days, { ctx: { groupId: CR.group, places: 'all' } })).status, 401);
  assert.equal((await post('/internal/v1/query', { ...days, queries: [{ id: 'a', measures: ['revenue'] }] }, token())).status, 401);
  assert.equal((await post('/internal/v1/export', {}, token())).status, 401);
  assert.equal((await post(`${C}/customers`, days, token({ um: true }))).status, 401);
  for (const role of ['PSA', 'D']) {
    assert.equal((await post(`${C}/customers`, days, token({ actor: { kind: 'user', id: 'b'.repeat(24), role } }))).status, 401);
  }
  assert.equal((await post(`${C}/customers`, days, token({ actor: { kind: 'mcp', id: 'b'.repeat(24), role: 'SA' } }))).status, 401);
  // a statistics token still opens the statistics
  assert.equal((await post('/internal/v1/query', { ...days, queries: [{ id: 'a', measures: ['revenue'] }] }, { ctx: { groupId: CR.group, places: 'all' } })).status, 200);
  // the routes need POST and a JSON body like every other
  assert.equal((await call({ base, clock }, `${C}/customers`, { method: 'GET', token: false })).status, 405);
});

test('the validation answers 422 with the fields and never repeats the search term or the cursor', async () => {
  const term = 'zz‮HIDDEN';
  const refused = await post(`${C}/customers`, { ...days, search: term, cursor: 'SECRET-CURSOR!', limit: 500, filters: { status: 'x' } });
  assert.equal(refused.status, 422);
  assert.deepEqual(refused.json.error.details, [{ field: 'search', issue: 'format' }, { field: 'filters.status', issue: 'unknown' }, { field: 'limit', issue: 'range' }, { field: 'cursor', issue: 'format' }]);
  const text = JSON.stringify(refused.json);
  assert.ok(!text.includes('HIDDEN') && !text.includes('SECRET-CURSOR'));
  assert.equal((await post(`${C}/customer`, { ...days, customerId: { $ne: null } })).status, 422);
  assert.equal((await post(`${C}/overview`, { ...days, days: 40 })).status, 422);
  assert.equal((await post(`${C}/birthdays`, { period: 'today' })).status, 422);
  assert.equal((await post(`${C}/customers/export`, { ...days })).status, 422);
  assert.equal((await post(`${C}/customers/export`, { ...days, format: 'docx' })).status, 422);
  assert.equal((await post(`${C}/customers/export`, { ...days, format: 'csv', limit: 5 })).status, 422);
  // the places of the request must be in the scope of the token and exist
  assert.equal((await post(`${C}/customers`, { ...days, places: ['cd'.repeat(12)] })).status, 404);
  // a group that does not exist
  assert.equal((await post(`${C}/customers`, days, token({ groupId: 'ee'.repeat(12) }))).status, 404);
});

test('the files: the directory as CSV and XLSX, the rows in a header, no secret and no id (hand-checked)', async () => {
  const csv = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv', sort: 'revenue', direction: 'desc' }), token: token() });
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('x-export-rows'), '7');
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  const text = csv.body.toString('utf8');
  everything.push(text);
  const lines = text.split('\r\n');
  assert.ok(lines.some((line) => line.startsWith('"Alice Rossi";"Di ritorno";"Campioni";4;2;5;105,00;50,00;21,00;26,25;"')));
  assert.ok(lines.some((line) => line.includes('Finestra di profilazione') && line.includes('12 mesi')));
  assert.ok(!text.includes(CR.alice) && !text.includes('Dora') && !text.includes('Walk'));
  assert.ok(lines.find((line) => line.startsWith('"Cliente"'))?.includes('"Margine"'));
  // the filtered list is the file
  const filtered = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv', filters: { status: 'new' } }), token: token() });
  assert.equal(filtered.headers.get('x-export-rows'), '3');
  const xlsx = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'xlsx', search: 'ali' }), token: token({}, { margin: false }) });
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('x-export-rows'), '1');
  const parts = unzip(xlsx.body);
  const sheet = parts.get('xl/worksheets/sheet1.xml')?.toString('utf8') ?? '';
  everything.push(sheet);
  assert.ok(sheet.includes('Alice Rossi') && !sheet.includes('Bruno'));
  // the overview file has one sheet per block, the loyalty one included for a caller with contact data
  const overview = await callBytes({ base, clock }, `${C}/overview/export`, { body: JSON.stringify({ ...days, format: 'xlsx' }), token: token() });
  assert.equal(overview.status, 200);
  const sheets = [...unzip(overview.body).keys()].filter((name) => name.startsWith('xl/worksheets/'));
  assert.equal(sheets.length, 7);
  // summary 5, frequency 4, concentration 2, segments 11, cohorts 3, months 1, loyalty 1
  assert.equal(overview.headers.get('x-export-rows'), '27');
  const withoutContacts = await callBytes({ base, clock }, `${C}/overview/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token({}, { contactData: false }) });
  assert.ok(!withoutContacts.body.toString('utf8').includes('Fedeltà'));
  everything.push(withoutContacts.body.toString('utf8'));
  const birthdays = await callBytes({ base, clock }, `${C}/birthdays/export`, { body: JSON.stringify({ format: 'csv' }), token: token() });
  assert.equal(birthdays.headers.get('x-export-rows'), '2');
  const birthdayText = birthdays.body.toString('utf8');
  everything.push(birthdayText);
  assert.ok(birthdayText.includes('"Carla Verdi";"03/12";1') && birthdayText.includes('"Alice Rossi";"05/12";3'));
  assert.ok(!birthdayText.includes('1990'));
});

test('an export that is too big is refused, never cut; the slots are those of the statistics', async () => {
  tuning.rowCap = 3;
  try {
    const refused = await call({ base: tunedBase, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token() });
    assert.deepEqual([refused.status, (refused.json as { error: { code: string } }).error.code], [503, 'STATS_TOO_HEAVY']);
  } finally {
    delete tuning.rowCap;
  }
  const release = [slots.reserve(), slots.reserve()];
  try {
    for (const [path, body] of [['customers/export', { ...days, format: 'csv' }], ['overview/export', { ...days, format: 'csv' }], ['birthdays/export', { format: 'csv' }]] as const) {
      const busy = await call({ base: tunedBase, clock }, `${C}/${path}`, { body: JSON.stringify(body), token: token() });
      assert.equal(busy.status, 503, path);
      assert.equal(busy.headers.get('retry-after'), '1');
    }
    const busyStream = await postStream({ base: tunedBase, clock }, `${C}/customers/export/stream`, JSON.stringify({ ...days, format: 'csv' }), token());
    assert.equal(busyStream.status, 503);
    await busyStream.text();
  } finally {
    release.forEach((give) => give());
  }
  // the slot is given back once the file is out
  assert.equal((await callBytes({ base: tunedBase, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token() })).status, 200);
});

test('the streams: progress per phase, then the same answer as the plain route; refusals before the stream are plain answers', async () => {
  const plain = await data(`${C}/customers`, { ...days, limit: 2 });
  const lines = await allLines(await postStream({ base, clock }, `${C}/customers/stream`, JSON.stringify({ ...days, limit: 2 }), token()));
  everything.push(JSON.stringify(lines));
  assert.ok(lines.slice(0, -1).every((line) => line['type'] === 'progress' && line['phase'] === 'customers'));
  assert.deepEqual(lines.at(-1), { type: 'result', data: plain });
  const overview = await allLines(await postStream({ base, clock }, `${C}/overview/stream`, JSON.stringify(days), token()));
  everything.push(JSON.stringify(overview));
  assert.deepEqual([...new Set(overview.slice(0, -1).map((line) => line['phase']))].sort(), ['customers', 'sales']);
  assert.equal(((overview.at(-1) as { data: { customers: { active: number } } }).data).customers.active, 4);
  const card = await allLines(await postStream({ base, clock }, `${C}/customer/stream`, JSON.stringify({ ...days, customerId: CR.alice }), token()));
  everything.push(JSON.stringify(card));
  assert.equal((card.at(-1) as { data: { customer: { visits: number } } }).data.customer.visits, 4);
  assert.ok(card.slice(0, -1).every((line) => line['phase'] === 'customer'));
  // the card of an unknown customer ends the stream with the error line
  const missing = await allLines(await postStream({ base, clock }, `${C}/customer/stream`, JSON.stringify({ ...days, customerId: CR.dora }), token()));
  assert.deepEqual(missing.at(-1), { type: 'error', error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' } });
  // refusals found before the first read
  const birthdayStream = await allLines(await postStream({ base, clock }, `${C}/birthdays/stream`, JSON.stringify({ days: 7 }), token()));
  everything.push(JSON.stringify(birthdayStream));
  assert.deepEqual(birthdayStream.at(-1), { type: 'result', data: await data(`${C}/birthdays`, {}) });
  for (const bad of [{ places: ['cd'.repeat(12)] }, { days: 99 }]) {
    const refusedStream = await postStream({ base, clock }, `${C}/birthdays/stream`, JSON.stringify(bad), token());
    assert.equal(refusedStream.status, 'places' in bad ? 404 : 422);
    await refusedStream.text();
  }
  for (const path of ['customers', 'overview', 'customer']) {
    const refused = await postStream({ base, clock }, `${C}/${path}/stream`, JSON.stringify({ ...days, places: ['cd'.repeat(12)], ...(path === 'customer' ? { customerId: CR.alice } : {}) }), token());
    assert.equal(refused.status, 404);
    await refused.text();
    const invalid = await postStream({ base, clock }, `${C}/${path}/stream`, JSON.stringify({ nonsense: 1 }), token());
    assert.equal(invalid.status, 422);
    await invalid.text();
  }
  // the export streams: a file with its rows in the last line
  const customers = receiveFile(await allLines(await postStream({ base, clock }, `${C}/customers/export/stream`, JSON.stringify({ ...days, format: 'csv' }), token())));
  assert.equal(customers.contentType, 'text/csv; charset=utf-8');
  everything.push(customers.bytes.toString('utf8'));
  assert.ok(customers.bytes.toString('utf8').includes('Alice Rossi'));
  const all = await allLines(await postStream({ base, clock }, `${C}/overview/export/stream`, JSON.stringify({ ...days, format: 'xlsx' }), token()));
  assert.equal((all.at(-1) as { rows: number }).rows, await overviewRows());
  for (const [path, body, rows] of [['customers', days, 7], ['overview', days, 27], ['birthdays', {}, 2]] as const) {
    const pdf = await allLines(await postStream({ base, clock }, `${C}/${path}/export/stream`, JSON.stringify({ ...body, format: 'pdf' }), token()));
    const end = pdf.at(-1) as { type: string; rows: number; bytes: number };
    assert.deepEqual([end.type, end.rows, receiveFile(pdf).bytes.subarray(0, 5).toString()], ['fileEnd', rows, '%PDF-']);
  }
  const birthdays = await allLines(await postStream({ base, clock }, `${C}/birthdays/export/stream`, JSON.stringify({ format: 'csv', days: 7 }), token()));
  assert.equal((birthdays.at(-1) as { rows: number }).rows, 2);
  for (const path of ['customers', 'overview', 'birthdays']) {
    const refused = await postStream({ base, clock }, `${C}/${path}/export/stream`, JSON.stringify({ format: 'csv', places: ['cd'.repeat(12)], ...(path === 'birthdays' ? {} : days) }), token());
    assert.equal(refused.status, 404);
    await refused.text();
    const invalid = await postStream({ base, clock }, `${C}/${path}/export/stream`, JSON.stringify({ nonsense: 1 }), token());
    assert.equal(invalid.status, 422);
    await invalid.text();
  }
});

/** The rows of the overview file as the plain route says them. */
async function overviewRows(): Promise<number> {
  const file = await callBytes({ base, clock }, `${C}/overview/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token() });
  return Number(file.headers.get('x-export-rows'));
}

test('slices of one day, a slice that holds too many rows and a request that has too many customers give the same answers or the right refusal', async () => {
  const whole = await data(`${C}/overview`, days);
  const wholeCustomers = await data(`${C}/customers`, days);
  tuning.sliceDays = 45;
  try {
    assert.deepEqual(await data(`${C}/overview`, days, token(), tunedBase), whole);
    assert.deepEqual(await data(`${C}/customers`, days, token(), tunedBase), wholeCustomers);
  } finally {
    delete tuning.sliceDays;
  }
  // a slice of 3 rows at most: the long slices are read again in halves until each holds what it may (12 November has 3 visits); a day with more rows than that is too heavy
  tuning.maxSliceRows = 3;
  try {
    assert.deepEqual(await data(`${C}/customers`, days, token(), tunedBase), wholeCustomers);
  } finally {
    delete tuning.maxSliceRows;
  }
  tuning.maxSliceRows = 2;
  try {
    const heavy = await post(`${C}/customers`, days, token(), tunedBase);
    assert.deepEqual([heavy.status, heavy.json.error.code], [503, 'STATS_TOO_HEAVY']);
  } finally {
    delete tuning.maxSliceRows;
  }
  tuning.maxCustomers = 3;
  try {
    const heavy = await post(`${C}/customers`, days, token(), tunedBase);
    assert.deepEqual([heavy.status, heavy.json.error.code], [503, 'STATS_TOO_HEAVY']);
  } finally {
    delete tuning.maxCustomers;
  }
});
