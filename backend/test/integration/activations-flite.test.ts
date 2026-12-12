import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { startBackoffice } from '../helpers/backoffice.ts';
import type { Backoffice } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { actors } from '../helpers/users.ts';
import { createActivationsRepository } from '../../src/modules/activations/activations.repository.ts';
import { minimalCompany, toNewDocument } from '../../src/modules/dealers/dealer.mapper.ts';

let ctx: TestDatabases;
let office: Backoffice;
let as: ReturnType<typeof actors>;
const call = (...args: Parameters<typeof as.call>) => as.call(...args);
const common = () => ctx.databases.common();
const flite = () => ctx.databases.flite().collection('accounts');
const psa = () => office.cluster.psa;
const dealerA = () => office.cluster.dealerA;
const dealerB = () => office.cluster.dealerB;
const hex = (id: ObjectId) => id.toHexString();
const MAY = (day: number) => new Date(Date.UTC(2026, 4, day, 10));

const account = (email: string, over: Document = {}): Document => ({
  email,
  name: 'N',
  surname: 'S',
  password: 'must-not-leave',
  sessions: [{ token: 'must-not-leave' }],
  status: true,
  demo: false,
  dealerId: null,
  subscriptionExpiration: new Date('2099-12-31T23:59:59.999Z'),
  createdAt: MAY(10),
  companies: [{ id: 'c', companyName: `Azienda ${email}`, vatNumber: '12345678901', stores: [{ id: 's', name: `Negozio ${email}` }] }],
  ...over,
});
const ids: Record<string, ObjectId> = {};

