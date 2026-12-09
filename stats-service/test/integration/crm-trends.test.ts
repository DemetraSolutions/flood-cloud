import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { CRM_PATHS, createCrmRoutes } from '../../src/crm/route.ts';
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
import { allLines, call, postStream } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { FAMILY, PERSONAL, TR, cid, seedTrendsFixture, trendsContacts, trendsSales } from '../helpers/trends-fixture.ts';
import type { TokenParts } from '../helpers/keys.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let tuned: StatsServer;
let base: string;
let tunedBase: string;
/** 2 December 2026, 11:00 in Rome: the last month that is over is November. */
const clock = { now: Date.parse('2026-12-02T10:00:00Z') };
const tuning: { maxCustomers?: number } = {};
/** What the logger of the service wrote. */
const logged: string[] = [];
/** Every answer of this suite (200 and errors): none may hold anything personal. */
const answers: Array<{ status: number; json: any }> = [];

/** Starts a server: the whole composition of the service (`null`) or the CRM routes alone with the limits of the test. */
async function start(options: Partial<CrmRouteOptions> | null): Promise<{ server: StatsServer; base: string }> {
  const routes = options === null ? createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now) : createCrmRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots: new ExportSlots(), render: (format, doc, signal) => renderInWorker(format, doc, clock.now, signal), ...options });
  const created = createStatsServer({
    router: createRouter(routes as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'info', write: (line) => void logged.push(line), now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 262_144,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  return { server: created, base: `http://127.0.0.1:${String(await created.listen(0, '127.0.0.1'))}` };
}

before(async () => {
  fixture = await openFixtureClient();
  await seedTrendsFixture(fixture, prefix);
  stats = await openStats(prefix);
  ({ server, base } = await start(null));
  ({ server: tuned, base: tunedBase } = await start({
    tuning: {
      get maxCustomers() {
        return tuning.maxCustomers;
      },
    } as never,
  }));
});

after(async () => {
  await server.close(1000);
  await tuned.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
  deepScan();
});

const T = '/internal/v1/crm/trends';
const crm = { contactData: true, margin: false, profilingMonths: 12 };

/** The token of an AI client: aggregate customer data, a user name only, acting for a user of role SA. */
function token(group: string = TR.group, crmOverrides: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}): TokenParts {
  return { ctx: { groupId: group, family: 'crm', crm: { ...crm, ...crmOverrides }, places: 'all', um: false, lang: 'it', userLabels: 'userName', customerData: 'aggregate', actor: { kind: 'user', id: 'b'.repeat(24), role: 'SA' }, ...overrides } };
}

/** The token of the backoffice: everything about the customers. */
const full = (): TokenParts => token(TR.group, {}, { userLabels: 'full', customerData: 'full', actor: { kind: 'user', id: 'b'.repeat(24), role: 'SA' } });

async function post(path: string, body: Record<string, unknown>, parts: TokenParts = token(), where: string = base): Promise<{ status: number; json: any }> {
  const answer = await call({ base: where, clock }, path, { body: JSON.stringify(body), token: parts });
  if (path === T) {
    answers.push({ status: answer.status, json: answer.json });
  }
  return { status: answer.status, json: answer.json };
}

/** A trends answer: the period of three months that ends with November. */
async function trends(section: string, extra: Record<string, unknown> = {}, parts?: TokenParts, where?: string): Promise<any> {
  const answer = await post(T, { section, to: '2026-11', months: 3, ...extra }, parts, where);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return answer.json.data;
}

const rule = (condition: Record<string, unknown>): Record<string, unknown> => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });
const tag = (id: string, filter: Record<string, unknown> | null, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  filter === null ? { id, revision: 1, kind: 'manual', placeIds: [], usesContactData: false, ...extra } : { id, revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter, usesContactData: false, ...extra };
const segment = (id: string, filter: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, filter, usesContactData: false, usesMargin: false, ...extra });
const ID = (n: number): string => n.toString(16).padStart(2, '0').repeat(12);

const tags = {
  often: tag(ID(0x61), rule({ measure: 'visits', operator: 'gte', value: 2, window: 'window' })),
  ten: tag(TR.tagTen, null),
  one: tag(TR.tagOne, null),
  march: tag(ID(0x62), rule({ measure: 'birthMonth', operator: 'eq', value: 3 }), { usesContactData: true }),
  everyone: tag(ID(0x63), rule({ measure: 'visits', operator: 'gte', value: 1, window: 'window' })),
  trashedPlace: tag(ID(0x64), rule({ measure: 'visits', operator: 'gte', value: 1, window: 'window' }), { placeIds: [TR.p3] }),
};

