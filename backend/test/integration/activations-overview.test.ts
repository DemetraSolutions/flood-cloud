import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createActivationsRepository } from '../../src/modules/activations/activations.repository.ts';
import { createActivationsService } from '../../src/modules/activations/activations.service.ts';
import type { ActivationsService } from '../../src/modules/activations/activations.service.ts';
import { minimalCompany, toNewDocument } from '../../src/modules/dealers/dealer.mapper.ts';
import { DEFAULT_PRICE_LIST } from '../../src/modules/settings/price-list.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { startBackoffice } from '../helpers/backoffice.ts';
import type { Backoffice } from '../helpers/backoffice.ts';
import { fixtureId, legacyGroup } from '../helpers/legacy-fixtures.ts';
import { insertCopies } from '../helpers/mirror.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { actors } from '../helpers/users.ts';

const NOW = Date.UTC(2026, 11, 12, 10);
const FLITE = DEFAULT_PRICE_LIST.services.fliteAccount;
const dealerA = fixtureId('user', 77);
const dealerB = fixtureId('user', 78);
const gid = (n: number) => fixtureId('group', n);
const psa = principalOf('PSA');
const dealer = principalOf('D', { userId: dealerA, dealerGroupIds: [gid(1), gid(4)] });
const at = (iso: string) => new Date(iso);
let ctx: TestDatabases;
let seq = 100;

const company = (n: number, group: ObjectId, extra: Document = {}): Document => ({ _id: fixtureId('company', n), groupId: group, name: `Azienda ${String(n)}`, trash: false, status: true, ...extra });
const place = (group: ObjectId, owner: Document | undefined, name: string, insertDate: Date, extra: Document = {}): Document => ({ _id: fixtureId('place', seq++), groupId: group, companyId: owner?.['_id'], name, plan: 'basic', trash: false, status: true, devices: [{ type: 'cash' }], insertDate, ...extra });
const account = (email: string, createdAt: Date, extra: Document = {}): Document => ({ email, status: true, demo: false, dealerId: null, createdAt, subscriptionExpiration: new Date('2099-12-31T23:59:59.999Z'), companies: [{ id: 'c', companyName: `Cliente ${email}`, stores: [{ id: 's', name: `Negozio ${email}` }] }], ...extra });
const build = (now = NOW): ActivationsService => createActivationsService({ repository: createActivationsRepository(ctx.databases), priceLists: { getPriceList: async () => ({ list: DEFAULT_PRICE_LIST, version: 'v' }) }, activityLog: memoryActivityLog(), now: () => now });
const forbidden = (error: unknown) => error instanceof AppError && error.code === 'FORBIDDEN';

