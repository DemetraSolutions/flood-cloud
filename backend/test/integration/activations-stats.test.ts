import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { startBackoffice } from '../helpers/backoffice.ts';
import type { Backoffice } from '../helpers/backoffice.ts';
import { fixtureId, legacyGroup } from '../helpers/legacy-fixtures.ts';
import { insertCopies } from '../helpers/mirror.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { actors } from '../helpers/users.ts';
import { monthOf, periodOf } from '../../src/modules/activations/activations.period.ts';
import { minimalCompany, toNewDocument } from '../../src/modules/dealers/dealer.mapper.ts';

let ctx: TestDatabases;
let office: Backoffice;
let as: ReturnType<typeof actors>;
const call = (...args: Parameters<typeof as.call>) => as.call(...args);
const common = () => ctx.databases.common();
const psa = () => office.cluster.psa;
const dealerA = () => office.cluster.dealerA;
const dealerB = () => office.cluster.dealerB;
const gid = (n: number) => fixtureId('group', n);
let seq = 5000;
const id = (kind: 'company' | 'place') => fixtureId(kind, seq++);
/** The 15th of the month `back` months before the clock, at noon UTC: always inside that month in Rome. */
const monthsAgo = (back: number): Date => {
  const now = new Date(office.clock.now());
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 15, 12));
};
const periodAgo = (back: number): string => periodOf(monthOf(monthsAgo(back)));
const nextPeriod = (period: string): string => {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return month === 12 ? `${String(year + 1)}-01` : `${String(year)}-${String(month + 1).padStart(2, '0')}`;
};

const company = (group: ObjectId, name: string, extra: Document = {}): Document => ({ _id: id('company'), groupId: group, name, trash: false, status: true, ...extra });
const place = (group: ObjectId, companyId: ObjectId | undefined, name: string, insertDate: Date | undefined, extra: Document = {}): Document => ({ _id: id('place'), groupId: group, companyId, name, plan: 'basic', trash: false, status: true, devices: [{ type: 'cash' }], insertDate, ...extra });