test('the overview: new, returning and dormant customers, the frequency and the concentration (hand-checked)', async () => {
  const answer = await trends('overview');
  assert.equal(answer.section, 'overview');
  assert.deepEqual(answer.meta, {
    period: { from: '2026-09', to: '2026-11' },
    window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
    horizon: 'history',
    historyFrom: '2010-01-01',
    dataSince: '2026-01',
    places: [TR.p1, TR.p2, TR.p4],
    minCustomers: 10,
    amountsRoundedTo: 10,
  });
  const { result } = answer;
  assert.equal(result.status, 'ok');
  // 22 regulars + 3 frequent (returning), 12 fresh + 6 of the second place (new): 43 visited, less the fresh one who is 17 on the last day of the period (a minor is not a customer of a trends read). The opted out, the trashed,
  // the deleted contact and the sale with no contact are out (they would add 777 each)
  assert.equal(result.activeCustomers, 42);
  // new and returning are counts: the amounts are published by the frequency alone (they partition the same customers, so another partition would give a hidden amount back)
  assert.deepEqual(result.new, { customers: 17, customerShare: 0.405, suppressed: false });
  assert.deepEqual(result.returning, { customers: 25, customerShare: 0.595, suppressed: false });
  // the 11 who bought in February were last seen before the period (the 3 minors who bought in March are not customers of the read)
  assert.deepEqual(result.dormant, { customers: 11, suppressed: false, asOf: '2026-11-30' });
  // the 3 frequent customers (5 visits) are 3: hidden; the smallest cell left with customers, the ones of a single visit (17), goes with them. One fresh customer spent 1000 of the 1735 of the two hidden cells taken
  // as one (more than half): the partition shows no amount and no share of an amount at all
  assert.deepEqual(
    result.frequency,
    [
      { bucket: '1', customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true },
      { bucket: '2-3', customers: 22, customerShare: 0.524, revenue: null, revenueShare: null, suppressed: false },
      { bucket: '4-9', customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true },
      { bucket: '10+', customers: 0, customerShare: 0, revenue: null, revenueShare: null, suppressed: false },
    ],
  );
  // the best ten: 1000 + 3 x 150 + 6 x 40 = 1690, and one customer holds 1000 of them (more than half): no share leaves, as the amount of that customer would (the best tenth is 5 customers: never shown)
  assert.deepEqual(result.concentration, { top10Share: null, top10PercentShare: null });
});

test('the length of the period changes what is counted; a year reaches back to December', async () => {
  const month = await trends('overview', { months: 1 });
  assert.deepEqual(month.meta.period, { from: '2026-11', to: '2026-11' });
  // everybody has a single visit in November: one bucket holds the 42 and the others are empty
  assert.deepEqual(month.result.frequency.map((cell: { bucket: string; customers: number | null }) => [cell.bucket, cell.customers]), [['1', 42], ['2-3', 0], ['4-9', 0], ['10+', 0]]);
  assert.equal(month.result.activeCustomers, 42);
  const year = await trends('overview', { months: 12 });
  assert.deepEqual(year.meta.period, { from: '2025-12', to: '2026-11' });
  // January, February and the rest are in the period now: the 22 regulars have 3 or 4 visits, the dormants of February are active
  assert.equal(year.result.activeCustomers, 53);
  assert.equal(year.result.dormant.customers, 0);
});

test('only the last month that is over is accepted, as the accounting day of the group says', async () => {
  for (const to of ['2026-10', '2026-12', '2027-01', '2025-11']) {
    const answer = await post(T, { section: 'overview', to, months: 3 });
    assert.equal(answer.status, 422, to);
    assert.deepEqual(answer.json.error.details, [{ field: 'to', issue: 'notLastClosedMonth' }]);
  }
  // at 23:30 UTC on 31 December (Rome is already in January) December is over
  const before = clock.now;
  clock.now = Date.parse('2026-12-31T23:30:00Z');
  assert.equal((await post(T, { section: 'overview', to: '2026-11', months: 3 })).status, 422);
  assert.equal((await post(T, { section: 'overview', to: '2026-12', months: 3 })).status, 200);
  clock.now = before;
});

