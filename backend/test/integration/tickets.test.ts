import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The report of the sales paid with meal vouchers (step DOC10a): per supplier and denomination, exact to the cent, with the perimeter of the role. */
let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/tickets`;
const sid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const day = (text: string) => new Date(`2026-05-${text}Z`);
const Q = '?from=2026-05-01T00:00:00.000Z&to=2026-05-31T23:59:59.999Z';
const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];

const sale = (n: number, overrides: Document = {}): Document => ({
  _id: sid(n),
  userId: g().sa,
  companyId: c1,
  placeId: p1,
  receiptType: 'receipt',
  sType: false,
  fiscalState: '',
  date: day(`${String(10 + (n % 10)).padStart(2, '0')}T10:00:00.000`),
  finalTotalCheckout: 20,
  ticketsAmount: 0,
  tickets: [],
  ...overrides,
});
const sales = (): Document[] => [
  // 0.1 + 0.2 style amounts: the sum is exact to the cent.
  sale(1, { ticketsAmount: 0.3, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 0.1, quantity: 1 }, { id: 'sup-a', name: 'Edenred', amount: 0.1, quantity: 2 }] }),
  sale(2, { ticketsAmount: 15, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 5, quantity: 1 }, { id: 'sup-b', name: 'Pluxee', amount: 10, quantity: 1 }] }),
  sale(3, { ticketsAmount: 8, companyId: c2, placeId: p2, tickets: [{ id: 'sup-b', name: 'Pluxee', amount: 8, quantity: 1 }] }),
  sale(4, { ticketsAmount: 8, placeId: p3, tickets: [{ name: 'Day', amount: 8, quantity: 1 }, { name: 'Day', amount: 4, quantity: 'x' }, 'junk', { id: 'sup-a', name: 'Edenred', amount: NaN, quantity: 1 }] }),
  // Never counted.
  sale(5, { ticketsAmount: 50, fiscalState: 'canceled', tickets: [{ id: 'sup-a', name: 'Edenred', amount: 50, quantity: 1 }] }),
  sale(6, { ticketsAmount: 50, sType: true, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 50, quantity: 1 }] }),
  sale(7, { ticketsAmount: 50, receiptType: 'partitioned', tickets: [{ id: 'sup-a', name: 'Edenred', amount: 50, quantity: 1 }] }),
  sale(8, { ticketsAmount: 0, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 50, quantity: 1 }] }),
  sale(9, { date: new Date('2025-01-01T00:00:00.000Z'), ticketsAmount: 50, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 50, quantity: 1 }] }),
  // Paid with vouchers but not detailed.
  sale(10, { ticketsAmount: 6, tickets: [] }),
  sale(11, { ticketsAmount: 'abc', tickets: 'junk' }),
  // A refunded sale is counted; entries without a name, and without a supplier, are grouped apart.
  sale(12, { ticketsAmount: 6, fiscalState: 'refunded', tickets: [{ id: 'sup-d', amount: 2, quantity: 1 }, { id: 'sup-c', amount: 2, quantity: 1 }, { amount: 2, quantity: 1 }] }),
];

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
  await db().collection('sales').insertMany(sales());
  await db(1).collection('sales').insertOne(sale(20, { companyId: fixtureId('company', 3), placeId: fixtureId('place', 3), ticketsAmount: 99, tickets: [{ id: 'sup-a', name: 'Edenred', amount: 99, quantity: 1 }] }));
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});

describe('access', () => {
  it('follows documents.r, keeps the groups apart and is closed to a store key and a public API key', async () => {
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { documents: { r: false, w: true } } }) })).id;
    const key = await world.activate(g().ownPlaceId);
    for (const path of [`${base()}/summary${Q}`, `${base()}${Q}`]) {
      for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
        assert.equal((await call(actor, 'GET', path)).status, 200, path);
      }
      assert.equal((await call(blind, 'GET', path)).status, 403);
      assert.equal((await world.office.call('GET', path, undefined)).status, 401);
      assert.equal((await world.asStore(key.key, 'GET', path)).status, 403);
      assert.equal((await call(world.office.cluster.dealerB, 'GET', path)).status, 404);
      assert.equal((await call(g(1).sa, 'GET', path)).status, 404);
    }
    assert.equal((await call(g().sa, 'GET', `/groups/x/tickets${Q}`)).status, 404);
  });
});

describe('GET /v1/groups/{groupId}/tickets/summary', () => {
  it('groups by supplier and denomination exactly to the cent, counts the undetailed sales apart, and skips canceled, non fiscal, split and out of period sales', async () => {
    const reply = await call(g().sa, 'GET', `${base()}/summary${Q}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const { suppliers, total, undetailed } = reply.body.data;
    const byId = Object.fromEntries(suppliers.map((supplier: Document) => [supplier['supplierId'] ?? supplier['name'], supplier]));
    assert.equal(byId['sup-a'].quantity, 4);
    assert.equal(byId['sup-a'].faceValue, 5.3);
    assert.deepEqual(byId['sup-a'].cuts.map((cut: Document) => [cut['denomination'], cut['quantity'], cut['faceValue'], cut['salesCount']]), [[0.1, 3, 0.3, 1], [5, 1, 5, 1]]);
    assert.deepEqual([byId['sup-b'].quantity, byId['sup-b'].faceValue], [2, 18]);
    assert.deepEqual([total.salesCount, total.paid, total.quantity, total.faceValue], [6, 43.3, 10, 37.3]);
    assert.deepEqual(undetailed, { salesCount: 1, paid: 6 });
    assert.deepEqual([byId['Day'].supplierId, byId['Day'].faceValue], [null, 8], 'without a supplier id the entry is grouped by name');
  });

  it('narrows to a supplier with the same rule for quantities and amounts, and to the perimeter of the role', async () => {
    const one = (await call(g().sa, 'GET', `${base()}/summary${Q}&supplierId=sup-b`)).body.data;
    assert.deepEqual(one.suppliers.map((supplier: Document) => supplier['supplierId']), ['sup-b']);
    assert.equal(one.total.faceValue, 18);
    assert.equal(one.total.quantity, 2);
    const ca = (await call(g().ca, 'GET', `${base()}/summary${Q}`)).body.data;
    assert.equal(ca.suppliers.find((supplier: Document) => supplier['supplierId'] === 'sup-b').faceValue, 10);
    const pa = (await call(g().pa, 'GET', `${base()}/summary${Q}`)).body.data;
    assert.equal(pa.suppliers.length, 5, 'sup-a, sup-b, sup-c, sup-d and the entries without name and supplier');
    assert.equal(pa.suppliers.find((supplier: Document) => supplier['supplierId'] === 'sup-a').faceValue, 5.3);
    const placed = (await call(g().sa, 'GET', `${base()}/summary${Q}&placeId=${hex(p3)}`)).body.data;
    assert.equal(placed.total.salesCount, 1);
    assert.equal((await call(g().pa, 'GET', `${base()}/summary${Q}&placeId=${hex(p3)}`)).body.data.total.salesCount, 0);
    assert.equal((await call(g().sa, 'GET', `${base()}/summary${Q}&companyId=${hex(c2)}`)).body.data.total.salesCount, 1);
  });

  it('requires a period of at most one year and refuses unknown parameters and a bad supplier', async () => {
    for (const query of ['', '?from=2026-05-01T00:00:00.000Z', '?from=2024-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z', '?from=2026-05-02T00:00:00.000Z&to=2026-05-01T00:00:00.000Z', `${Q}&supplierId=a b`, `${Q}&x=1`, `${Q}&limit=5`]) {
      assert.equal((await call(g().sa, 'GET', `${base()}/summary${query}`)).status, 422, query);
    }
  });
});

