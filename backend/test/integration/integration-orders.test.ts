import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The orders of the integrations for the backoffice (step OI): every behaviour goes through `/v1/groups/{groupId}/integration-orders`, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/integration-orders`;
const orders = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('integration_orders');
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0d${n.toString(16).padStart(22, '0')}`);
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const nums = (...numbers: number[]) => numbers.map((n) => hex(oid(n)));
const okay = (reply: Awaited<ReturnType<typeof call>>) => assert.equal(reply.status, 200, JSON.stringify(reply.body));
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });

const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const SECRETS = ['SECRET-RAW', 'SECRET-KEY'];
const day = (n: number, hour = 12) => new Date(Date.UTC(2026, 11, n, hour));

/** An order as the legacy `ms-integration-service` writes it, with the request of the provider that must never be shown. */
function order(n: number, overrides: Document = {}): Document {
  return {
    _id: oid(n),
    placeId: p1,
    provider: 'deliveroo',
    reference: `REF-${n}`,
    deliveryDate: day(n, 20),
    deliveryType: 'delivery',
    customer: { _id: 'cust-1', fidelity: { code: 'FC9' }, name: 'Mario Rossi', telephone: '+39 333 1', email: 'mario@example.test', address: 'Via Roma 1' },
    note: 'Senza cipolla',
    prepaid: true,
    discountValue: 2,
    products: [{ _id: oid(900), price: 10, qt: 2, variants: [{ _id: oid(901), price: 1.5, type: 'p', qt: 0 }, { _id: oid(902), price: -1, type: 'm', qt: 1 }] }],
    payments: [{ id: 'pay1', date: day(n), channel: 'web', type: 'card', amount: 21, products: [{ qt: 1, name: 'x', price: 1 }], metadata: { tip: 1 } }],
    insertDate: day(n),
    requestRaw: { secret: 'SECRET-RAW' },
    ...overrides,
  };
}