test('the lengths of period are four, and the body is a closed allowlist (the refusal never repeats a value)', async () => {
  for (const months of [0, 2, 4, 24]) {
    const answer = await post(T, { section: 'rfm', to: '2026-11', months });
    assert.equal(answer.status, 422);
    assert.deepEqual(answer.json.error.details, [{ field: 'months', issue: 'range' }]);
  }
  const personal = cid(FAMILY.regular, 1);
  const answer = await post(T, { section: 'overview', to: '2026-11', months: 3, customerId: personal, places: [TR.p1], filters: { customers: [personal] }, '$where': 'x' });
  assert.equal(answer.status, 422);
  assert.deepEqual(answer.json.error.details.map((detail: { field: string }) => detail.field).sort(), ['$where', 'customerId', 'filters', 'places']);
  assert.ok(!JSON.stringify(answer.json).includes(personal));
  // a body that is not an object, and an empty one
  assert.equal((await post(T, {})).status, 422);
});

test('the perimeter is the whole group, one company or one place: never a list, and what is outside is a 404', async () => {
  const company = await trends('overview', { companyId: TR.company1 });
  assert.deepEqual(company.meta.places, [TR.p1]);
  // without the 6 customers of the second place
  assert.equal(company.result.new.customers, 11);
  assert.equal(company.result.activeCustomers, 36);
  const second = await trends('overview', { placeId: TR.p2 });
  assert.deepEqual(second.meta.places, [TR.p2]);
  // 6 customers: nothing can be shown
  assert.equal(second.result.status, 'insufficient');
  assert.equal(second.result.activeCustomers, null);
  assert.deepEqual(second.result.new, { customers: null, customerShare: null, suppressed: true });
  assert.deepEqual(second.result.concentration, { top10Share: null, top10PercentShare: null });
  // a company whose only place has no sale: nothing, and no first sale to tell of
  const nothing = await trends('overview', { companyId: TR.company3 });
  assert.equal(nothing.result.status, 'insufficient');
  assert.equal(nothing.meta.dataSince, null);
  for (const extra of [{ companyId: 'cd'.repeat(12) }, { placeId: 'cd'.repeat(12) }, { placeId: TR.p3 }, { companyId: TR.company2 }]) {
    const none = await post(T, { section: 'overview', to: '2026-11', months: 3, ...extra }, extra['companyId'] === TR.company2 ? token(TR.group, {}, { places: [TR.p1] }) : token());
    assert.equal(none.status, 404, JSON.stringify(extra));
    assert.equal(none.json.error.code, 'PLACE_NOT_FOUND');
  }
  assert.equal((await post(T, { section: 'overview', to: '2026-11', months: 3, placeId: TR.p1, companyId: TR.company1 })).status, 422);
  // a token of one place sees its own places only: whole group is that place
  const only = await trends('overview', {}, token(TR.group, {}, { places: [TR.p1] }));
  assert.deepEqual(only.meta.places, [TR.p1]);
  // a group with no place at all
  const empty = await trends('overview', {}, token(TR.empty));
  assert.deepEqual([empty.result.status, empty.meta.places, empty.meta.dataSince], ['insufficient', [], null]);
});

test('the dormant customers: none is a zero, a few are hidden', async () => {
  const none = await trends('overview', {}, token(TR.noDormant));
  assert.deepEqual([none.result.status, none.result.activeCustomers, none.result.dormant.customers, none.result.dormant.suppressed], ['ok', 10, 0, false]);
  // ten new customers: shown, and the returning (nobody) is a published zero
  assert.deepEqual(none.result.new, { customers: 10, customerShare: 1, suppressed: false });
  assert.deepEqual(none.result.returning, { customers: 0, customerShare: 0, suppressed: false });
  // the amounts are in the frequency, with nothing hidden: 10 customers of 20 euros
  assert.deepEqual(none.result.frequency[0], { bucket: '1', customers: 10, customerShare: 1, revenue: 200, revenueShare: 1, suppressed: false });
  const few = await trends('overview', {}, token(TR.fewDormant));
  assert.deepEqual(few.result.dormant, { customers: null, suppressed: true, asOf: '2026-11-30' });
});