/** Two dealers; groups g1 (A), g2 (B), g3 (no dealer), g4 demo (A), g5 trashed (A); the places and the fLite accounts of the scenario, "now" being 12 December 2026 at 10:00 UTC. */
async function seed(): Promise<void> {
  const common = ctx.databases.common();
  for (const name of ['groups', 'companies', 'places', 'dealers', 'settings']) {
    await common.collection(name).deleteMany({});
  }
  await ctx.databases.flite().collection('accounts').deleteMany({});
  await common.collection('dealers').insertMany([toNewDocument(dealerA, minimalCompany('Rivenditore Alfa'), 'manual', null, new Date()), toNewDocument(dealerB, minimalCompany('Beta Distribuzione'), 'manual', null, new Date())]);
  await common.collection('groups').insertMany([
    legacyGroup(1, { name: 'G1', dealerId: dealerA }),
    legacyGroup(2, { name: 'G2', dealerId: dealerB }),
    legacyGroup(3, { name: 'G3', dealerId: null }),
    legacyGroup(4, { name: 'Demo', dealerId: dealerA, demo: true }),
    legacyGroup(5, { name: 'Cestino', dealerId: dealerA, trash: true }),
  ]);
  const [c1, c2, c3, cTrash, c4, c5] = [company(1, gid(1)), company(2, gid(2)), company(3, gid(3)), company(4, gid(1), { trash: true }), company(5, gid(4)), company(6, gid(5))] as [Document, Document, Document, Document, Document, Document];
  await insertCopies(ctx.databases, 'companies', [c1, c2, c3, cTrash, c4, c5]);
  await insertCopies(ctx.databases, 'places', [
    place(gid(1), c1, 'P1 corrente', at('2026-12-03T09:00:00Z')),
    place(gid(1), c1, 'P2 mese scorso, fino a oggi', at('2026-11-10T09:00:00Z'), { plan: 'advanced' }),
    place(gid(2), c2, 'P3 mese scorso, dopo oggi', at('2026-11-20T09:00:00Z')),
    place(gid(3), c3, 'P4 giugno', at('2026-06-05T09:00:00Z')),
    place(gid(1), c1, 'P5 anno scorso, fino a oggi', at('2025-12-12T10:00:00Z')),
    place(gid(2), c2, 'P6 anno scorso, dopo oggi', at('2025-12-20T09:00:00Z')),
    place(gid(1), c1, 'P7 fuori finestra', at('2024-12-31T09:00:00Z')),
    place(gid(1), c1, 'cestino', at('2026-12-04T09:00:00Z'), { trash: true }),
    place(gid(1), cTrash, 'azienda nel cestino', at('2026-12-04T09:00:00Z')),
    place(gid(1), undefined, 'senza azienda', at('2026-12-04T09:00:00Z')),
    place(gid(4), c4, 'gruppo demo', at('2026-12-05T09:00:00Z')),
    place(gid(5), c5, 'gruppo nel cestino', at('2026-12-05T09:00:00Z')),
  ]);
  await ctx.databases.flite().collection('accounts').insertMany([
    account('f1@a.test', at('2026-12-06T09:00:00Z'), { dealerId: dealerA }),
    account('demo@a.test', at('2026-12-06T09:00:00Z'), { dealerId: dealerA, demo: true }),
    account('f3@x.test', at('2026-11-05T09:00:00Z')),
  ]);
}

before(async () => {
  ctx = await openTestDatabases();
});
after(() => ctx.cleanup());