describe('GET /v1/groups/{groupId}/tickets', () => {
  it('lists the sales paid with vouchers, newest first, with their paging, filters and perimeter', async () => {
    const all = await call(g().sa, 'GET', `${base()}${Q}&limit=100`);
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const rows = all.body.data as Document[];
    assert.equal(rows.length, 6);
    assert.equal(rows.find((row) => row['id'] === hex(sid(12)))!['fiscalState'], 'refunded');
    assert.ok(rows.every((row, index) => index === 0 || String(rows[index - 1]!['date']) >= String(row['date'])));
    const detailed = rows.find((row) => row['id'] === hex(sid(2)))!;
    assert.deepEqual([detailed['paid'], detailed['faceValue'], detailed['quantity'], detailed['detailed']], [15, 15, 2, true]);
    const undetailed = rows.find((row) => row['id'] === hex(sid(10)))!;
    assert.deepEqual([undetailed['paid'], undetailed['detailed'], undetailed['tickets']], [6, false, []]);
    const page = await call(g().sa, 'GET', `${base()}${Q}&limit=2`);
    assert.equal(page.body.data.length, 2);
    const next = await call(g().sa, 'GET', `${base()}${Q}&limit=2&cursor=${encodeURIComponent(page.body.page.next)}`);
    assert.equal(next.body.data.length, 2);
    const last = await call(g().sa, 'GET', `${base()}${Q}&limit=2&cursor=${encodeURIComponent(next.body.page.next)}`);
    assert.deepEqual([last.body.data.length, last.body.page.next], [2, null]);
    assert.equal((await call(g().sa, 'GET', `${base()}${Q}&supplierId=sup-b`)).body.data.length, 2);
    assert.equal((await call(g().pa, 'GET', `${base()}${Q}`)).body.data.length, 4);
    assert.equal((await call(g().ca, 'GET', `${base()}${Q}`)).body.data.length, 5);
    assert.equal((await call(g().sa, 'GET', `${base()}${Q}&cursor=bad`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base()}${Q}&limit=101`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base()}`)).status, 422);
  });
});