/** The accounts of the scenario; the activity month is May 2026 (invoice of June 2026), the renewal base is the park created before 2026. */
async function seed(): Promise<void> {
  for (const name of ['billingClosures', 'settings', 'dealers', 'companies', 'places']) {
    await common().collection(name).deleteMany({});
  }
  await common().collection('dealers').insertMany([toNewDocument(dealerA(), minimalCompany('Rivenditore Alfa'), 'manual', null, new Date()), toNewDocument(dealerB(), minimalCompany('Beta Distribuzione'), 'manual', null, new Date())]);
  await flite().deleteMany({});
  const documents: Record<string, Document> = {
    may: account('may@a.test', { dealerId: dealerA() }),
    old: account('old@a.test', { dealerId: dealerA().toHexString(), createdAt: new Date('2025-03-05T10:00:00Z'), status: false, subscriptionExpiration: new Date('2025-06-30T00:00:00Z') }),
    demo: account('demo@a.test', { dealerId: dealerA(), demo: true }),
    orphan: account('orphan@x.test', { createdAt: MAY(20) }),
    free: account('free@b.test', { dealerId: dealerB(), createdAt: MAY(2) }),
    byId: account('byid@b.test', { dealerId: dealerB(), createdAt: undefined, _id: ObjectId.createFromTime(Math.floor(MAY(15).getTime() / 1000)) }),
    december: account('dec@b.test', { dealerId: dealerB(), createdAt: new Date('2025-12-31T22:59:59Z') }),
    bare: { email: 'bare@x.test', dealerId: 'garbage', createdAt: MAY(21), status: true },
  };
  await flite().insertMany(Object.values(documents));
  for (const [name, document] of Object.entries(documents)) {
    ids[name] = document['_id'] as ObjectId;
  }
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
beforeEach(async () => {
  await seed();
});

const summary = (actor: ObjectId, query = '') => call(actor, 'GET', `/activations?month=2026-06${query}`);
const rowOf = (reply: Awaited<ReturnType<typeof call>>, name: string) => reply.body.data.find((row: { dealer: { name: string } }) => row.dealer.name === name);
const statement = (dealer: ObjectId | 'none', section: string, month = '2026-06') => call(psa(), 'GET', `/activations/statements/${dealer === 'none' ? 'none' : hex(dealer)}?month=${month}&section=${section}`);

describe('the fLite accounts in the billing of the dealers', () => {
  it('bills the accounts of the month before for the months left of the year, the creation month not paid, the demo ones left out', async () => {
    const reply = await summary(psa());
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.map((row: { dealer: { name: string } }) => row.dealer.name), ['Beta Distribuzione', 'Rivenditore Alfa', 'Senza rivenditore']);
    const alfa = rowOf(reply, 'Rivenditore Alfa');
    assert.deepEqual(alfa.activations, { activityMonth: '2026-05', places: 1, monthlyCents: 1000, amountCents: 7000, projection12Cents: 12000, flite: { accounts: 1, monthlyCents: 1000, amountCents: 7000 } });
    assert.deepEqual(alfa.renewals, { year: 2026, places: 1, annualCents: 12000, instalmentCents: 1000, frozen: false, flite: { accounts: 1, annualCents: 12000, instalmentCents: 1000 } });
    assert.equal(alfa.totalCents, 7000 + 1000);
    const beta = rowOf(reply, 'Beta Distribuzione');
    assert.deepEqual([beta.activations.flite.accounts, beta.activations.amountCents, beta.renewals.flite.accounts, beta.renewals.instalmentCents], [2, 7000 + 7000 - 1000 * 0 - 0, 1, 1000]);
    const none = rowOf(reply, 'Senza rivenditore');
    assert.deepEqual([none.activations.flite.accounts, none.activations.amountCents, none.renewals.places], [2, 14000, 0]);
  });

  it('lists the lines of the statement with the product, the account and the flags, never the credentials', async () => {
    const reply = await statement(dealerA(), 'activations');
    assert.equal(reply.status, 200);
    const [line] = reply.body.data;
    assert.deepEqual([line.product, line.fliteAccount, line.groupName, line.companyName, line.placeName, line.plan, line.months, line.amountCents], ['flite', { id: hex(ids['may']!), email: 'may@a.test' }, 'may@a.test', 'Azienda may@a.test', 'Negozio may@a.test', null, 7, 7000]);
    assert.deepEqual(line.items, [{ key: 'fliteAccount', quantity: 1, unitCents: 1000, amountCents: 1000 }]);
    assert.deepEqual(reply.body.totals.flite, { accounts: 1, monthlyCents: 1000, amountCents: 7000 });
    const park = await statement(dealerA(), 'renewals');
    assert.deepEqual([park.body.data[0].flags, park.body.data[0].amountCents, park.body.data[0].fliteAccount.email], [['fliteDisabled', 'fliteExpired'], 1000, 'old@a.test']);
    assert.deepEqual(park.body.totals.flite, { accounts: 1, annualCents: 12000, instalmentCents: 1000 });
    for (const text of [JSON.stringify(reply.body), JSON.stringify(park.body)]) {
      assert.ok(!text.includes('must-not-leave') && !text.includes('password') && !text.includes('sessions'));
    }
    const orphans = await statement('none', 'activations');
    assert.deepEqual(orphans.body.data.map((item: { fliteAccount: { email: string } }) => item.fliteAccount.email).sort(), ['bare@x.test', 'orphan@x.test']);
  });

  it('dates an account that has no creation date from its id, and bills the one of December for no months', async () => {
    const reply = await statement(dealerB(), 'activations');
    const lines = Object.fromEntries(reply.body.data.map((item: { fliteAccount: { email: string } }) => [item.fliteAccount.email, item]));
    assert.deepEqual(Object.keys(lines).sort(), ['byid@b.test', 'free@b.test']);
    assert.deepEqual([lines['byid@b.test'].months, lines['free@b.test'].months], [7, 7]);
    const december = await statement(dealerB(), 'activations', '2026-01');
    assert.deepEqual(december.body.data.map((item: { fliteAccount: { email: string }; months: number; amountCents: number }) => [item.fliteAccount.email, item.months, item.amountCents]), [['dec@b.test', 0, 0]]);
  });

  it('prices the accounts of a dealer with his override, free included, and the price list of the PSA', async () => {
    const url = `/dealers/${hex(dealerB())}/price-overrides`;
    const read = await call(psa(), 'GET', url);
    assert.equal(read.body.data.effective.services.fliteAccount, 1000);
    const written = await call(psa(), 'PUT', url, { services: { fliteAccount: 0 } }, { 'if-match': read.headers.get('etag')! });
    assert.deepEqual([written.status, written.body.data.overrides, written.body.data.effective.services.fliteAccount], [200, { services: { fliteAccount: 0 } }, 0]);
    const free = await statement(dealerB(), 'activations');
    assert.deepEqual([free.body.data.map((item: { amountCents: number }) => item.amountCents), free.body.totals.flite, free.body.prices.services.fliteAccount], [[0, 0], { accounts: 2, monthlyCents: 0, amountCents: 0 }, 0]);
    const list = await call(psa(), 'GET', '/settings/price-list');
    const next = { plans: list.body.data.plans, services: { ...list.body.data.services, fliteAccount: 1500 } };
    assert.equal((await call(psa(), 'PUT', '/settings/price-list', next, { 'if-match': list.headers.get('etag')! })).status, 200);
    assert.equal((await statement(dealerA(), 'activations')).body.data[0].amountCents, 10500);
    assert.equal((await statement(dealerB(), 'activations')).body.data[0].amountCents, 0);
  });

  it('keeps the perimeter: a dealer sees his accounts only, and the PSA the whole set', async () => {
    const mine = await summary(dealerA());
    assert.deepEqual(mine.body.data.map((row: { dealer: { name: string } }) => row.dealer.name).length, 1);
    assert.equal(mine.body.data[0].activations.flite.accounts, 1);
    assert.equal((await call(dealerA(), 'GET', `/activations/statements/${hex(dealerB())}?month=2026-06&section=activations`)).status, 403);
    assert.equal((await call(dealerA(), 'GET', `/activations/statements/${hex(dealerA())}?month=2026-06&section=activations`)).status, 200);
  });

  it('keeps the perimeter of a dealer in the detail, its file and the statistics: never another dealer or the accounts with no dealer', async () => {
    const reply = await call(dealerA(), 'GET', '/activations/lines?from=2026-05&to=2026-05');
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.map((line: { fliteAccount?: { email: string } }) => line.fliteAccount?.email), ['may@a.test']);
    assert.deepEqual(reply.body.totals.flite, { accounts: 1, monthlyCents: 1000, amountCents: 7000 });
    const csv = await office.call('GET', '/activations/lines.csv?from=2026-05&to=2026-05', await as.tokenOf(dealerA()));
    const text = await csv.text();
    assert.equal(csv.status, 200);
    for (const other of ['orphan@x.test', 'bare@x.test', 'free@b.test', 'byid@b.test', 'Senza rivenditore', 'Beta Distribuzione']) {
      assert.ok(!text.includes(other), other);
    }
    for (const path of ['/activations/stats?dealerId=none', `/activations/stats?dealerId=${hex(dealerB())}`, '/activations/lines?from=2026-05&to=2026-05&dealerId=none', '/activations/statements/none?month=2026-06&section=activations']) {
      assert.equal((await call(dealerA(), 'GET', path)).status, 403, path);
    }
    assert.equal((await call(dealerA(), 'GET', '/activations/stats')).body.data.byDealer, null);
  });

  it('writes the texts of the accounts in the file as text, never as a formula', async () => {
    await flite().insertOne(account('=HYPERLINK("http://x.test","y")', { createdAt: MAY(11), companies: [{ companyName: '+SUM(1;2)', stores: [{ name: '@cmd' }] }] }));
    const response = await office.call('GET', '/activations/statements/none.csv?month=2026-06&section=activations', await as.tokenOf(psa()));
    assert.equal(response.status, 200);
    const row = (await response.text()).split('\r\n').find((line) => line.includes('HYPERLINK'))!;
    assert.ok(row.startsWith(`Senza rivenditore;"'=HYPERLINK(""http://x.test"",""y"")";"'+SUM(1;2)";'@cmd;`), row);
  });

  it('exports the lines as CSV with the product and the account in the columns of the group, the company and the store', async () => {
    const response = await office.call('GET', `/activations/statements/${hex(dealerA())}.csv?month=2026-06&section=activations`, await as.tokenOf(psa()));
    assert.equal(response.status, 200);
    const lines = (await response.text()).trim().split('\r\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[1], 'Rivenditore Alfa;may@a.test;Azienda may@a.test;Negozio may@a.test;10-05-2026;;fliteAccount 10,00;10,00;7;70,00;120,00;;fLite');
    const park = await office.call('GET', `/activations/statements/${hex(dealerA())}.csv?month=2026-06&section=renewals`, await as.tokenOf(psa()));
    assert.ok((await park.text()).includes('Account fLite disattivato, Abbonamento fLite scaduto;fLite'));
  });

  it('lists the accounts in the detail of the activations, with their dealer and the totals of the share', async () => {
    const reply = await call(psa(), 'GET', '/activations/lines?from=2026-05&to=2026-05');
    assert.equal(reply.status, 200);
    const emails = reply.body.data.filter((line: { product: string }) => line.product === 'flite').map((line: { fliteAccount: { email: string } }) => line.fliteAccount.email).sort();
    assert.deepEqual(emails, ['bare@x.test', 'byid@b.test', 'free@b.test', 'may@a.test', 'orphan@x.test']);
    assert.deepEqual(reply.body.totals.flite, { accounts: 5, monthlyCents: 5000, amountCents: 35000 });
    const first = reply.body.data.find((line: { product: string; fliteAccount: { email: string } }) => line.fliteAccount?.email === 'may@a.test');
    assert.deepEqual(first.dealer, { id: hex(dealerA()), name: 'Rivenditore Alfa' });
    const csv = await office.call('GET', '/activations/lines.csv?from=2026-05&to=2026-05', await as.tokenOf(psa()));
    assert.equal(csv.status, 200);
    const rows = (await csv.text()).trim().split('\r\n');
    assert.ok(rows[0]!.endsWith(';Prodotto') && rows.some((row) => row.includes('may@a.test') && row.endsWith(';fLite')));
  });

  it('counts the accounts in the statistics, with the revenue as a category, the trend, the dealers and the excluded demo ones', async () => {
    const data = (await call(psa(), 'GET', '/activations/stats')).body.data;
    assert.deepEqual([data.totals.fliteAccounts, data.totals.fliteDemoExcluded, data.totals.places], [7, 1, 0]);
    assert.deepEqual(data.revenue.byCategory.find((entry: { category: string }) => entry.category === 'flite'), { category: 'flite', monthlyCents: 7000 });
    assert.equal(data.revenue.monthlyCents, 7000);
    assert.deepEqual(data.feeItems.find((entry: { key: string }) => entry.key === 'fliteAccount'), { key: 'fliteAccount', quantity: 7, places: 7, monthlyCents: 7000 });
    assert.deepEqual(data.anomalies.filter((entry: { count: number }) => entry.count > 0), [{ flag: 'fliteDisabled', count: 1 }, { flag: 'fliteExpired', count: 1 }]);
    assert.ok(data.trend.every((point: { fliteAccounts: number }) => point.fliteAccounts >= 0));
    assert.equal(data.trend.reduce((sum: number, point: { fliteAccounts: number }) => sum + point.fliteAccounts, 0), 7);
    const dealers = Object.fromEntries(data.byDealer.map((dealer: { dealerName: string }) => [dealer.dealerName, dealer]));
    assert.deepEqual([dealers['Rivenditore Alfa'].fliteAccounts, dealers['Rivenditore Alfa'].fliteMonthlyCents, dealers['Rivenditore Alfa'].monthlyCents, dealers['Beta Distribuzione'].fliteAccounts, dealers['Senza rivenditore'].fliteAccounts], [2, 2000, 2000, 3, 2]);
    const own = (await call(dealerA(), 'GET', '/activations/stats')).body.data;
    assert.deepEqual([own.totals.fliteAccounts, own.totals.fliteDemoExcluded], [2, 1]);
    const none = (await call(psa(), 'GET', '/activations/stats?dealerId=none')).body.data;
    assert.deepEqual([none.totals.fliteAccounts, none.totals.fliteDemoExcluded], [2, 0]);
  });

  it('freezes the base and closes the month with the accounts, and keeps them as they were when the accounts change', async () => {
    assert.equal((await call(psa(), 'PUT', '/activations/renewal-bases/2026')).status, 200);
    const closed = await call(psa(), 'PUT', '/activations/closures/2026-06');
    assert.equal(closed.status, 200);
    const before = await summary(psa());
    const park = await statement(dealerA(), 'renewals');
    assert.equal(before.body.status, 'closed');
    await flite().updateMany({}, { $set: { status: false, dealerId: dealerB() } });
    await flite().insertOne(account('late@a.test', { dealerId: dealerA(), createdAt: MAY(25) }));
    assert.deepEqual((await summary(psa())).body, before.body);
    assert.deepEqual((await statement(dealerA(), 'renewals')).body, park.body);
    assert.equal((await statement(dealerA(), 'activations')).body.totals.flite.accounts, 1);
    // A closure stored before fLite was billed has no share of accounts: it reads as none.
    await common().collection('billingClosures').updateMany({}, { $unset: { 'activations.totals.flite': '', 'renewals.totals.flite': '' } });
    const old = await statement(dealerA(), 'activations');
    assert.deepEqual(old.body.totals.flite, { accounts: 0, monthlyCents: 0, amountCents: 0 });
  });

  it('reads the dealers of the accounts with a bound and refuses a data problem that exceeds it', async () => {
    const repository = createActivationsRepository(ctx.databases);
    assert.deepEqual((await repository.readFliteDealers(10)).map((id) => id.toHexString()).sort(), [hex(dealerA()), hex(dealerB())].sort());
    await assert.rejects(repository.readFliteDealers(1), /more than 1 fLite dealers/);
  });

  it('reads the accounts of a window after a position, one batch at a time', async () => {
    const repository = createActivationsRepository(ctx.databases);
    const window = { from: null, to: new Date('2099-01-01T00:00:00Z') };
    const first = await repository.readFliteAccounts(window, { kind: 'all' }, null, 2);
    const second = await repository.readFliteAccounts(window, { kind: 'all' }, first[1]!['_id'] as ObjectId, 100);
    assert.deepEqual([first.length, second.length], [2, 5]);
    assert.ok(first.every((entry) => !('password' in entry) && !('sessions' in entry)));
    assert.equal(await repository.countFliteDemo({ kind: 'all' }), 1);
  });

  it('works as before when the database of the accounts does not exist or is empty', async () => {
    await flite().deleteMany({});
    const reply = await summary(psa());
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.map((row: { activations: { flite: { accounts: number } } }) => row.activations.flite.accounts), []);
    const data = (await call(psa(), 'GET', '/activations/stats')).body.data;
    assert.deepEqual([data.totals.fliteAccounts, data.totals.fliteDemoExcluded], [0, 0]);
    await ctx.databases.flite().dropDatabase();
    assert.equal((await summary(psa())).status, 200);
  });
});