describe('the overview of the activations, at 12 December 2026', () => {
  beforeEach(seed);
  it('counts the places and the fLite accounts of the month and of the year against the same spans of the previous ones, with the rules of the statistics', async () => {
    const data = await build().overview(psa, {});
    assert.equal(data.generatedAt, '2026-12-12T10:00:00.000Z');
    assert.equal(data.today, '2026-12-12');
    // This month: P1 and the account f1. Last month: P2 (advanced) and P3, the account f3; up to the 12th: P2 and f3 (P3 is of the 20th).
    assert.deepEqual(data.month.current, { places: 1, fliteAccounts: 1, total: 2, monthlyCents: 2000 + FLITE, fliteMonthlyCents: FLITE });
    assert.deepEqual(data.month.previous, { places: 2, fliteAccounts: 1, total: 3, monthlyCents: 3000 + 2000 + FLITE, fliteMonthlyCents: FLITE });
    assert.deepEqual(data.month.previousToDate, { places: 1, fliteAccounts: 1, total: 2, monthlyCents: 3000 + FLITE, fliteMonthlyCents: FLITE });
    // This year: P1 P2 P3 P4 and f1 f3. Last year: P5 and P6; up to 12 December: P5 (the very instant of now of a year ago).
    assert.deepEqual(data.year.current, { places: 4, fliteAccounts: 2, total: 6, monthlyCents: 2000 + 3000 + 2000 + 2000 + 2 * FLITE, fliteMonthlyCents: 2 * FLITE });
    assert.deepEqual(data.year.previous, { places: 2, fliteAccounts: 0, total: 2, monthlyCents: 4000, fliteMonthlyCents: 0 });
    assert.deepEqual(data.year.previousToDate, { places: 1, fliteAccounts: 0, total: 1, monthlyCents: 2000, fliteMonthlyCents: 0 });
    // Left out as everywhere else: the trashed place, the one of a trashed company, the one with no company, the demo and the trashed groups, the demo fLite account and the place before the window.
    assert.deepEqual(data.daily.points.filter((point) => (point.current ?? 0) > 0).map((point) => [point.day, point.current]), [[3, 1], [6, 1]]);
    assert.deepEqual(data.daily.points.filter((point) => (point.previous ?? 0) > 0).map((point) => [point.day, point.previous]), [[5, 1], [10, 1], [20, 1]]);
    assert.equal(data.daily.points.length, 31);
    assert.deepEqual([data.monthly.points[5]!.current, data.monthly.points[11]!.previous], [{ places: 1, fliteAccounts: 0, monthlyCents: 2000 }, { places: 2, fliteAccounts: 0, monthlyCents: 4000 }]);
    assert.deepEqual(data.plans, [{ plan: 'basic', places: 3, monthlyCents: 6000 }, { plan: 'advanced', places: 1, monthlyCents: 3000 }]);
    assert.deepEqual(data.latest.map((entry) => [entry.kind, entry.name, entry.dealerName]), [
      ['flite', 'Negozio f1@a.test', 'Rivenditore Alfa'],
      ['place', 'P1 corrente', 'Rivenditore Alfa'],
      ['place', 'P3 mese scorso, dopo oggi', 'Beta Distribuzione'],
      ['place', 'P2 mese scorso, fino a oggi', 'Rivenditore Alfa'],
      ['flite', 'Negozio f3@x.test', 'Senza rivenditore'],
    ]);
    assert.deepEqual(data.latest[1], { kind: 'place', activatedAt: '2026-12-03T09:00:00.000Z', name: 'P1 corrente', companyName: 'Azienda 1', groupId: gid(1).toHexString(), groupName: 'G1', dealerName: 'Rivenditore Alfa', plan: 'basic', monthlyCents: 2000 });
    assert.deepEqual(data.latest[0], { kind: 'flite', activatedAt: '2026-12-06T09:00:00.000Z', name: 'Negozio f1@a.test', companyName: 'Cliente f1@a.test', groupId: null, groupName: null, dealerName: 'Rivenditore Alfa', plan: null, monthlyCents: FLITE });
    assert.deepEqual(data.byDealer, [
      { dealerId: dealerA.toHexString(), dealerName: 'Rivenditore Alfa', places: 2, fliteAccounts: 1, monthlyCents: 2000 + 3000 + FLITE },
      { dealerId: null, dealerName: 'Senza rivenditore', places: 1, fliteAccounts: 1, monthlyCents: 2000 + FLITE },
      { dealerId: dealerB.toHexString(), dealerName: 'Beta Distribuzione', places: 1, fliteAccounts: 0, monthlyCents: 2000 },
    ]);
  });

  it('does not count what is dated after now, a place or an fLite account, and still counts the activations of the very instant', async () => {
    await insertCopies(ctx.databases, 'places', [place(gid(1), company(1, gid(1)), 'futuro', at('2026-12-20T09:00:00Z')), place(gid(1), company(1, gid(1)), 'un istante dopo', new Date(NOW + 1)), place(gid(1), company(1, gid(1)), 'ora', new Date(NOW))]);
    await ctx.databases.flite().collection('accounts').insertOne(account('future@x.test', at('2026-12-30T09:00:00Z')));
    const data = await build().overview(psa, {});
    assert.deepEqual([data.month.current.places, data.month.current.fliteAccounts, data.year.current.places], [2, 1, 5]);
    assert.equal(data.latest[0]!.name, 'ora');
    assert.deepEqual(data.daily.points[19]!.current, null, 'the days after today are still to come');
    // The statistics count them: they are part of the park.
    const stats = await build().stats(psa, {});
    assert.equal(stats.trend.at(-1)!.places, 4);
  });

  it('gives the dealer his own groups, his accounts and the prices of the same engine, without the ranking, and refuses every other dealer', async () => {
    const own = await build().overview(dealer, {});
    // P1 and the account f1 this month; P2 last month; P5 last year.
    assert.deepEqual([own.month.current.total, own.month.previous.total, own.year.current.total, own.year.previous.total], [2, 1, 3, 1]);
    assert.equal(own.byDealer, null);
    assert.deepEqual(own.latest.map((entry) => entry.name), ['Negozio f1@a.test', 'P1 corrente', 'P2 mese scorso, fino a oggi', 'P5 anno scorso, fino a oggi']);
    const named = await build().overview(psa, { dealerId: dealerA });
    assert.deepEqual({ ...own, generatedAt: '' }, { ...named, generatedAt: '' });
    assert.deepEqual((await build().overview(dealer, { dealerId: dealerA })).year, own.year);
    for (const query of [{ dealerId: dealerB }, { dealerId: 'none' as const }]) {
      await assert.rejects(build().overview(dealer, query), forbidden);
    }
    const other = await build().overview(psa, { dealerId: dealerB });
    assert.deepEqual([other.year.current.places, other.year.previous.places, other.byDealer], [1, 1, null]);
    const none = await build().overview(psa, { dealerId: 'none' });
    assert.deepEqual([none.year.current.places, none.year.current.fliteAccounts, none.byDealer], [1, 1, null]);
    await assert.rejects(build().overview(psa, { dealerId: fixtureId('user', 9999) }), (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND');
    for (const role of ['SA', 'CA', 'PA', 'E'] as const) {
      await assert.rejects(build().overview(principalOf(role, { groupId: gid(1) }), {}), forbidden, role);
    }
    // A dealer with no group sees nothing of the groups, and his accounts alone.
    const lonely = await build().overview(principalOf('D', { userId: fixtureId('user', 9998), dealerGroupIds: [] }), {});
    assert.deepEqual([lonely.year.current.total, lonely.byDealer], [0, null]);
  });

  it('agrees with the trend of the statistics, month by month, in the two years', async () => {
    const service = build();
    const data = await service.overview(psa, {});
    const { trend } = await service.stats(psa, {});
    const byMonth = new Map(trend.map((point) => [point.month, point]));
    let counted = 0;
    for (const point of data.monthly.points) {
      for (const [year, value] of [[data.monthly.currentYear, point.current], [data.monthly.previousYear, point.previous]] as const) {
        const reference = byMonth.get(`${String(year)}-${String(point.month).padStart(2, '0')}`);
        assert.ok(reference !== undefined, 'the trend covers the two years');
        if (value !== null) {
          assert.deepEqual([value.places, value.fliteAccounts, value.monthlyCents], [reference.places, reference.fliteAccounts, reference.monthlyCents + reference.fliteMonthlyCents], `${String(year)}-${String(point.month)}`);
          counted += value.places + value.fliteAccounts;
        }
      }
    }
    assert.equal(counted, data.year.current.total + data.year.previous.total);
    const december = data.daily.points.reduce((sum, point) => sum + (point.current ?? 0), 0);
    assert.equal(december, byMonth.get('2026-12')!.places + byMonth.get('2026-12')!.fliteAccounts);
  });

  it('is empty, with every point present, when there is nothing to count', async () => {
    for (const name of ['places', 'companies']) {
      await ctx.databases.common().collection(name).deleteMany({});
    }
    await ctx.databases.flite().collection('accounts').deleteMany({});
    const empty = await build().overview(psa, {});
    assert.deepEqual([empty.month.current.total, empty.year.previous.total, empty.plans, empty.latest], [0, 0, [], []]);
    assert.deepEqual(empty.byDealer, []);
    assert.equal(empty.monthly.points.length, 12);
    await ctx.databases.common().collection('groups').deleteMany({});
    assert.equal((await build().overview(psa, {})).year.current.total, 0);
  });

  it('follows the clock of Rome at the turn of a month and a year, and the 29th of February', async () => {
    // 00:30 of 1 January 2027 in Rome: the last place of December 2026 (P1 and it) is of the previous month and of the previous year (P1 to P4 and it); the first of the new year is of this month and year.
    await insertCopies(ctx.databases, 'places', [place(gid(1), company(1, gid(1)), 'ultimo', at('2026-12-31T22:59:59Z')), place(gid(1), company(1, gid(1)), 'primo', at('2026-12-31T23:00:00Z'))]);
    const newYear = await build(Date.UTC(2026, 11, 31, 23, 30)).overview(psa, {});
    assert.deepEqual([newYear.today, newYear.monthly.currentYear, newYear.month.current.places, newYear.year.current.places, newYear.month.previous.places, newYear.year.previous.places], ['2027-01-01', 2027, 1, 1, 2, 5]);
    // The 29th of February 2028 against the previous year, which has no 29th: of 2027, the first of January (the place of the turn of the year above) and the 28th of February are up to date, the 1st of March is not.
    await insertCopies(ctx.databases, 'places', [place(gid(1), company(1, gid(1)), 'febbraio', at('2027-02-28T10:00:00Z')), place(gid(1), company(1, gid(1)), 'marzo', at('2027-03-01T10:00:00Z'))]);
    const leap = await build(Date.UTC(2028, 1, 29, 10)).overview(psa, {});
    assert.deepEqual([leap.today, leap.year.previousToDate.places, leap.year.previous.places > leap.year.previousToDate.places], ['2028-02-29', 2, true]);
  });
});

describe('GET /v1/activations/overview', () => {
  let office: Backoffice;
  let as: ReturnType<typeof actors>;
  before(async () => {
    // Leave nothing of the scenarios above: the cluster of the backoffice reuses the same ids.
    for (const name of ['groups', 'companies', 'places', 'dealers', 'settings']) {
      await ctx.databases.common().collection(name).deleteMany({});
    }
    await ctx.databases.flite().collection('accounts').deleteMany({});
    office = await startBackoffice(ctx);
    as = actors(office);
  });
  after(() => office.close());
  const overview = (actor: ObjectId, query = '') => as.call(actor, 'GET', `/activations/overview${query}`);

  it('answers the overview in the envelope to the platform administrator and to a dealer, with the same validation as the statistics', async () => {
    const { cluster } = office;
    const reply = await overview(cluster.psa);
    assert.equal(reply.status, 200);
    assert.deepEqual(Object.keys(reply.body.data), ['generatedAt', 'today', 'month', 'year', 'daily', 'monthly', 'plans', 'byDealer', 'latest']);
    assert.equal((await overview(cluster.dealerA)).body.data.byDealer, null);
    assert.equal((await overview(cluster.dealerA, `?dealerId=${cluster.dealerA.toHexString()}`)).status, 200);
    assert.equal((await overview(cluster.dealerA, `?dealerId=${cluster.dealerB.toHexString()}`)).status, 403);
    assert.equal((await overview(cluster.dealerA, '?dealerId=none')).status, 403);
    assert.equal((await overview(cluster.psa, `?dealerId=${fixtureId('user', 9999).toHexString()}`)).status, 404);
    for (const query of ['?x=1', '?dealerId=zz', '?dealerId=NONE']) {
      assert.equal((await overview(cluster.psa, query)).status, 422, query);
    }
    for (const actor of [cluster.groups[0]!.sa, cluster.groups[0]!.ca, cluster.groups[0]!.pa]) {
      assert.equal((await overview(actor)).status, 403);
    }
    assert.equal((await office.call('GET', '/activations/overview', undefined)).status, 401);
  });

  it('agrees with the trend of the statistics for the same months, on the clock of the server', async () => {
    const { cluster } = office;
    const common = ctx.databases.common();
    const now = new Date(office.clock.now());
    const monthsAgo = (back: number): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1, 12));
    const g = cluster.groups[0]!.groupId;
    await common.collection('places').deleteMany({});
    await common.collection('companies').deleteMany({});
    const owner = company(7000, g);
    await insertCopies(ctx.databases, 'companies', [owner]);
    await insertCopies(ctx.databases, 'places', [place(g, owner, 'm1', monthsAgo(1)), place(g, owner, 'm1b', monthsAgo(1)), place(g, owner, 'm3', monthsAgo(3), { plan: 'advanced' }), place(g, owner, 'm14', monthsAgo(14)), place(g, owner, 'adesso', new Date(now.getTime() - 60_000))]);
    const data = (await overview(cluster.psa)).body.data;
    const trend = (await as.call(cluster.psa, 'GET', '/activations/stats')).body.data.trend as Array<{ month: string; places: number; monthlyCents: number; fliteAccounts: number; fliteMonthlyCents: number }>;
    const total = (points: Array<{ current: { places: number; fliteAccounts: number } | null }>) => points.reduce((sum, point) => sum + (point.current === null ? 0 : point.current.places + point.current.fliteAccounts), 0);
    const inYear = (year: number) => trend.filter((point) => point.month.startsWith(`${String(year)}-`)).reduce((sum, point) => sum + point.places + point.fliteAccounts, 0);
    assert.equal(total(data.monthly.points), inYear(data.monthly.currentYear));
    assert.equal(data.year.current.total, inYear(data.monthly.currentYear));
    assert.equal(data.year.previous.total, inYear(data.monthly.previousYear));
    assert.equal(data.daily.points.reduce((sum: number, point: { current: number | null }) => sum + (point.current ?? 0), 0), data.month.current.total);
    assert.ok(data.year.current.total + data.year.previous.total >= 4);
  });
});
