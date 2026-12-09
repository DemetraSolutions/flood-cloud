import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../../src/auth/internal-token.ts';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { readBirthdays } from '../../src/crm/birthdays.ts';
import { readCard } from '../../src/crm/card.ts';
import { readIdentification } from '../../src/crm/identification.ts';
import { CRM_PATHS, crmContext, createCrmRoutes } from '../../src/crm/route.ts';
import { scanFacts } from '../../src/crm/rule-facts.ts';
import { scanCustomers } from '../../src/crm/scan.ts';
import { readCustomers, readOverview } from '../../src/crm/service.ts';
import type { CrmEnvironment } from '../../src/crm/service.ts';
import { parseCustomers } from '../../src/crm/schema.ts';
import type { StatsDatabases } from '../../src/db/clusters.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { renderInWorker } from '../../src/export/render-in-worker.ts';
import { ExportSlots } from '../../src/export/slots.ts';
import { HttpError } from '../../src/http/errors.ts';
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createBudget, ProcessBudget, chargeKey } from '../../src/semantic/merge.ts';
import { NO_LINE_REFERENCE } from '../../src/semantic/normalize.ts';
import { scanPipeline } from '../../src/crm/scan.ts';
import { ObjectId } from 'mongodb';
const ObjectIdOf = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, callBytes, postStream } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { CR, CRM_NOW, ED, EMPTY_GROUP, seedBigGroup, seedCrmFixture, seedEdgeGroups } from '../helpers/crm-fixture.ts';
import type { TokenParts } from '../helpers/keys.ts';

const BIG = '7a'.repeat(12);
const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
const clock = { now: Date.parse(CRM_NOW) };
const serverPool = new ProcessBudget();
const failing = { refuse: false, refused: false, other: false };