test('the cohorts of the months of the period never give back the customers that the overview hides as new or returning', async () => {
  // 40 new and 3 returning in November: returning is hidden (3) and so is new (complementary); the total, 43, is published
  const month = await trends('overview', { months: 1 }, token(TR.fewReturning));
  assert.deepEqual([month.result.activeCustomers, month.result.new, month.result.returning], [43, { customers: null, customerShare: null, suppressed: true }, { customers: null, customerShare: null, suppressed: true }]);
  // the cohort of November IS the new customers: 40, and 43 - 40 would be the returning ones; it is hidden as well
  const cohorts = await trends('cohorts', { months: 1 }, token(TR.fewReturning));
  assert.deepEqual(
    cohorts.result.cohorts.map((cohort: { month: string; customers: number | null; suppressed: boolean; returns: unknown[] }) => [cohort.month, cohort.customers, cohort.suppressed, cohort.returns.length]),
    [['2026-01', null, true, 0], ['2026-11', null, true, 0]],
  );
  // with the overview showing both, the cohort of the month is published (the main group: 17 new and 25 returning)
  assert.deepEqual((await trends('cohorts')).result.cohorts.map((cohort: { month: string; customers: number | null }) => [cohort.month, cohort.customers]), [['2026-01', 25], ['2026-02', 11], ['2026-11', 17]]);
  // the overview shows both with a period of one month too: the cohorts stay
  const before = await trends('cohorts', { months: 1 });
  assert.deepEqual(before.result.cohorts.map((cohort: { month: string; customers: number | null }) => [cohort.month, cohort.customers]), [['2026-01', 25], ['2026-02', 11], ['2026-11', 17]]);
});

test('the cohorts: a cohort needs 10 customers, a rate needs 20 and a split of at least 10 and 10 (hand-checked)', async () => {
  const answer = await trends('cohorts');
  assert.equal(answer.meta.horizon, 'history');
  assert.equal(answer.result.status, 'ok');
  assert.deepEqual(
    answer.result.cohorts.map((cohort: { month: string; customers: number | null; suppressed: boolean }) => [cohort.month, cohort.customers, cohort.suppressed]),
    [['2026-01', 25, false], ['2026-02', 11, false], ['2026-11', 17, false]],
  );
  // January: 22 regulars + 3 frequent. 11 came back in February (the months after: 11 for 1, 3 and 6 months, and the 14 who did not are enough), all 25 within a year (but the year is not over)
  assert.deepEqual(answer.result.cohorts[0].returns, [
    { months: 1, rate: 0.44, complete: true },
    { months: 3, rate: 0.44, complete: true },
    { months: 6, rate: 0.44, complete: true },
    { months: 12, rate: 1, complete: false },
  ]);
  // February: 11 customers, too few for a rate
  assert.deepEqual(answer.result.cohorts[1].returns.map((back: { rate: number | null }) => back.rate), [null, null, null, null]);
  // a hidden cohort has no returns at all (the 3 customers of March are minors: they are not customers of the read, and a month of theirs is not there)
  const small = await trends('cohorts', { months: 12 }, token(TR.fewReturning));
  assert.deepEqual(small.result.cohorts.find((cohort: { month: string }) => cohort.month === '2026-01').returns, []);
  // November: 17 customers, nothing is over yet
  assert.deepEqual(answer.result.cohorts[2].returns.map((back: { complete: boolean }) => back.complete), [false, false, false, false]);
  assert.equal((await trends('cohorts', { placeId: TR.p2 })).result.status, 'insufficient');
  assert.deepEqual((await trends('cohorts', { placeId: TR.p2 })).result.cohorts, []);
});