const strip = (document: Document): Document => Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined));
const docs = (): Document[] => [
  order(1),
  order(2, { received: true, tableId: 'T7', provider: 'flood', insertDate: day(2), floodCloud: { key: 'SECRET-KEY', storeOrderId: 'mine', receivedAt: day(3), outcome: 'applied', reason: 'ok' }, updateDate: day(4) }),
  order(3, { canceled: true, received: true, placeId: p2, insertDate: day(3) }),
  order(4, { placeId: hex(p1), provider: 'glovo', tableId: '', insertDate: day(4), customer: 'junk', products: 'junk', payments: 'junk', discountValue: 'x', prepaid: 'yes' }),
  order(5, { insertDate: 'not a date', deliveryDate: 'x', provider: 5, reference: 7, customer: { name: 5, address: { street: 'x' } }, products: [{ _id: 'nothex', price: 'x', qt: 1, variants: ['junk', { type: 'z' }] }, 'junk'], payments: [null, { amount: '5', date: {}, products: 'x', metadata: 'x' }], floodCloud: 'x', updateDate: 'x' }),
  { ...order(6), _id: 'text-id' },
];
const seed = async () => {
  await orders().deleteMany({});
  await orders(1).deleteMany({});
  await orders().insertMany(docs().map(strip));
  await orders(1).insertOne(strip(order(20, { placeId: p3, reference: 'OTHER-GROUP' })));
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
  const products = ctx.databases.group(g().groupId, 'cluster0').collection('products');
  await products.deleteMany({ _id: { $in: [oid(900), oid(901), oid(902)] } });
  await products.insertMany([
    { _id: oid(900), name: { it: 'Pizza', en: 'Pizza EN' }, secret: 'SECRET-KEY' },
    { _id: oid(901), name: { en: 'Extra cheese' } },
    { _id: oid(902), name: 5 },
  ]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(seed);

const userOf = async (role: 'CA' | 'PA', scope: Document, modules: Record<string, Document> = { places: { r: true, w: false } }) =>
  (await addUser(ctx, world.office, { role, ...scope, permissions: legacyPermissions({ status: false, modules }) })).id;
const companyOf = async (placeId: ObjectId): Promise<ObjectId> => (await ctx.databases.common().collection('places').findOne({ _id: placeId }))!['companyId'] as ObjectId;

describe('integration orders: access', () => {
  it('lets PSA, dealer, SA, CA and PA read, keeps the groups apart and refuses the anonymous, a public key and the other dealer', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      for (const path of [base(), `${base()}/${hex(oid(1))}`]) {
        assert.ok([200, 404].includes((await call(actor, 'GET', path)).status), path);
      }
    }
    assert.equal((await world.office.call('GET', base(), undefined)).status, 401);
    assert.equal((await world.office.call('GET', base(), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      for (const path of [base(), `${base()}/${hex(oid(1))}`]) {
        assert.equal(failure(await call(actor, 'GET', path)).status, 404, path);
      }
    }
    assert.equal(failure(await call(g().sa, 'GET', '/groups/x/integration-orders')).status, 404);
  });

  it('refuses an employee, a user whose matrix lacks the permission, and is closed to a store key', async () => {
    const employee = (await addUser(ctx, world.office, { role: 'E', placeId: p1, placesId: [p1], permissions: legacyPermissions({ status: false, modules: { places: { r: true, w: true } } }) })).id;
    await assert.rejects(world.as.tokenOf(employee), /answered 401/);
    const blind = await userOf('CA', { companyId: await companyOf(p1) }, { places: { r: false, w: false }, documents: { r: true, w: true } });
    for (const path of [base(), `${base()}/${hex(oid(1))}`]) {
      assert.deepEqual(failure(await call(blind, 'GET', path)), { status: 403, code: 'FORBIDDEN', details: undefined }, path);
    }
    const key = await world.activate(p1);
    for (const path of [base(), `${base()}/${hex(oid(1))}`]) {
      assert.equal((await world.asStore(key.key, 'GET', path)).status, 403, path);
    }
    assert.equal((await world.office.call('GET', '/../public/v1/integration-orders', key.key)).status >= 400, true);
  });
});

describe('integration orders: list', () => {
  it('lists the newest first with the names of the places, the declared total and a tolerant read of the legacy documents', async () => {
    const reply = await call(g().sa, 'GET', base());
    okay(reply);
    assert.deepEqual(ids(reply), nums(4, 3, 2, 1, 5), 'a document with no date sorts last, one with a text id is never read');
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    const [four, three, two, one, five] = reply.body.data;
    assert.equal(typeof one.placeName, 'string');
    assert.deepEqual(one, {
      id: hex(oid(1)),
      placeId: hex(p1),
      placeName: one.placeName,
      provider: 'deliveroo',
      reference: 'REF-1',
      type: 'delivery',
      tableId: null,
      status: 'new',
      insertedAt: '2026-12-01T12:00:00.000Z',
      deliveryDate: '2026-12-01T20:00:00.000Z',
      customerName: 'Mario Rossi',
      prepaid: true,
      itemsCount: 1,
      total: 20,
    });
    assert.deepEqual([two.type, two.tableId, two.status, two.provider], ['table', 'T7', 'received', 'flood']);
    assert.deepEqual([three.status, three.placeId], ['canceled', hex(p2)]);
    assert.notEqual(three.placeName, one.placeName);
    assert.deepEqual(four, { id: hex(oid(4)), placeId: hex(p1), placeName: one.placeName, provider: 'glovo', reference: 'REF-4', type: 'delivery', tableId: null, status: 'new', insertedAt: '2026-12-04T12:00:00.000Z', deliveryDate: '2026-12-04T20:00:00.000Z', customerName: null, prepaid: false, itemsCount: 0, total: null });
    assert.deepEqual(five, { id: hex(oid(5)), placeId: hex(p1), placeName: one.placeName, provider: null, reference: null, type: 'delivery', tableId: null, status: 'new', insertedAt: null, deliveryDate: null, customerName: null, prepaid: true, itemsCount: 1, total: null });
    const text = JSON.stringify(reply.body);
    for (const secret of [...SECRETS, 'mario@example.test', '+39 333 1', 'Via Roma', 'Senza cipolla', 'FC9']) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.equal(reply.headers.get('cache-control'), 'no-store');
  });

  it('computes the total from the projected lines: variants, discount and the rounding', async () => {
    const reply = await call(g().sa, 'GET', `${base()}?provider=deliveroo&placeId=${hex(p1)}`);
    okay(reply);
    // 10 x 2 = 20, extra 1.5 x 2 (the quantity of the product), removal -1 x 1: 20 + 3 - 1 = 22, less the discount of 2.
    assert.equal(reply.body.data[0].total, 20);
  });

  it('pages with a cursor in both directions without repeating or skipping an order', async () => {
    for (const sort of ['-date', 'date']) {
      const found: string[] = [];
      let next: string | null = null;
      do {
        const reply = await call(g().sa, 'GET', `${base()}?sort=${sort}&limit=2${next === null ? '' : `&cursor=${next}`}`);
        okay(reply);
        found.push(...ids(reply));
        next = reply.body.page.next;
      } while (next !== null);
      assert.deepEqual(found, sort === '-date' ? nums(4, 3, 2, 1, 5) : nums(5, 1, 2, 3, 4), sort);
    }
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?cursor=abc`)), { status: 422, code: 'VALIDATION_ERROR', details: [{ field: 'cursor', issue: 'format' }] });
    const first = await call(g().sa, 'GET', `${base()}?limit=1`);
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?sort=date&cursor=${first.body.page.next}`)).details, [{ field: 'cursor', issue: 'format' }]);
  });

  it('filters by place, company, provider, state, kind and period, always inside the group', async () => {
    const list = async (query: string) => ids(await call(g().sa, 'GET', `${base()}?${query}`));
    assert.deepEqual(await list(`placeId=${hex(p2)}`), nums(3));
    assert.deepEqual(await list(`placeId=${hex(p1)}`), nums(4, 2, 1, 5));
    assert.deepEqual(await list(`companyId=${hex(await companyOf(p2))}`), nums(3));
    assert.deepEqual(await list(`companyId=${hex(await companyOf(p1))}`), nums(4, 2, 1, 5));
    assert.deepEqual(await list(`companyId=${hex(new ObjectId())}`), []);
    assert.deepEqual(await list(`placeId=${hex(p3)}`), [], 'a place of another group');
    assert.deepEqual(await list('provider=glovo'), nums(4));
    assert.deepEqual(await list('status=canceled'), nums(3));
    assert.deepEqual(await list('status=received'), nums(2));
    assert.deepEqual(await list('status=new'), nums(4, 1, 5));
    assert.deepEqual(await list('type=table'), nums(2));
    assert.deepEqual(await list('type=delivery'), nums(4, 3, 1, 5));
    assert.deepEqual(await list('from=2026-12-02T12:00:00Z&to=2026-12-03T12:00:00Z'), nums(3, 2), 'both ends are included');
    assert.deepEqual(await list('from=2026-12-04T00:00:00Z'), nums(4));
    assert.deepEqual(await list('to=2026-12-01T12:00:00Z'), nums(1));
    assert.deepEqual(await list('status=new&type=delivery&provider=deliveroo'), nums(1));
  });

  it('refuses unknown parameters, operators and malformed values with 422', async () => {
    const refused = async (query: string, ...details: Array<[string, string]>) => assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?${query}`)), { ...issues(...details), details: issues(...details).details }, query);
    await refused('foo=1', ['foo', 'unknown']);
    await refused('q=x', ['q', 'unknown']);
    await refused('limit=0', ['limit', 'minimum']);
    await refused('limit=101', ['limit', 'maximum']);
    await refused('sort=name', ['sort', 'enum']);
    await refused('status=open', ['status', 'enum']);
    await refused('type=x', ['type', 'enum']);
    await refused('provider=Bad%20One', ['provider', 'pattern']);
    await refused('placeId=zz', ['placeId', 'format']);
    await refused('companyId=zz', ['companyId', 'format']);
    await refused('from=yesterday', ['from', 'format']);
    await refused('from=2026-12-05T00:00:00Z&to=2026-12-01T00:00:00Z', ['to', 'incorrect']);
    await refused('provider[$ne]=x', ['(key)', 'unknown']);
    await refused('placeId[$gt]=x', ['(key)', 'unknown']);
  });
});

describe('integration orders: perimeter', () => {
  it('limits a company administrator to the places of his companies and a place administrator to his places, with the same 404 as for a missing order', async () => {
    const [c1, c2] = [await companyOf(p1), await companyOf(p2)];
    const ca = await userOf('CA', { companyId: c1, companiesId: [c1] });
    const pa = await userOf('PA', { companyId: c2, placeId: p2, placesId: [p2] });
    assert.deepEqual(ids(await call(ca, 'GET', base())), nums(4, 2, 1, 5));
    assert.deepEqual(ids(await call(pa, 'GET', base())), nums(3));
    assert.deepEqual(ids(await call(ca, 'GET', `${base()}?placeId=${hex(p2)}`)), []);
    assert.deepEqual(ids(await call(ca, 'GET', `${base()}?companyId=${hex(c2)}`)), []);
    assert.deepEqual(ids(await call(pa, 'GET', `${base()}?placeId=${hex(p1)}`)), []);
    assert.equal((await call(ca, 'GET', `${base()}/${hex(oid(1))}`)).status, 200);
    assert.equal((await call(pa, 'GET', `${base()}/${hex(oid(3))}`)).status, 200);
    const outside = failure(await call(ca, 'GET', `${base()}/${hex(oid(3))}`));
    const missing = failure(await call(ca, 'GET', `${base()}/${hex(oid(999))}`));
    assert.deepEqual(outside, missing);
    assert.equal(outside.status, 404);
    assert.equal(failure(await call(pa, 'GET', `${base()}/${hex(oid(1))}`)).status, 404);
  });
});

describe('integration orders: detail', () => {
  it('shows the order with its customer, lines named from the catalog, payments and what the store did, and never the request of the provider', async () => {
    const reply = await call(g().sa, 'GET', `${base()}/${hex(oid(2))}`);
    okay(reply);
    const one = (await call(g().sa, 'GET', `${base()}/${hex(oid(1))}`)).body.data;
    assert.deepEqual(one.customer, { id: 'cust-1', name: 'Mario Rossi', telephone: '+39 333 1', email: 'mario@example.test', address: 'Via Roma 1', fidelityCode: 'FC9' });
    assert.deepEqual(one.products, [
      {
        productId: hex(oid(900)),
        name: 'Pizza',
        price: 10,
        quantity: 2,
        variants: [
          { productId: hex(oid(901)), name: 'Extra cheese', price: 1.5, quantity: 0, type: 'p' },
          { productId: hex(oid(902)), name: null, price: -1, quantity: 1, type: 'm' },
        ],
      },
    ]);
    assert.deepEqual([one.note, one.discountValue, one.gross, one.total, one.paid, one.deliveryType, one.storeOrderId], ['Senza cipolla', 2, 22, 20, 21, 'delivery', null]);
    assert.deepEqual(one.payments, [{ amount: 21, type: 'card', channel: 'web', date: '2026-12-01T12:00:00.000Z' }]);
    assert.deepEqual([one.receivedAt, one.outcome, one.reason, one.updatedAt], [null, null, null, null]);
    const two = reply.body.data;
    assert.deepEqual([two.storeOrderId, two.receivedAt, two.outcome, two.reason, two.updatedAt, two.status], ['mine', '2026-12-03T12:00:00.000Z', 'applied', 'ok', '2026-12-04T12:00:00.000Z', 'received']);
    const text = JSON.stringify([one, two]);
    for (const secret of [...SECRETS, 'requestRaw']) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.ok(!Object.keys(one).some((key) => ['requestRaw', 'floodCloud', 'key'].includes(key)));
  });

  it('reads tolerantly an order with the wrong types and shows the language of the user for the names', async () => {
    const junk = (await call(g().sa, 'GET', `${base()}/${hex(oid(5))}`)).body.data;
    assert.deepEqual([junk.customer, junk.products, junk.payments, junk.discountValue, junk.gross, junk.total, junk.paid, junk.storeOrderId, junk.updatedAt], [{ id: null, name: null, telephone: null, email: null, address: null, fidelityCode: null }, [{ productId: null, name: null, price: null, quantity: 1, variants: [{ productId: null, name: null, price: null, quantity: null, type: null }, { productId: null, name: null, price: null, quantity: null, type: null }] }, { productId: null, name: null, price: null, quantity: null, variants: [] }], [{ amount: null, type: null, channel: null, date: null }, { amount: null, type: null, channel: null, date: null }], 2, null, null, 0, null, null]);
    const four = (await call(g().sa, 'GET', `${base()}/${hex(oid(4))}`)).body.data;
    assert.deepEqual([four.customer, four.products, four.payments, four.gross], [null, [], [], null]);
    const en = (await addUser(ctx, world.office, { settings: { language: 'en', hiddenInStats: false }, permissions: legacyPermissions({ status: false, modules: { places: { r: true, w: false } } }) })).id;
    const english = (await call(en, 'GET', `${base()}/${hex(oid(1))}`)).body.data;
    assert.equal(english.products[0].name, 'Pizza EN');
  });

  it('caps the lines, the variants and the payments, and the note', async () => {
    const many = Array.from({ length: 205 }, (_, n) => ({ _id: new ObjectId(), price: 1, qt: 1, variants: n === 0 ? Array.from({ length: 55 }, () => ({ _id: new ObjectId(), price: 1, type: 'p', qt: 1 })) : [] }));
    await orders().insertOne({ ...strip(order(30)), products: many, payments: Array.from({ length: 25 }, () => ({ amount: 1 })), note: 'n'.repeat(2500) });
    const detail = (await call(g().sa, 'GET', `${base()}/${hex(oid(30))}`)).body.data;
    assert.deepEqual([detail.products.length, detail.products[0].variants.length, detail.payments.length, detail.note.length, detail.itemsCount], [200, 50, 20, 2000, 200]);
  });

  it('shows no place name for an order without a place, of an unknown place and of a place with a name that is not text', async () => {
    const unnamed = new ObjectId();
    const places = ctx.databases.common().collection('places');
    await places.insertOne({ _id: unnamed, groupId: g().groupId, companyId: await companyOf(p1), name: 5 });
    try {
      await orders().insertMany([
        strip(order(31, { placeId: undefined, insertDate: day(20) })),
        strip(order(32, { placeId: new ObjectId(), insertDate: day(21) })),
        strip(order(33, { placeId: unnamed, insertDate: day(22) })),
      ]);
      const reply = await call(g().sa, 'GET', `${base()}?limit=3`);
      okay(reply);
      assert.deepEqual(reply.body.data.map((row: Document) => [row.id, row.placeName]), [[hex(oid(33)), null], [hex(oid(32)), null], [hex(oid(31)), null]]);
      const detail = (await call(g().sa, 'GET', `${base()}/${hex(oid(31))}`)).body.data;
      assert.deepEqual([detail.placeId, detail.placeName], [null, null]);
    } finally {
      await places.deleteOne({ _id: unnamed });
    }
  });

  it('shows no amount paid, never a zero, when the payments do not add up to a finite number', async () => {
    await orders().insertOne({ ...strip(order(34)), payments: [{ amount: 1e308 }, { amount: 1e308 }] });
    const detail = (await call(g().sa, 'GET', `${base()}/${hex(oid(34))}`)).body.data;
    assert.equal(detail.paid, null);
    assert.equal((await call(g().sa, 'GET', `${base()}/${hex(oid(1))}`)).body.data.paid, 21);
  });

  it('answers 404 for a missing order, another group, a non-ObjectId id and refuses a malformed id and a query', async () => {
    assert.equal(failure(await call(g().sa, 'GET', `${base()}/${hex(oid(999))}`)).status, 404);
    assert.equal(failure(await call(g().sa, 'GET', `${base()}/${hex(oid(20))}`)).status, 404, 'an order of another group');
    assert.equal(failure(await call(g(1).sa, 'GET', `${base(1)}/${hex(oid(1))}`)).status, 404);
    assert.equal(failure(await call(g().sa, 'GET', `${base()}/text-id`)).status, 422);
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(oid(1))}?x=1`)), issues(['x', 'unknown']));
  });
});