before(async () => {
  fixture = await openFixtureClient();
  await seedCrmFixture(fixture, prefix);
  await seedEdgeGroups(fixture, prefix);
  await seedBigGroup(fixture, prefix, BIG);
  stats = await openStats(prefix);
  const routes = createCrmRoutes(stats.databases, {
    config: { queryMaxTimeMs: 60_000 },
    now: () => clock.now,
    pool: serverPool,
    slots: new ExportSlots(),
    render: (format, doc, signal) => {
      if (failing.other) {
        return Promise.reject(new Error('the writer failed'));
      }
      if (failing.refuse) {
        failing.refused = true;
        return Promise.reject(new ExportTooLargeError());
      }
      return renderInWorker(format, doc, clock.now, signal);
    },
  });
  server = createStatsServer({
    router: createRouter(routes as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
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

const days = { from: '2026-11-01', to: '2026-11-30' };
const C = '/internal/v1/crm';
const crm: CrmContext = { contactData: true, margin: true, profilingMonths: 12 };

function context(group: string, overrides: Partial<Omit<StatsRequestContext, 'crm'>> = {}, inclusions: Partial<CrmContext> = {}): StatsRequestContext & { crm: CrmContext } {
  return { family: 'crm', crm: { ...crm, ...inclusions }, groupId: group, cluster: null, actor: { kind: 'user', id: 'b'.repeat(24), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', ...overrides };
}
/** What a read of the sales takes: the databases, the context and the limits. */
const reading = (group: string, inclusions: Partial<CrmContext> = {}): { databases: StatsDatabases; context: StatsRequestContext & { crm: CrmContext }; maxTimeMs: number; signal: AbortSignal; now: () => number; requestId: string } => ({ databases: stats.databases, context: context(group, {}, inclusions), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now, requestId: 'test-request' });
const env = (group: string, overrides: Partial<CrmEnvironment> = {}, inclusions: Partial<CrmContext> = {}): CrmEnvironment => ({ databases: stats.databases, context: context(group, {}, inclusions), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now, requestId: 'test-request', ...overrides });
const token = (group: string, inclusions: Partial<CrmContext> = {}): TokenParts => ({ ctx: { groupId: group, family: 'crm', crm: { ...crm, ...inclusions }, places: 'all', um: false, lang: 'it' } });
const data = async (path: string, body: Record<string, unknown>, group: string, inclusions: Partial<CrmContext> = {}): Promise<any> => {
  const answer = await call({ base, clock }, `${C}/${path}`, { body: JSON.stringify(body), token: token(group, inclusions) });
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return (answer.json as { data: unknown }).data;
};

test('edge group: a customer with no name, ties, a sale worth nothing, a place with no name', async () => {
  const answer = await data('customers', days, ED.group);
  assert.deepEqual(answer.items.map((item: { name: string | null }) => item.name), [null, 'Anna Zeta', 'Anna Zeta', 'Berta Blu', 'Pari Merito', 'Zero Pay']);
  assert.deepEqual(answer.items.map((item: { id: string }) => item.id).slice(1, 3), [ED.annaA, ED.annaB]);
  const zero = answer.items.at(-1);
  // nothing sold, a cost of 3 for the unit that left
  assert.deepEqual([zero.revenue, zero.sales, zero.averageTicket, zero.margin], [0, 1, 0, { amount: -3, coverage: null }]);
  assert.deepEqual(answer.meta.places.map((entry: { name: string | null }) => entry.name), ['Edge', null]);
  // two customers worth the same: the order of the concentration is by id
  const overview = await data('overview', days, ED.group);
  assert.deepEqual(overview.concentration.top10Percent, { customers: 1, revenue: 20, share: 0.2247 });
  assert.equal(overview.loyalty.prepaidInCirculation, 0);
  assert.deepEqual([overview.loyalty.pointsHeld, overview.loyalty.cardHolders, overview.loyalty.activeCards, overview.loyalty.months], [0, 0, 0, []]);
  // the export names the customer with no name and the place with no name by its id
  const file = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token(ED.group) });
  const text = file.body.toString('utf8');
  assert.ok(text.includes('"(senza nome)"') && text.includes(ED.e2));
  assert.ok(text.includes('"Margine"'));
  // and in English
  const english = await callBytes({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: { ctx: { ...(token(ED.group).ctx as object), lang: 'en' } } });
  assert.ok(english.body.toString('utf8').includes('"(no name)"') && english.body.toString('utf8').includes('Profiling window') && english.body.toString('utf8').includes('months)'));
});

test('edge group: habits when the slot, the payment or the cost is missing, and the order of the products', async () => {
  const card = async (customerId: string): Promise<any> => (await data('customer', { ...days, customerId }, ED.group)).customer;
  const nameless = await card(ED.nameless);
  assert.equal(nameless.name, null);
  assert.equal(nameless.habits.timeSlot, null);
  assert.equal(nameless.habits.paymentChannel.value, 'cash');
  const zero = await card(ED.zero);
  assert.equal(zero.habits.paymentChannel, null);
  assert.deepEqual(zero.margin, { amount: -3, coverage: null });
  // the money is split 9 cash and 10 electronic: the larger one; 5 and 5: the first of the order
  assert.equal((await card(ED.berta)).habits.paymentChannel.value, 'electronic');
  assert.equal((await card(ED.pari)).habits.paymentChannel.value, 'cash');
  // the two products of quantity 2 by id, then the line that has no code, no name and no product: the text of the quantity of the free line is 1
  assert.deepEqual((await card(ED.berta)).favoriteProducts, [
    { id: 'e1'.repeat(12), code: 'PIZ', name: 'Pizza', quantity: 2 },
    { id: 'e2'.repeat(12), code: 'BIR', name: 'Birra', quantity: 2 },
    { id: null, code: null, name: null, quantity: 1 },
  ]);
  assert.equal((await card(ED.annaA)).habits.timeSlot.value, '09:00-13:00');
});

test('edge group: the birthdays are sorted by day, name (a customer with no name last) and id', async () => {
  const list = await data('birthdays', { days: 2 }, ED.group);
  assert.deepEqual(list.items.map((item: { id: string; name: string | null; inDays: number }) => [item.id, item.name, item.inDays]), [[ED.annaA, 'Anna Zeta', 1], [ED.annaB, 'Anna Zeta', 1], [ED.nameless, null, 1]]);
  assert.equal((await data('birthdays', { days: 3 }, ED.group)).items.length, 4);
  const text = (await callBytes({ base, clock }, `${C}/birthdays/export`, { body: JSON.stringify({ format: 'csv', days: 4 }), token: token(ED.group) })).body.toString('utf8');
  assert.ok(text.includes('"(senza nome)";"03/12";1') && text.includes('"Anna Zeta";"03/12";1') && text.includes('"Berta Blu";"04/12";2'));
  // a list that is too long and a month with too many contacts are refused, never cut
  const limited = (limits: { candidates?: number; items?: number }, capped = true): Promise<unknown> => readBirthdays({ ...reading(ED.group), days: 7, capped, limits });
  await assert.rejects(limited({ items: 2 }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY');
  await assert.rejects(limited({ candidates: 2 }), (error: unknown) => error instanceof HttpError && error.status === 503);
  assert.equal(((await limited({ items: 2 }, false)) as { items: unknown[] }).items.length, 4);
  // the caller must have contact data
  await assert.rejects(readBirthdays({ ...reading(ED.group, { contactData: false }), days: 7, capped: true }), (error: unknown) => error instanceof HttpError && error.status === 403);
});

test('a group with no place: the streams say nothing was read', async () => {
  for (const path of ['customers', 'overview']) {
    const lines = await allLines(await postStream({ base, clock }, `${C}/${path}/stream`, JSON.stringify(days), token(EMPTY_GROUP)));
    assert.deepEqual(lines[0], { type: 'progress', phase: 'customers', done: 0, total: 0 });
    assert.equal(lines.at(-1)?.['type'], 'result');
    if (path === 'overview') {
      assert.deepEqual(lines[1], { type: 'progress', phase: 'sales', done: 0, total: 0 });
    }
  }
});

test('a group with no place: empty lists, zero counts, an empty file', async () => {
  assert.deepEqual((await data('customers', days, EMPTY_GROUP)).items, []);
  const overview = await data('overview', days, EMPTY_GROUP);
  assert.deepEqual(overview.customers, { active: 0, new: { customers: 0, revenue: 0 }, returning: { customers: 0, revenue: 0 }, dormant: { customers: 0, asOf: '2026-11-30' } });
  assert.deepEqual([overview.loyalty, overview.birthdays, overview.cohorts, overview.identification.months, overview.concentration.customers], [null, null, [], [], 0]);
  assert.deepEqual(overview.identification.totals, { sales: 0, revenue: 0, identifiedSales: 0, identifiedRevenue: 0, copiesWithoutId: 0, salesShare: null, revenueShare: null });
  assert.deepEqual((await data('birthdays', {}, EMPTY_GROUP)).items, []);
  const file = await callBytes({ base, clock }, `${C}/birthdays/export`, { body: JSON.stringify({ format: 'csv' }), token: token(EMPTY_GROUP) });
  assert.equal(file.status, 200, file.body.toString());
  assert.equal(file.headers.get('x-export-rows'), '0');
  const missing = await call({ base, clock }, `${C}/customer`, { body: JSON.stringify({ ...days, customerId: CR.alice }), token: token(EMPTY_GROUP) });
  assert.equal(missing.status, 404);
});

test('the window: a period longer than the window counts only the window; a period that ends in the middle of a month leaves its months open', async () => {
  const short = await data('customers', { from: '2026-09-01', to: '2026-11-30', sort: 'visits', direction: 'desc' }, CR.group, { profilingMonths: 1 });
  // a window of one month: November only; nobody has a visit before the period inside it
  assert.deepEqual(short.meta.window, { from: '2026-10-31', to: '2026-11-30', months: 1 });
  assert.deepEqual(short.items.map((item: { name: string; visits: number; status: string }) => [item.name, item.visits, item.status]), [['Alice Rossi', 2, 'new'], ['Bruno Bianchi', 2, 'new'], ['Gina Neri', 2, 'new'], ['Ivo Gialli', 1, 'new']]);
  const open = await data('overview', { from: '2026-11-01', to: '2026-11-29' }, CR.group);
  // 29 November does not close the month: even a cohort of February is not complete at 12 months, and one of October would not be complete at one
  assert.ok(open.cohorts.every((cohort: { returns: Array<{ complete: boolean }> }) => cohort.returns.length === 4));
  assert.equal(open.cohorts.find((cohort: { month: string }) => cohort.month === '2026-11').returns[0].complete, false);
  // months of the period: identification by month over eleven months
  const long = await data('overview', { from: '2026-01-01', to: '2026-11-30' }, CR.group);
  assert.deepEqual(long.identification.months.map((row: { month: string }) => row.month), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-11']);
});

test('a big group: states of 5100 customers, a cohort with percentages, quintiles, pages that follow each other, the contacts read in chunks', async () => {
  const overview = await readOverview(env(BIG), days, 7, true);
  assert.deepEqual([overview.customers.active, overview.customers.new.customers, overview.customers.dormant.customers], [5100, 5100, 0]);
  assert.deepEqual(overview.cohorts.map((cohort) => [cohort.month, cohort.customers, cohort.returns.map((entry) => entry.rate)]), [['2026-11', 5100, [0, 0, 0, 0]]]);
  assert.equal(overview.rfm.method, 'quintiles');
  // every customer visited once, on one of 20 days, and spent 10: frequency and money are the same for all (they do not tell customers apart), recency is not
  assert.deepEqual([overview.rfm.discriminating.recency, overview.rfm.discriminating.frequency, overview.rfm.discriminating.monetary], [true, false, false]);
  assert.deepEqual(overview.concentration.top10, { customers: 10, revenue: 100, share: 0.002 });
  const request = parseCustomers({ ...days, sort: 'revenue', direction: 'desc', limit: 200 }, true, true);
  const first = await readCustomers(env(BIG), days, request.query);
  assert.equal(first.answer.items.length, 200);
  assert.equal(first.answer.totals.customers, 5100);
  const second = await readCustomers(env(BIG), days, { ...request.query, cursor: first.answer.page.nextCursor as string });
  assert.equal(second.answer.items[0]?.id, first.kept[200]?.row.id);
  // the progress: a first line before any slice and one after each
  const progress: Array<[string, number, number]> = [];
  await readCustomers(env(BIG, { onProgress: (phase, line) => progress.push([phase, line.done, line.total]) }), days, request.query);
  assert.ok(progress.length >= 2 && progress[0]?.[1] === 0 && progress.every(([phase]) => phase === 'customers'));
  assert.equal(progress.at(-1)?.[1], progress.at(-1)?.[2]);
});

test('the read stops when the client leaves, fails when the database fails, waits for the memory of the process and is refused when the process is full', async () => {
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(scanCustomers({ ...reading(CR.group), request: days, mode: 'window', margin: false, collectRows: false, signal: aborted.signal }), (error: unknown) => (error as Error).name === 'AbortError');
  // a failure that is not "too heavy" goes up as it is, even in the middle of the slices
  const broken: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return { collection: (name) => (name === 'sales' ? { ...db.collection(name), aggregate: () => { throw new Error('the database failed'); } } : db.collection(name)) };
    },
  };
  await assert.rejects(readCustomers({ ...env(CR.group), databases: broken }, days, parseCustomers(days, true, true).query), /the database failed/);
  // a request that is not the oldest waits for the memory of the process, and goes on when the older one gives it back
  const pool = new ProcessBudget(500);
  const older = createBudget(10, pool);
  void chargeKey(older, 474);
  const waiting = readCustomers({ ...env(CR.group), pool }, days, parseCustomers(days, true, true).query);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(pool.used > 0);
  pool.release(older, 480);
  assert.equal((await waiting).answer.items.length, 7);
  // a process whose memory is all taken by an older request refuses a new one
  const full = new ProcessBudget(10);
  const holder = createBudget(10, full);
  void chargeKey(holder, 4);
  await assert.rejects(readCustomers({ ...env(CR.group), pool: full }, days, parseCustomers(days, true, true).query), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'BUSY');
});

test('the card and the identification read what they are given and refuse what is not in scope', async () => {
  await assert.rejects(readCard({ ...reading(CR.group), request: { ...days, places: ['cd'.repeat(12)] }, customerId: CR.alice }), (error: unknown) => error instanceof HttpError && error.code === 'PLACE_NOT_FOUND');
  const identification = await readIdentification({ ...reading(CR.group), request: days });
  assert.equal(identification.totals.sales, 17);
  const scan = await scanCustomers({ ...reading(CR.group), request: days, mode: 'history', margin: false, collectRows: false });
  assert.equal(scan.meta.dataSince, '2024-05-05');
  assert.equal(scan.states.get(CR.alice)?.beforeWindow, true);
});

test('the handler refuses a context that is not a CRM one, even if the server did not', () => {
  const stat = { ...context(CR.group), family: 'stats' as const, crm: null };
  assert.throws(() => crmContext(stat, CRM_PATHS.overview), (error: unknown) => error instanceof HttpError && error.status === 401);
  assert.throws(() => crmContext({ ...context(CR.group), um: true }, CRM_PATHS.overview), (error: unknown) => error instanceof HttpError && error.status === 401);
  assert.throws(() => crmContext({ ...context(CR.group), crm: null } as never, CRM_PATHS.overview), (error: unknown) => error instanceof HttpError && error.status === 401);
  assert.equal(crmContext(context(CR.group), CRM_PATHS.overview).crm.profilingMonths, 12);
});

test('a file that the writer says is too large is the same refusal as a statistics file', async () => {
  failing.refuse = true;
  try {
    const refused = await call({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token(CR.group) });
    assert.deepEqual([refused.status, (refused.json as { error: { code: string } }).error.code], [503, 'STATS_TOO_HEAVY']);
    assert.ok(failing.refused);
  } finally {
    failing.refuse = false;
  }
  // any other failure of the writer is an internal error, never its message
  failing.other = true;
  try {
    const broken = await call({ base, clock }, `${C}/overview/export`, { body: JSON.stringify({ ...days, format: 'xlsx' }), token: token(CR.group) });
    assert.deepEqual([broken.status, JSON.stringify(broken.json).includes('the writer failed')], [500, false]);
  } finally {
    failing.other = false;
  }
});

/** Every `IXSCAN` of an explain, wherever it is. */
function indexScans(plan: unknown, found: Array<{ indexName: string; isPartial: boolean }> = []): Array<{ indexName: string; isPartial: boolean }> {
  if (Array.isArray(plan)) {
    plan.forEach((entry) => indexScans(entry, found));
  } else if (typeof plan === 'object' && plan !== null) {
    const node = plan as Record<string, unknown>;
    if (node['stage'] === 'IXSCAN') {
      found.push({ indexName: node['indexName'] as string, isPartial: node['isPartial'] as boolean });
    }
    Object.entries(node).filter(([key]) => key !== 'rejectedPlans').forEach(([, value]) => indexScans(value, found));
  }
  return found;
}

test('the read of the sales of customers uses the partial index of the customers, with no hint (explain)', async () => {
  const db = fixture.db(`${prefix}explain`);
  const place = new ObjectId();
  // 6000 sales in 250 days, one in 40 with a customer
  await db.collection('sales').insertMany(Array.from({ length: 6000 }, (_, index) => ({ placeId: place, date: new Date(Date.UTC(2026, 0, 1) + index * 3_600_000), customer: index % 40 === 0 ? { _id: new ObjectId() } : null, sType: false, fiscalState: '', receiptType: 'receipt', products: [] })));
  await db.collection('sales').createIndex({ placeId: 1, date: 1 });
  await db.collection('sales').createIndex({ 'customer._id': 1, date: 1 }, { partialFilterExpression: { 'customer._id': { $exists: true } } });
  const calendar = { id: place.toHexString(), name: 'x', companyId: null, timezone: 'Europe/Rome', dayStart: '00:00', dayStartMinutes: 0, dayStartSource: 'default' as const, days: { from: '2026-01-01', to: '2026-09-01' }, interval: { start: new Date('2025-12-31T23:00:00Z'), end: new Date('2026-09-01T23:00:00Z') }, paymentTypes: [] };
  const pipeline = scanPipeline([calendar], { margin: false, habits: false, reference: NO_LINE_REFERENCE, context: { lang: 'it', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } } });
  // the constant predicate of the partial index is in the first match, then the type of the id
  const text = JSON.stringify(pipeline[0]);
  assert.ok(text.includes('{"customer._id":{"$exists":true}}') && text.includes('{"customer._id":{"$type":["objectId","string"]}}'));
  const explain = await db.collection('sales').aggregate(pipeline).explain('queryPlanner');
  // both reads of the pipeline (the sales and, after `$unionWith`, the parts of the split bills) win with the partial index (the index of the places is only among the rejected plans)
  const scans = indexScans(explain);
  assert.ok(scans.length >= 1 && scans.every((scan) => scan.indexName === 'customer._id_1_date_1' && scan.isPartial), JSON.stringify(scans));
});

test('the memory of a read goes back when the answer or the file is built, whatever happens', async () => {
  assert.equal(serverPool.used, 0);
  for (const [path, body] of [['customers', days], ['overview', days], ['customer', { ...days, customerId: CR.alice }], ['customers/export', { ...days, format: 'csv' }], ['overview/export', { ...days, format: 'csv' }]] as const) {
    await call({ base, clock }, `${C}/${path}`, { body: JSON.stringify(body), token: token(CR.group) }).catch(() => undefined);
    assert.equal(serverPool.used, 0, path);
  }
  // an unknown customer, a failing writer and a refused file give it back as well
  await call({ base, clock }, `${C}/customer`, { body: JSON.stringify({ ...days, customerId: CR.dora }), token: token(CR.group) });
  assert.equal(serverPool.used, 0);
  failing.refuse = true;
  try {
    await call({ base, clock }, `${C}/customers/export`, { body: JSON.stringify({ ...days, format: 'csv' }), token: token(CR.group) });
  } finally {
    failing.refuse = false;
  }
  assert.equal(serverPool.used, 0);
  // the places of a request that is too big for the memory of the process: nothing stays taken
  const small = new ProcessBudget(30);
  await assert.rejects(readCustomers({ ...env(CR.group), pool: small }, days, parseCustomers(days, true, true).query), (error: unknown) => error instanceof HttpError && error.status === 503);
  assert.equal(small.used, 0);
  // the contacts failing after the scan: the memory goes back too
  const broken: StatsDatabases = { ...stats.databases, group: (groupId, cluster) => { const db = stats.databases.group(groupId, cluster); return { collection: (name) => (name === 'contacts' ? { ...db.collection(name), aggregate: () => { throw new Error('contacts failed'); } } : db.collection(name)) }; } };
  const held = new ProcessBudget();
  await assert.rejects(readCustomers({ ...env(CR.group), databases: broken, pool: held }, days, parseCustomers(days, true, true).query), /contacts failed/);
  assert.equal(held.used, 0);
  // and a failure while the page is made
  const query = { ...parseCustomers(days, true, true).query, get sort(): never { throw new Error('arrange failed'); } };
  await assert.rejects(readCustomers({ ...env(CR.group), pool: held }, days, query as never), /arrange failed/);
  assert.equal(held.used, 0);
});

test('the places in the trash are never read, not even for an explicit list; a requested one is a 404', async () => {
  const pa = (places: string[]): TokenParts => ({ ctx: { groupId: CR.group, family: 'crm', crm, places, um: false, lang: 'it', actor: { kind: 'user', id: 'b'.repeat(24), role: 'CA' } } });
  const both = await data('customers', days, CR.group).then(() => call({ base, clock }, `${C}/customers`, { body: JSON.stringify(days), token: pa([CR.p1, CR.p2, CR.p3]) }));
  const answer = (both.json as { data: { items: Array<{ id: string; revenue: number; visits: number }>; meta: { places: Array<{ id: string }> } } }).data;
  // the 500 of Alice in the trashed place is not in her numbers, and the place is not in the perimeter
  assert.deepEqual(answer.meta.places.map((entry) => entry.id), [CR.p1, CR.p2]);
  assert.deepEqual([answer.items[0]?.revenue, answer.items[0]?.visits], [105, 4]);
  const only = await call({ base, clock }, `${C}/customers`, { body: JSON.stringify(days), token: pa([CR.p3]) });
  assert.deepEqual((only.json as { data: { items: unknown[] } }).data.items, []);
  assert.equal((await call({ base, clock }, `${C}/customers`, { body: JSON.stringify({ ...days, places: [CR.p3] }), token: pa([CR.p1, CR.p3]) })).status, 404);
});

test('the copied name is cut in the pipeline, the products beyond the held ones are summed, and unknown keys are cut in a 422', async () => {
  const group = '7b'.repeat(12);
  const db = fixture.db(`${prefix}development_${group}`);
  await fixture.db(`${prefix}development_common`).collection('groups').insertOne({ _id: ObjectIdOf(group), name: 'LONG' });
  await db.collection('places').insertOne({ _id: ObjectIdOf(CR.p1), name: 'Uno', timezone: 'Europe/Rome', trash: false });
  const id = ObjectIdOf('aa'.repeat(12));
  await db.collection('contacts').insertOne({ _id: id, trash: false, birthDate: new Date('1990-12-03T00:00:00Z') });
  const line = (code: string, qt: number): Record<string, unknown> => ({ freeProduct: false, _id: ObjectIdOf(code.repeat(12)), code, name: { it: code }, type: 'product', qt, price: { price: 1, taxed: 1, discount: 0, tax: 0 } });
  await db.collection('sales').insertOne({ _id: new ObjectId(), placeId: ObjectIdOf(CR.p1), date: new Date('2026-11-05T12:00:00Z'), receiptType: 'receipt', sType: false, fiscalState: '', products: [line('e1', 3), line('e2', 2), line('e3', 1)], refund: [], finalTotalCheckout: 6, finalTotalTaxable: 6, finalTotalTax: 0, cashAmount: 6, electronicAmount: 0, chequeAmount: 0, ticketsAmount: 0, paymentDiscountAmount: 0, unpaid: 0, customer: { _id: id, name: 'N'.repeat(5000), surname: 'S'.repeat(5000) } });
  const list = await data('customers', days, group);
  assert.equal(list.items[0].name, 'N'.repeat(80));
  const birthday = await data('birthdays', { days: 7 }, group);
  assert.equal(birthday.items[0].name, 'N'.repeat(80));
  const card = (await data('customer', { ...days, customerId: id.toHexString() }, group)).customer;
  assert.deepEqual([card.favoriteProducts.length, card.otherProductsQuantity], [3, 0]);
  const held = await readCard({ ...reading(group), request: days, customerId: id.toHexString(), maxProducts: 1 });
  assert.equal(held.customer.favoriteProducts.length, 1);
  assert.equal((held.customer.favoriteProducts[0]?.quantity ?? 0) + held.customer.otherProductsQuantity, 6);
  assert.ok(held.customer.otherProductsQuantity > 0);
  const refused = await call({ base, clock }, `${C}/customers`, { body: JSON.stringify({ ...days, ['k'.repeat(500)]: 1, filters: { ['f'.repeat(500)]: 1 } }), token: token(CR.group) });
  assert.deepEqual((refused.json as { error: { details: Array<{ field: string }> } }).error.details.map((entry) => entry.field.length), [64, 'filters.'.length + 64]);
});

test('the facts of a rule are read in slices that are halved and refused when one day is still too heavy', async () => {
  const input = { ...reading(CR.group), request: { period: 'today' as const }, customers: [CR.alice, CR.bruno], windows: ['30d' as const], products: [] };
  const whole = await scanFacts(input);
  assert.ok(whole.customers.size > 0);
  assert.deepEqual([...(await scanFacts({ ...input, sliceDays: 5, maxSliceRows: 3 })).customers.keys()].sort(), [...whole.customers.keys()].sort());
  await assert.rejects(scanFacts({ ...input, maxSliceRows: 0, sliceDays: 1 }), (error: unknown) => error instanceof HttpError && error.code === 'STATS_TOO_HEAVY');
});

test('a preview sample orders customers with the same name by id', async () => {
  const tag = { kind: 'automatic', mode: 'dynamic', placeIds: [], usesContactData: false, filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 1, window: 'window' }] }] } };
  const answer = await data('tags/preview', { tag }, ED.group);
  const named = answer.sample.filter((entry: { name: string | null }) => entry.name === 'Anna Zeta').map((entry: { id: string }) => entry.id);
  assert.deepEqual(named, [ED.annaA, ED.annaB]);
});