test('the RFM segments: the same customers as the directory of the backoffice, hidden when too few', async () => {
  const answer = await trends('rfm');
  assert.equal(answer.meta.horizon, 'window');
  assert.equal(answer.result.status, 'ok');
  // the 57 customers of the window, less the 4 minors at the end of the period: the same population as the tags and the segments
  assert.equal(answer.result.customers, 53);
  assert.equal(answer.result.method, 'quintiles');
  assert.deepEqual(answer.result.segments.map((cell: { segment: string }) => cell.segment), ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost']);
  // the directory of the backoffice (full customer data) has the minors too: 57, which is 53 and the 4 that are not customers of a trends read
  const directory = await post('/internal/v1/crm/customers', { from: '2026-09-01', to: '2026-11-30', limit: 200 }, full());
  assert.equal(directory.status, 200);
  assert.equal(directory.json.data.items.length, 57);
  const shown = answer.result.segments.filter((cell: { suppressed: boolean }) => !cell.suppressed);
  assert.ok(shown.every((cell: { customers: number; revenue: number | null }) => (cell.customers === 0 || cell.customers >= 10) && (cell.revenue === null || cell.revenue % 10 === 0)));
  const hidden = 53 - shown.reduce((sum: number, cell: { customers: number }) => sum + cell.customers, 0);
  // what is hidden is at least two cells and at least ten customers
  assert.ok(answer.result.segments.length === shown.length || (answer.result.segments.length - shown.length >= 2 && hidden >= 10));
  const few = await trends('rfm', { placeId: TR.p2 });
  assert.equal(few.result.status, 'insufficient');
  assert.equal(few.result.customers, null);
  assert.equal(few.result.segments.length, 11);
  assert.ok(few.result.segments.every((cell: { suppressed: boolean }) => cell.suppressed));
});

test('the birthdays: adults only (at the end of the period), the month and nothing else; a month with 1 or 2 customers is hidden with another', async () => {
  const answer = await trends('birthdays');
  assert.equal(answer.result.status, 'ok');
  // 12 in March, 11 in June, one in July, one in November (18 years old on 30 November, the last day of the period): 25. The three minors born in March 2010 and the customer who is 18 on 1 December are out
  assert.equal(answer.result.withBirthDate, 25);
  assert.deepEqual(
    answer.result.months.map((cell: { month: number; customers: number | null; suppressed: boolean }) => [cell.month, cell.customers, cell.suppressed]),
    [[1, 0, false], [2, 0, false], [3, 12, false], [4, 0, false], [5, 0, false], [6, null, true], [7, null, true], [8, 0, false], [9, 0, false], [10, 0, false], [11, null, true], [12, 0, false]],
  );
  assert.equal(answer.result.months[2].customerShare, 0.48);
  // the answer of the same period is the same on any other day: nobody turns 18 between two calls
  const before = clock.now;
  clock.now = Date.parse('2026-12-20T10:00:00Z');
  assert.deepEqual((await trends('birthdays')).result, answer.result);
  clock.now = before;
  // no contact data: nothing to say
  const none = await trends('birthdays', {}, token(TR.group, { contactData: false }));
  assert.deepEqual([none.result.status, none.result.withBirthDate, none.result.months.length, none.result.months.every((cell: { customers: number | null }) => cell.customers === null)], ['unavailable', null, 12, true]);
  // too few with a birth date
  const few = await trends('birthdays', { placeId: TR.p2 });
  assert.deepEqual([few.result.status, few.result.withBirthDate, few.result.months.every((cell: { suppressed: boolean }) => cell.suppressed)], ['insufficient', null, true]);
});

test('the tags: counts from 10 customers with 10 left, never a name; a tag that needs contact data is unavailable without it; a tag of a place in the trash is stale', async () => {
  const body = { tagging: { tags: Object.values(tags) } };
  const answer = await trends('tags', body);
  assert.equal(answer.result.status, 'ok');
  // the 57 customers of the window, less the 4 minors at the end of the period
  assert.equal(answer.result.population, 53);
  const byId = new Map<string, any>(answer.result.items.map((item: { id: string }) => [item.id, item]));
  // visits >= 2 in the window: 22 regulars and 3 frequent customers of 53
  assert.deepEqual(byId.get(tags.often['id'] as string), { id: tags.often['id'], state: 'ok', customers: 25, share: 0.472, suppressed: false });
  // stored by hand to 10 regulars (the opted out customer and the 3 minors with the same tag are not counted)
  assert.deepEqual(byId.get(TR.tagTen), { id: TR.tagTen, state: 'ok', customers: 10, share: 0.189, suppressed: false });
  // one customer, everybody: hidden
  assert.deepEqual(byId.get(TR.tagOne), { id: TR.tagOne, state: 'ok', customers: null, share: null, suppressed: true });
  assert.deepEqual(byId.get(tags.everyone['id'] as string), { id: tags.everyone['id'], state: 'ok', customers: null, share: null, suppressed: true });
  // born in March: 12 adults. The 3 minors of March 2010 are not in it (the preview of the backoffice counts 15)
  assert.deepEqual(byId.get(tags.march['id'] as string), { id: tags.march['id'], state: 'ok', customers: 12, share: 0.226, suppressed: false });
  const preview = await post('/internal/v1/crm/tags/preview', { tag: tags.march }, full());
  assert.equal(preview.json.data.count, 15);
  assert.deepEqual(byId.get(tags.trashedPlace['id'] as string), { id: tags.trashedPlace['id'], state: 'stale', customers: null, share: null, suppressed: false });
  // the order is the order of the request, and an id of a tag nobody sent never appears
  assert.deepEqual(answer.result.items.map((item: { id: string }) => item.id), Object.values(tags).map((one) => one['id']));
  // without contact data the tag about the month of birth is not available at all
  const bare = await trends('tags', body, token(TR.group, { contactData: false }));
  assert.deepEqual(bare.result.items.find((item: { id: string }) => item.id === tags.march['id']), { id: tags.march['id'], state: 'unavailable', customers: null, share: null, suppressed: false });
  assert.equal(bare.result.items.find((item: { id: string }) => item.id === tags.often['id']).customers, 25);
  // a small perimeter: nothing is counted
  const few = await trends('tags', { ...body, placeId: TR.p2 });
  assert.equal(few.result.status, 'insufficient');
  assert.equal(few.result.population, null);
  assert.deepEqual(few.result.items.map((item: { state: string; suppressed: boolean }) => [item.state, item.suppressed]), [['ok', true], ['ok', true], ['ok', true], ['ok', true], ['ok', true], ['stale', false]]);
});

test('the segments: the same rules, the minors out of the months of birth, a cited tag, the margin and contact data only where allowed', async () => {
  const segments = {
    returning: segment(ID(0x71), rule({ measure: 'status', operator: 'in', value: ['returning'] })),
    march: segment(ID(0x72), rule({ measure: 'birthMonth', operator: 'eq', value: 3 }), { usesContactData: true }),
    margin: segment(ID(0x73), rule({ measure: 'margin', operator: 'gte', value: 0, window: 'window' }), { usesMargin: true }),
    gone: segment(ID(0x74), rule({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: TR.goneProduct })),
    tagged: segment(ID(0x75), rule({ measure: 'tag', operator: 'has', param: TR.tagTen })),
    cited: segment(ID(0x76), rule({ measure: 'tag', operator: 'has', param: tags.march['id'] as string })),
  };
  const body = { segments: Object.values(segments), tagging: { tags: [tags.ten, tags.march] } };
  const answer = await trends('segments', body);
  assert.equal(answer.result.status, 'ok');
  assert.equal(answer.result.population, 53);
  const byId = new Map<string, any>(answer.result.items.map((item: { id: string }) => [item.id, item]));
  assert.deepEqual(byId.get(ID(0x71)), { id: ID(0x71), state: 'ok', customers: 25, share: 0.472, suppressed: false });
  // born in March: 12 adults, not 15
  assert.deepEqual(byId.get(ID(0x72)), { id: ID(0x72), state: 'ok', customers: 12, share: 0.226, suppressed: false });
  assert.deepEqual(byId.get(ID(0x75)), { id: ID(0x75), state: 'ok', customers: 10, share: 0.189, suppressed: false });
  // the segment that cites the tag of the month of birth: the same 12
  assert.equal(byId.get(ID(0x76)).customers, 12);
  // the margin needs stats:read, a product that is gone makes the segment stale
  assert.deepEqual(byId.get(ID(0x73)), { id: ID(0x73), state: 'unavailable', customers: null, share: null, suppressed: false });
  assert.deepEqual(byId.get(ID(0x74)), { id: ID(0x74), state: 'stale', customers: null, share: null, suppressed: false });
  // with the margin the segment is counted
  const margin = await trends('segments', body, token(TR.group, { margin: true }));
  assert.equal(margin.result.items.find((item: { id: string }) => item.id === ID(0x73)).state, 'ok');
  // without contact data: the month of birth and the tag that cites it are not available; the rest is counted
  const bare = await trends('segments', body, token(TR.group, { contactData: false }));
  assert.deepEqual(bare.result.items.map((item: { id: string; state: string }) => [item.id, item.state]), [[ID(0x71), 'ok'], [ID(0x72), 'unavailable'], [ID(0x73), 'unavailable'], [ID(0x74), 'stale'], [ID(0x75), 'ok'], [ID(0x76), 'unavailable']]);
  // no tag is sent: a segment that cites none needs none
  const plain = await trends('segments', { segments: [segments.returning] });
  assert.deepEqual(plain.result.items, [{ id: ID(0x71), state: 'ok', customers: 25, share: 0.472, suppressed: false }]);
  // a small perimeter
  const few = await trends('segments', { ...body, placeId: TR.p2 });
  assert.equal(few.result.status, 'insufficient');
  assert.equal(few.result.population, null);
  assert.deepEqual(few.result.items.map((item: { state: string; suppressed: boolean }) => [item.state, item.suppressed]), [['ok', true], ['ok', true], ['unavailable', false], ['stale', false], ['ok', true], ['ok', true]]);
});

test('the minors are in no tag and no segment, saved ones included (manual and earned), with or without contact data', async () => {
  const earned = tag(TR.tagEarned, rule({ measure: 'visits', operator: 'gte', value: 1000, window: 'window' }), { mode: 'earned' });
  const tagging = { tags: [tags.ten, earned] };
  const body = { tagging };
  const sets = { tagging, segments: [segment(ID(0x77), rule({ measure: 'tag', operator: 'has', param: TR.tagEarned })), segment(ID(0x78), rule({ measure: 'tag', operator: 'has', param: TR.tagTen }))] };
  // 10 regulars hold each tag; 3 minors hold the manual one and 2 the earned one: they are not counted
  for (const parts of [token(), token(TR.group, { contactData: false })]) {
    const answer = await trends('tags', body, parts);
    assert.deepEqual(answer.result.items.map((item: { customers: number }) => item.customers), [10, 10]);
    assert.equal(answer.result.population, 53);
    const segments = await trends('segments', sets, parts);
    assert.deepEqual(segments.result.items.map((item: { customers: number }) => item.customers), [10, 10]);
    assert.equal(segments.result.population, 53);
  }
});

test('segments and tags are refused without an id, without a definition or with too many', async () => {
  const body = { section: 'segments', to: '2026-11', months: 3 };
  const noId = await post(T, { ...body, segments: [{ filter: rule({ measure: 'visits', operator: 'gte', value: 1, window: 'window' }), usesContactData: false, usesMargin: false }] });
  assert.deepEqual([noId.status, noId.json.error.details], [422, [{ field: 'segments.0.id', issue: 'required' }]]);
  assert.equal((await post(T, { ...body })).status, 422);
  assert.equal((await post(T, { section: 'tags', to: '2026-11', months: 3, tagging: { tags: Array.from({ length: 21 }, (_, at) => tag(ID(at + 1), null)) } })).status, 422);
});

test('the tokens: only an aggregate one reads the trends, and with it no other route of the CRM', async () => {
  const body = { section: 'overview', to: '2026-11', months: 3 };
  // the token of the backoffice (a session) is refused
  assert.equal((await post(T, body, full())).status, 401);
  assert.equal((await post(`${T}/stream`, body, full())).status, 401);
  // every other path of the CRM refuses the aggregate token, before it reads anything
  for (const path of Object.values(CRM_PATHS).filter((one) => !one.includes('/trends'))) {
    const answer = await post(path, {});
    assert.equal(answer.status, 401, path);
    assert.equal(answer.json.error.code, 'UNAUTHORIZED');
  }
  // the family of the statistics, the modality UM, the platform roles, no token: nothing
  assert.equal((await post(T, body, token(TR.group, {}, { family: 'stats', crm: undefined }))).status, 401);
  assert.equal((await post(T, body, token(TR.group, {}, { um: true }))).status, 401);
  assert.equal((await post(T, body, token(TR.group, {}, { actor: { kind: 'user', id: 'b'.repeat(24), role: 'PSA' } }))).status, 401);
  assert.equal((await call({ base, clock }, T, { body: JSON.stringify(body), token: false })).status, 401);
  // a token of an aggregate kind with the names of the users in full is not a token at all
  assert.equal((await post(T, body, token(TR.group, {}, { userLabels: 'full' }))).status, 401);
});

test('the stream: progress, then the same answer as the plain route; refusals come before the stream as plain answers', async () => {
  const body = JSON.stringify({ section: 'overview', to: '2026-11', months: 3 });
  const lines = await allLines(await postStream({ base, clock }, `${T}/stream`, body, token()));
  answers.push({ status: 200, json: lines });
  assert.ok(lines.length > 1);
  assert.ok(lines.slice(0, -1).every((line) => line['type'] === 'progress'));
  assert.deepEqual(lines.at(-1), { type: 'result', data: await trends('overview') });
  assert.ok(lines.some((line) => line['phase'] === 'customers'));
  const bad = await postStream({ base, clock }, `${T}/stream`, JSON.stringify({ section: 'overview', to: '2026-10', months: 3 }), token());
  assert.equal(bad.status, 422);
  const missing = await postStream({ base, clock }, `${T}/stream`, JSON.stringify({ section: 'overview', to: '2026-11', months: 3, placeId: 'cd'.repeat(12) }), token());
  assert.equal(missing.status, 404);
});

test('the read is limited like every other read of the CRM: too many customers is a 503 with nothing in it', async () => {
  tuning.maxCustomers = 10;
  try {
    const answer = await post(T, { section: 'overview', to: '2026-11', months: 3 }, token(), tunedBase);
    assert.equal(answer.status, 503);
    assert.equal(answer.json.error.code, 'STATS_TOO_HEAVY');
    // the same for the tags, whose run is released with its memory budget
    const heavy = await post(T, { section: 'tags', to: '2026-11', months: 3, tagging: { tags: [tags.ten] } }, token(), tunedBase);
    assert.equal(heavy.status, 503);
  } finally {
    delete tuning.maxCustomers;
  }
});

/** Every key and every text of every answer of this suite, and the text of the log, checked once everything has run. */
function deepScan(): void {
  const customerIds = [...trendsContacts().map((contact) => (contact['_id'] as { toHexString(): string }).toHexString()), ...trendsSales().flatMap((one) => ((one['customer'] as { _id?: { toHexString(): string } } | null)?._id === undefined ? [] : [(one['customer'] as { _id: { toHexString(): string } })._id.toHexString()]))];
  assert.ok(customerIds.length > 100);
  const allowedKeys = new Set([
    'section', 'meta', 'result', 'period', 'from', 'to', 'window', 'months', 'horizon', 'historyFrom', 'dataSince', 'places', 'minCustomers', 'amountsRoundedTo',
    'status', 'activeCustomers', 'new', 'returning', 'dormant', 'customers', 'customerShare', 'revenue', 'revenueShare', 'suppressed', 'asOf', 'frequency', 'bucket', 'concentration', 'top10Share', 'top10PercentShare',
    'cohorts', 'month', 'returns', 'rate', 'complete', 'method', 'discriminating', 'recency', 'monetary', 'segments', 'segment', 'withBirthDate', 'items', 'id', 'state', 'share', 'population',
    // the envelope of a plain answer and the lines of a stream
    'data', 'type', 'phase', 'done', 'total',
  ]);
  const words = new Set(['ok', 'insufficient', 'unavailable', 'stale', 'history', 'window', 'result', 'progress', 'customers', 'overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments', '1', '2-3', '4-9', '10+', 'quintiles', 'terciles']);
  const sent = new Set<string>([TR.p1, TR.p2, TR.p4, TR.tagTen, TR.tagOne, TR.tagEarned, ...Object.values(tags).map((one) => one['id'] as string), ...[0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78].map(ID)]);
  const rfm = ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost'];
  let figures = 0;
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
      figures += 1;
      if (key === 'customers' || key === 'activeCustomers' || key === 'withBirthDate' || key === 'population') {
        assert.ok(value === 0 || value >= 10, `${key} ${String(value)} stands for fewer than 10 customers`);
      }
      if (key === 'revenue') {
        assert.equal(value % 10, 0);
      }
    }
  };
  for (const answer of answers.filter((one) => one.status === 200)) {
    walk(answer.json, 'root');
  }
  assert.ok(figures > 300);
  // nothing personal anywhere: not in an answer, not in an error, not in the log
  const text = [...answers.map((one) => JSON.stringify(one.json)), ...logged].join('\n');
  assert.ok(text.length > 1000);
  for (const marker of [...PERSONAL, ...customerIds, ...customerIds.map((id) => id.toUpperCase()), '1990-03', '2008-11-30', '2008-12-01', '1985-07', '2010-03', '1980-06']) {
    assert.ok(!text.includes(marker), `a personal value is in an answer or in the log: ${marker}`);
  }
}