/** Dealer A: groups A1 and A2. Dealer B: B1 (StatManager on) and B2. One group with no dealer. A demo and a trashed group that never count. */
async function seed(): Promise<void> {
  const { groups } = office.cluster;
  for (const name of ['billingClosures', 'settings', 'dealers', 'companies', 'places']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('groups').deleteMany({ _id: { $in: [gid(101), gid(102), gid(103)] } });
  await common().collection('dealers').insertMany([toNewDocument(dealerA(), minimalCompany('Rivenditore Alfa'), 'manual', null, new Date()), toNewDocument(dealerB(), minimalCompany('Beta Distribuzione'), 'manual', null, new Date())]);
  const [a1, a2, b1, b2] = groups.map((group) => group.groupId) as [ObjectId, ObjectId, ObjectId, ObjectId];
  for (const [index, group] of groups.entries()) {
    await common().collection('groups').updateOne({ _id: group.groupId }, { $set: { status: true, trash: false, demo: false, 'settings.tobaccosGamesMonopoly': index === 2, 'settings.integrations.statmanager.status': index === 2 } });
  }
  await common().collection('groups').insertMany([legacyGroup(101, { name: 'Senza rivenditore', dealerId: null }), legacyGroup(102, { name: 'Demo', dealerId: dealerA(), demo: true }), legacyGroup(103, { name: 'Cestino', dealerId: dealerA(), trash: true })]);
  const cA1 = company(a1, 'Azienda A1', { fattura_elettronica: { hub: 'Aruba', username: 'secret-user' } });
  const cA2 = company(a2, 'Azienda A2');
  const cB1 = company(b1, 'Azienda B1');
  const cB2 = company(b2, 'Azienda B2', { status: false });
  const cNone = company(gid(101), 'Azienda Orfana');
  const cTrashed = company(a1, 'Azienda Cestino', { trash: true });
  const cDemo = company(gid(102), 'Azienda Demo');
  await insertCopies(ctx.databases, 'companies', [cA1, cA2, cB1, cB2, cNone, cTrashed, cDemo]);
  const c = (document: Document) => document['_id'] as ObjectId;
  await insertCopies(ctx.databases, 'places', [
    // 2000 + extra desk 500 + kiosk 1500 + aruba 0 + floodPay 1500 + api 500 = 6000.
    place(a1, c(cA1), 'P1', monthsAgo(0), { devices: [{ type: 'desk' }, { type: 'desk' }, { type: 'kiosk' }], integrations: { floodPay: { status: true, apiKey: 'must-not-leave' }, qodeup: { status: true } } }),
    place(a1, c(cA1), 'P2', monthsAgo(3), { plan: 'advanced' }),
    place(a2, c(cA2), 'P3', monthsAgo(30), { plan: 'professional', devices: [{ type: 'desk' }, { type: 5 }, null] }),
    place(b1, c(cB1), 'P4', monthsAgo(5), { plan: 'enterprice', devices: [{ type: 'desk' }, { type: 'handheld' }], tgm: { status: true }, expirationDate: new Date(2020, 0, 1) }),
    place(b2, c(cB2), 'P5', monthsAgo(5), { plan: undefined, devices: undefined }),
    place(gid(101), c(cNone), 'P6', undefined, { _id: ObjectId.createFromTime(Math.floor(monthsAgo(1).getTime() / 1000)), plan: '  ' }),
    place(a1, undefined, 'No company', monthsAgo(2)),
    place(a1, c(cTrashed), 'Trashed company', monthsAgo(2)),
    place(a1, c(cA1), 'Trashed place', monthsAgo(2), { trash: true }),
    place(gid(102), c(cDemo), 'In a demo group', monthsAgo(2)),
    place(gid(103), c(cA1), 'In a trashed group', monthsAgo(2)),
  ]);
}

before(async () => {
  ctx = await openTestDatabases();
  office = await startBackoffice(ctx);
  as = actors(office);
});
after(async () => {
  await office.close();
  await ctx.cleanup();
});
beforeEach(seed);

const stats = (actor: ObjectId, query = '') => call(actor, 'GET', `/activations/stats${query}`);

describe('GET /v1/activations/stats', () => {
  it('answers the totals, the lists and the revenue of the whole park to the PSA, with the amounts of the price list', async () => {
    const reply = await stats(psa());
    assert.equal(reply.status, 200);
    const data = reply.body.data;
    assert.deepEqual(Object.keys(data).sort(), ['anomalies', 'byDealer', 'devices', 'feeItems', 'generatedAt', 'integrations', 'placesByPlan', 'revenue', 'totals', 'trend', 'usersByRole']);
    // Counted: P1 P2 P3 (dealer A), P4 P5 (dealer B), P6 (no dealer); left out: the place with no company and the one with a trashed company.
    assert.deepEqual([data.totals.groups, data.totals.companies, data.totals.places, data.totals.excludedPlaces], [5, 5, 6, 2]);
    assert.equal(data.generatedAt, new Date(office.clock.now()).toISOString());
    // P1 6000, P2 advanced 3000, P3 unpriced 0, P4 enterprice 4000 + tobaccos 1300 + api (StatManager) 500, P5 no plan 0, P6 no plan 0.
    assert.equal(data.revenue.monthlyCents, 6000 + 3000 + 0 + 5800 + 0 + 0);
    assert.equal(data.revenue.annualCents, data.revenue.monthlyCents * 12);
    assert.deepEqual(data.revenue.byCategory, [
      { category: 'plans', monthlyCents: 2000 + 3000 + 4000 },
      { category: 'devices', monthlyCents: 500 + 1500 },
      { category: 'api', monthlyCents: 500 + 500 },
      { category: 'modules', monthlyCents: 1500 + 1300 },
      { category: 'flite', monthlyCents: 0 },
    ]);
    assert.equal(data.revenue.byCategory.reduce((sum: number, entry: { monthlyCents: number }) => sum + entry.monthlyCents, 0), data.revenue.monthlyCents);
    assert.deepEqual(data.feeItems.find((item: { key: string }) => item.key === 'plan:basic'), { key: 'plan:basic', quantity: 1, places: 1, monthlyCents: 2000 });
    assert.deepEqual(data.feeItems.find((item: { key: string }) => item.key === 'api'), { key: 'api', quantity: 2, places: 2, monthlyCents: 1000 });
    assert.deepEqual(data.feeItems.find((item: { key: string }) => item.key === 'plan:professional'), { key: 'plan:professional', quantity: 1, places: 1, monthlyCents: 0 });
    assert.deepEqual(data.feeItems[0], { key: 'plan:enterprice', quantity: 1, places: 1, monthlyCents: 4000 });
    assert.deepEqual(data.placesByPlan, [
      { plan: null, count: 2, monthlyCents: 0 },
      { plan: 'advanced', count: 1, monthlyCents: 3000 },
      { plan: 'basic', count: 1, monthlyCents: 2000 },
      { plan: 'enterprice', count: 1, monthlyCents: 4000 },
      { plan: 'professional', count: 1, monthlyCents: 0 },
    ]);
    // The device that is not a document is projected away by the copy, the one with a type that is not a text counts as unknown.
    assert.deepEqual(data.devices, [{ type: 'desk', count: 4 }, { type: 'cash', count: 2 }, { type: 'handheld', count: 1 }, { type: 'kiosk', count: 1 }, { type: 'unknown', count: 1 }]);
    assert.deepEqual(data.integrations, [{ key: 'floodPay', places: 1 }, { key: 'qodeup', places: 1 }, { key: 'statmanager', places: 1 }]);
    assert.deepEqual(data.anomalies, [{ flag: 'unpricedPlan', count: 3 }, { flag: 'activationDateFromId', count: 1 }, { flag: 'expired', count: 1 }, { flag: 'groupSuspended', count: 0 }, { flag: 'companyDisabled', count: 1 }, { flag: 'fliteDisabled', count: 0 }, { flag: 'fliteExpired', count: 0 }]);
    assert.ok(!JSON.stringify(reply.body).includes('must-not-leave') && !JSON.stringify(reply.body).includes('secret-user'));
  });

  it('counts the users of the groups that count by role, never the PSA nor the trashed ones', async () => {
    const { groups } = office.cluster;
    const trashed = await common().collection('users').findOne({ groupId: groups[0]!.groupId, role: 'PA' });
    await common().collection('users').updateOne({ _id: trashed!['_id'] }, { $set: { trash: true } });
    const inScope = (await common().collection('users').find({ groupId: { $in: groups.map((group) => group.groupId) }, trash: { $ne: true } }).toArray()).filter((user) => user['role'] !== 'PSA');
    const expected = new Map<string, number>();
    for (const user of inScope) {
      expected.set(user['role'] as string, (expected.get(user['role'] as string) ?? 0) + 1);
    }
    const data = (await stats(psa())).body.data;
    await common().collection('users').updateOne({ _id: trashed!['_id'] }, { $set: { trash: false } });
    assert.deepEqual(data.usersByRole, [...expected].map(([role, count]) => ({ role, count })).sort((a, b) => a.role.localeCompare(b.role)));
    assert.equal(data.totals.users, inScope.length);
    assert.ok(!data.usersByRole.some((entry: { role: string }) => entry.role === 'PSA'));
    assert.ok(data.totals.users > 0);
  });

  it('gives the same revenue, the same anomalies and the same places as the detail of the billing, and the same months as its summary', async () => {
    const data = (await stats(psa())).body.data;
    const detail = (await call(psa(), 'GET', '/activations/lines?to=2100-12&limit=1')).body;
    assert.deepEqual([data.totals.places, data.revenue.monthlyCents, data.revenue.annualCents, data.totals.excludedPlaces], [detail.totals.places, detail.totals.monthlyCents, detail.totals.projection12Cents, detail.totals.anomalies]);
    for (const back of [0, 1, 3, 5]) {
      const period = periodAgo(back);
      const point = data.trend.find((entry: { month: string }) => entry.month === period);
      const summary = (await call(psa(), 'GET', `/activations?month=${nextPeriod(period)}`)).body.totals.activations;
      assert.deepEqual([point.places, point.monthlyCents], [summary.places, summary.monthlyCents], period);
    }
    assert.deepEqual(data.byDealer.map((row: { dealerName: string; places: number; monthlyCents: number }) => [row.dealerName, row.places, row.monthlyCents]), [
      ['Beta Distribuzione', 2, 5800],
      ['Rivenditore Alfa', 3, 9000],
    ].concat([['Senza rivenditore', 1, 0]]).sort((a, b) => (b[2] as number) - (a[2] as number) || String(a[0]).localeCompare(String(b[0]), 'it')));
    for (const row of data.byDealer as Array<{ dealerId: string | null; places: number; monthlyCents: number }>) {
      const lines = (await call(psa(), 'GET', `/activations/lines?to=2100-12&limit=1&dealerId=${row.dealerId ?? 'none'}`)).body.totals;
      assert.deepEqual([row.places, row.monthlyCents], [lines.places, lines.monthlyCents]);
    }
  });

  it('draws the trend over the last 24 months, zero where nothing was activated, and leaves out the older activations', async () => {
    const { trend } = (await stats(psa())).body.data;
    assert.equal(trend.length, 24);
    assert.equal(trend[23].month, periodAgo(0));
    assert.equal(trend[0].month, periodAgo(23));
    assert.ok(trend.every((entry: { month: string }, index: number) => index === 0 || entry.month > trend[index - 1].month));
    assert.deepEqual(trend.filter((entry: { places: number }) => entry.places > 0).map((entry: { month: string; places: number; monthlyCents: number }) => [entry.month, entry.places, entry.monthlyCents]), [
      [periodAgo(5), 2, 4000 + 1300 + 500],
      [periodAgo(3), 1, 3000],
      [periodAgo(1), 1, 0],
      [periodAgo(0), 1, 6000],
    ]);
    assert.deepEqual(trend.find((entry: { month: string }) => entry.month === periodAgo(4)), { month: periodAgo(4), places: 0, monthlyCents: 0, fliteAccounts: 0, fliteMonthlyCents: 0 });
  });

  it('narrows to a dealer with the prices of that dealer, and gives the dealer his own numbers without the ranking', async () => {
    const own = await stats(dealerA());
    const asked = await stats(psa(), `?dealerId=${dealerA().toHexString()}`);
    assert.equal(own.status, 200);
    assert.equal(asked.body.data.byDealer, null);
    assert.equal(own.body.data.byDealer, null);
    assert.deepEqual({ ...own.body.data, generatedAt: '' }, { ...asked.body.data, generatedAt: '' });
    assert.deepEqual([own.body.data.totals.groups, own.body.data.totals.places, own.body.data.revenue.monthlyCents], [2, 3, 9000]);
    const other = await stats(dealerB());
    assert.deepEqual([other.body.data.totals.groups, other.body.data.totals.places, other.body.data.revenue.monthlyCents], [2, 2, 5800]);
    const none = await stats(psa(), '?dealerId=none');
    assert.deepEqual([none.body.data.totals.groups, none.body.data.totals.places, none.body.data.byDealer], [1, 1, null]);
    const all = (await stats(psa())).body.data;
    assert.equal(all.revenue.monthlyCents, own.body.data.revenue.monthlyCents + other.body.data.revenue.monthlyCents + none.body.data.revenue.monthlyCents);
    // A price override of the dealer changes only his own revenue, exactly as the billing does.
    await common().collection('dealers').updateOne({ _id: dealerA() }, { $set: { priceOverrides: { plans: { basic: 1000 }, services: {} } } });
    const cheaper = await stats(dealerA());
    assert.equal(cheaper.body.data.revenue.monthlyCents, 8000);
    const detail = (await call(psa(), 'GET', `/activations/lines?to=2100-12&limit=1&dealerId=${dealerA().toHexString()}`)).body.totals;
    assert.equal(detail.monthlyCents, 8000);
  });

  it('refuses another dealer to a dealer, and every other role, and answers an empty perimeter with zeros', async () => {
    for (const query of [`?dealerId=${dealerB().toHexString()}`, '?dealerId=none']) {
      assert.equal((await stats(dealerA(), query)).status, 403, query);
    }
    assert.equal((await stats(dealerA(), `?dealerId=${dealerA().toHexString()}`)).status, 200);
    assert.equal((await stats(psa(), `?dealerId=${fixtureId('user', 9999).toHexString()}`)).status, 404);
    const [g] = office.cluster.groups;
    for (const actor of [g!.sa, g!.ca, g!.pa]) {
      assert.equal((await stats(actor)).status, 403);
    }
    for (const query of ['?x=1', '?dealerId=zz', '?dealerId=NONE', '?dealerId=none&dealerId=none']) {
      assert.equal((await stats(psa(), query)).status, 422, query);
    }
    assert.equal((await office.call('GET', '/activations/stats', undefined)).status, 401);
    await common().collection('groups').updateMany({}, { $set: { trash: true } });
    const empty = (await stats(psa())).body.data;
    assert.deepEqual(empty.totals, { groups: 0, companies: 0, places: 0, users: 0, excludedPlaces: 0, fliteAccounts: 0, fliteDemoExcluded: 0 });
    assert.deepEqual([empty.usersByRole, empty.devices, empty.placesByPlan, empty.feeItems, empty.integrations, empty.byDealer], [[], [], [], [], [], []]);
    assert.deepEqual([empty.revenue.monthlyCents, empty.trend.length, empty.trend.every((entry: { places: number }) => entry.places === 0)], [0, 24, true]);
    assert.ok(empty.anomalies.every((entry: { count: number }) => entry.count === 0));
  });
});
