import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The state of the tables for the server of a point of sale (step TV3): every behaviour goes through `/v1/store-context/table-states` with a store key, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const rooms = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('rooms');
const PATH = '/store-context/table-states';
const TABLE = 'tab1abcdefghijklmnopqrstuv';
const SAVED = 1_764_844_800_000;
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const put = (tableId: string, body: unknown, key = store.key) => send('PUT', `${PATH}/${tableId}`, body, key);
const get = (query = '', key = store.key) => send('GET', `${PATH}${query}`, undefined, key);
const del = (tableId: string, key = store.key) => send('DELETE', `${PATH}/${tableId}`, undefined, key);
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0c${n.toString(16).padStart(22, '0')}`);
const tableOf = (n: number) => `t${String(n).padStart(3, '0')}abcdefghijklmnopqrst`;

/** A line of a bill as the point of sale holds it: the state of the line and the whole catalog entry, which the cloud must not keep. */
function line(code: string, extra: Document = {}): Document {
  return {
    _id: hex(new ObjectId()),
    code,
    name: { it: 'Pizza' },
    shortName: 'Pz',
    type: 'product',
    departmentId: 'dep-1',
    price: { price: 10, taxed: 12.2, discount: 0, tax: 22, taxData: { id: 'tax-001', value: 22 } },
    qt: 2,
    timestampId: `l-${code}`,
    exit: 1,
    sent: null,
    prices: { list1: { price: 10 } },
    availability: { pos: true },
    categories: ['cat-1'],
    printStations: ['ps-1'],
    bundleProducts: [{ _id: 'x' }],
    description: { it: 'CATALOG-DESCRIPTION' },
    selectedVariants: { plus: [{ _id: hex(new ObjectId()), name: { it: 'Extra' }, qt: 1, price: { taxed: 1 }, variants: ['CATALOG'], sent: true }], minus: [], info: [{ name: { it: 'Ben cotta' }, description: 'CATALOG' }], other: 'kept' },
    modularBundleSelected: { products: [{ _id: hex(new ObjectId()), name: { it: 'Primo' }, qt: 1, bundleProducts: ['CATALOG'] }] },
    ...extra,
  };
}

/** A bill as the point of sale holds it, with the `device` (credentials of providers included) and every field the cloud must drop. */
function checkout(tableId = TABLE, extra: Document = {}): Document {
  return {
    userId: hex(new ObjectId()),
    customer: { _id: hex(new ObjectId()), name: 'Mario', surname: 'Rossi', email: ['mario@example.test'], fidelities: [{ code: 'FC1', points: 5, history: ['SECRET'] }], cGroup: { _id: 'g1', name: 'VIP', priceListId: 'list-2', discountPercentage: 5, secret: 'SECRET' }, fattura_elettronica: { pec: 'p@example.test', codice_destinatario: 'ABC1234', other: 'SECRET' }, birthDate: '1970-01-01', account: { password: 'SECRET-PASSWORD' }, tokens: ['SECRET-TOKEN'], services: [1], associatedCompany: { x: 1 } },
    customerType: 1,
    products: [line('PZ'), line('BV', { sent: false })],
    refund: [],
    returnedGoods: [line('RG')],
    returnedGoodsValue: { totalNoTax: 0, taxValue: 0, priceTaxed: 0 },
    payments: [],
    transactions: [],
    metadata: {},
    delivery: {},
    hotel: { roomId: null },
    eReceipt: { status: false, email: '' },
    fidelityCard: { code: null, rule: null, card: null, points: null },
    finalTotalCheckout: 24.4,
    savedTimestamp: SAVED,
    table: { status: 'BUSY', subtables: [], originalTable: { id: tableId, roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 } },
    device: { settings: { name: 'POS-1' }, integrations: { provider: { apiKey: 'SECRET-DEVICE-KEY' } } },
    tableFromParent: { x: 1 },
    localSavedTimestamp: 7,
    unknownKey: 'dropped',
    ...extra,
  };
}

const body = (checkoutValue: Document = checkout(), savedAt = SAVED): Document => ({ savedAt, checkout: checkoutValue });
const deep = (levels: number): unknown => (levels === 0 ? 1 : { n: deep(levels - 1) });
/** A legacy bill, written by the `sync-status`: with the catalog in every line, a `device`, no `floodCloud` and the ids as the legacy has them. */
const legacy = (tableId: string, extra: Document = {}, placeId: ObjectId | string = own()): Document => ({
  _id: new ObjectId(),
  companyId: new ObjectId(),
  placeId,
  ...checkout(tableId),
  ...extra,
});
const stored = async (tableId = TABLE, index = 0): Promise<Document[]> => rooms(index).find({ 'table.originalTable.id': tableId }).toArray();
const issues = (reply: Awaited<ReturnType<typeof put>>): Array<[string, string]> => reply.body.error.details.map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE: '60' } });
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([rooms(0).deleteMany({}), rooms(1).deleteMany({})]);
});

describe('the write of a bill', () => {
  it('keeps the timestampId of the bill as its id for the QR codes when it is canonical, and saves the bill without one otherwise (it is not refused)', async () => {
    let savedAt = SAVED;
    const billIdOf = async (timestampId: unknown): Promise<unknown> => {
      savedAt += 1000;
      const reply = await put(TABLE, body({ ...checkout(), timestampId }, savedAt));
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      return ((await stored())[0]!['floodCloud'] as Document)['billId'];
    };
    assert.equal(await billIdOf('1700000000000-a_B'), '1700000000000-a_B');
    assert.equal(await billIdOf('has space'), null);
    assert.equal(await billIdOf('x'.repeat(65)), null);
  });

  it('saves the bill reduced to what the cloud keeps, in the shape of the legacy, with the ids of the key', async () => {
    const created = await put(TABLE, body());
    assert.deepEqual([created.status, created.body], [200, { data: { status: 'saved' } }]);
    const [doc, ...rest] = await stored();
    assert.equal(rest.length, 0);
    assert.ok(doc!['_id'] instanceof ObjectId && doc!['companyId'] instanceof ObjectId && doc!['placeId'] instanceof ObjectId);
    assert.deepEqual([doc!['companyId'], doc!['placeId']], [new ObjectId(store.companyId), own()], 'the company and the point of sale come from the key');
    assert.deepEqual(doc!['floodCloud'], { v: 1, key: `${hex(own())}|${TABLE}`, savedAt: SAVED, storeKeyId: new ObjectId(store.keyId), billId: null, rev: 1 });
    for (const dropped of ['device', 'tableFromParent', 'localSavedTimestamp', 'unknownKey']) {
      assert.equal(dropped in doc!, false, dropped);
    }
    assert.equal(JSON.stringify(doc).includes('SECRET'), false, 'no credential, no secret of the customer, nothing of the catalog');
    assert.equal(JSON.stringify(doc).includes('CATALOG'), false);
    // The blocks that are empty stay, `null` stays, a key that is there stays.
    assert.deepEqual([doc!['payments'], doc!['transactions'], doc!['metadata'], doc!['delivery'], doc!['hotel'], doc!['fidelityCard'], doc!['refund'], doc!['customer']['fidelities']], [[], [], {}, {}, { roomId: null }, { code: null, rule: null, card: null, points: null }, [], [{ code: 'FC1', points: 5 }]]);
    assert.deepEqual(doc!['table'], checkout()['table'] && { status: 'BUSY', subtables: [], originalTable: { id: TABLE, roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 } });
    assert.deepEqual([doc!['finalTotalCheckout'], doc!['savedTimestamp'], doc!['customerType']], [24.4, SAVED, 1]);
    // The lines keep their state (`sent: null` is not a missing `sent`) and lose the catalog.
    const [pizza, beer] = doc!['products'] as Document[];
    assert.deepEqual(Object.keys(pizza!).sort(), ['_id', 'code', 'departmentId', 'exit', 'modularBundleSelected', 'name', 'price', 'qt', 'selectedVariants', 'sent', 'shortName', 'timestampId', 'type']);
    assert.deepEqual([pizza!['sent'], beer!['sent'], pizza!['price'].taxData], [null, false, { id: 'tax-001', value: 22 }]);
    assert.deepEqual(Object.keys(pizza!['selectedVariants']).sort(), ['info', 'minus', 'plus']);
    assert.deepEqual(Object.keys(pizza!['modularBundleSelected']), ['products'], 'a container keeps its lists only');
    assert.deepEqual(Object.keys(pizza!['selectedVariants'].plus[0]).sort(), ['_id', 'name', 'price', 'qt', 'sent']);
    assert.deepEqual(Object.keys(pizza!['selectedVariants'].info[0]), ['name']);
    assert.deepEqual(Object.keys(pizza!['modularBundleSelected'].products[0]).sort(), ['_id', 'name', 'qt']);
    assert.deepEqual(Object.keys((doc!['returnedGoods'] as Document[])[0]!).includes('prices'), false);
    // The customer: only what the point of sale reads.
    assert.deepEqual(Object.keys(doc!['customer']).sort(), ['_id', 'cGroup', 'email', 'fattura_elettronica', 'fidelities', 'name', 'surname']);
    assert.deepEqual([doc!['customer']['cGroup'], doc!['customer']['fattura_elettronica']], [{ _id: 'g1', name: 'VIP', priceListId: 'list-2', discountPercentage: 5 }, { pec: 'p@example.test', codice_destinatario: 'ABC1234' }]);
    assert.equal(world.office.activity.entries.some((entry) => /tableState/.test(entry.action)), false, 'a write of the till is not an event of the log');
  });

  it('replaces the bill of a table only with a newer one, and keeps its id', async () => {
    await put(TABLE, body(checkout(TABLE, { finalTotalCheckout: 1 }), SAVED));
    const first = (await stored())[0]!;
    for (const savedAt of [SAVED, SAVED - 1]) {
      const stale = await put(TABLE, body(checkout(TABLE, { finalTotalCheckout: 2 }), savedAt));
      assert.deepEqual([stale.status, stale.body], [200, { data: { status: 'stale' } }]);
    }
    assert.equal((await stored())[0]!['finalTotalCheckout'], 1, 'a stale write changes nothing');
    const newer = await put(TABLE, body(checkout(TABLE, { finalTotalCheckout: 3 }), SAVED + 1));
    assert.deepEqual(newer.body, { data: { status: 'saved' } });
    const after = await stored();
    assert.deepEqual([after.length, after[0]!['_id'], after[0]!['finalTotalCheckout'], after[0]!['floodCloud'].savedAt], [1, first['_id'], 3, SAVED + 1]);
    // Two tables are two bills; the same table of another point of sale or group is another bill.
    await put(`${TABLE}-1`, body(checkout(`${TABLE}-1`)));
    assert.equal(await rooms().countDocuments(), 2);
    assert.deepEqual((await put(TABLE, body(), other.key)).body, { data: { status: 'saved' } });
    assert.deepEqual([await rooms(0).countDocuments(), await rooms(1).countDocuments()], [2, 1]);
  });

  it('accepts a bill saved a few minutes ahead of the clock and refuses one saved too far ahead', async () => {
    assert.equal((await put(TABLE, body(checkout(), Date.now() + 4 * 60_000))).status, 200);
    const future = await put(TABLE, body(checkout(), Date.now() + 6 * 60_000));
    assert.deepEqual([future.status, issues(future)], [422, [['savedAt', 'maximum']]]);
    assert.equal(await rooms().countDocuments(), 1);
  });

  it('deletes the bills of the legacy of the same table in the same write, and only those', async () => {
    const mine = legacy(TABLE);
    const text = legacy(TABLE, {}, hex(own()));
    const subtable = legacy(`${TABLE}-1`);
    const elsewhere = legacy(TABLE, {}, new ObjectId());
    const group1 = { ...legacy(TABLE, {}, world.group(1).ownPlaceId) };
    await rooms().insertMany([mine, text, subtable, elsewhere]);
    await rooms(1).insertOne(group1);
    assert.deepEqual((await put(TABLE, body())).body, { data: { status: 'saved' } });
    const left = await rooms().find({}).toArray();
    assert.deepEqual(left.map((doc) => [doc['table'].originalTable.id, 'floodCloud' in doc, doc['placeId'] instanceof ObjectId ? hex(doc['placeId']) : doc['placeId']]).sort(), [[TABLE, false, hex(elsewhere['placeId'] as ObjectId)], [TABLE, true, hex(own())], [`${TABLE}-1`, false, hex(own())]].sort());
    assert.equal(await rooms(1).countDocuments(), 1, 'the bills of another group are never touched');
    // A stale write deletes nothing of the legacy.
    await rooms().insertOne(legacy(TABLE));
    assert.equal((await put(TABLE, body(checkout(), SAVED))).body.data.status, 'stale');
    assert.equal(await rooms().countDocuments({ 'table.originalTable.id': TABLE, floodCloud: { $exists: false } }), 2);
  });

  it('deletes the bills of the legacy whose `floodCloud` is null or empty or has no text key, and leaves the ones of another point of sale, also with the point of sale as text', async () => {
    const mine = [legacy(TABLE, { floodCloud: null }), legacy(TABLE, { floodCloud: {} }), legacy(TABLE, { floodCloud: { key: null } }), legacy(TABLE, { floodCloud: { v: 1 } }, hex(own()))];
    const others = [legacy(TABLE, {}, hex(new ObjectId())), legacy(TABLE, {}, new ObjectId())];
    await rooms().insertMany([...mine, ...others]);
    assert.deepEqual((await put(TABLE, body())).body, { data: { status: 'saved' } });
    const left = await rooms().find({}).toArray();
    assert.equal(left.length, 3);
    assert.equal(left.filter((doc) => doc['floodCloud']?.key === `${hex(own())}|${TABLE}`).length, 1);
    assert.deepEqual(new Set(left.map((doc) => String(doc['_id']))).has(String(others[0]!['_id'])), true);
    assert.deepEqual(new Set(left.map((doc) => String(doc['_id']))).has(String(others[1]!['_id'])), true);
    // The deletion of the table leaves the bills of the other points of sale as well.
    assert.equal((await del(TABLE)).status, 204);
    assert.deepEqual((await rooms().find({}).toArray()).map((doc) => doc['_id']).sort(), others.map((doc) => doc['_id']).sort());
  });

  it('refuses a new table beyond 200 bills with a 409 and always updates a table that is there, new or of the legacy', async () => {
    await rooms().insertMany(Array.from({ length: 199 }, (_, n) => legacy(tableOf(n))));
    assert.equal((await put(TABLE, body())).status, 200, 'the 200th');
    const full = await put(tableOf(500), body(checkout(tableOf(500))));
    assert.deepEqual([full.status, full.body.error.code, full.body.error.details], [409, 'CONFLICT', [{ field: 'tableId', issue: 'tableStatesLimit' }]]);
    assert.equal(await rooms().countDocuments(), 200);
    assert.equal((await put(TABLE, body(checkout(), SAVED + 1))).body.data.status, 'saved', 'a table that is there is always updated');
    assert.equal((await put(tableOf(3), body(checkout(tableOf(3))))).body.data.status, 'saved', 'a table of the legacy is replaced, so it is not a new one');
    assert.equal(await rooms().countDocuments(), 200);
    assert.equal(await rooms().countDocuments({ 'table.originalTable.id': tableOf(3) }), 1);
    assert.equal((await put(tableOf(500), body(checkout(tableOf(500))), other.key)).status, 200, 'the ceiling is of the point of sale');
  });

  it('keeps one bill per table when the same table is written at the same time', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, (_, n) => put(TABLE, body(checkout(), SAVED + n))));
    assert.ok(replies.every((reply) => reply.status === 200), JSON.stringify(replies.map((reply) => reply.body)));
    const docs = await stored();
    assert.equal(docs.length, 1);
    assert.equal(docs[0]!['floodCloud'].savedAt, SAVED + 5, 'the newest write wins whatever the order');
  });
});

describe('the recovery of the bills', () => {
  it('returns the bills of the point of sale of the key, 20 a page, in the order of their ids, with the bills of the legacy, reduced and without the fields of the server', async () => {
    const day = (n: number) => ({ _id: oid(n) });
    await rooms().insertMany(Array.from({ length: 41 }, (_, n) => legacy(tableOf(n), day(n + 1), n % 2 === 0 ? own() : hex(own()))));
    await rooms().insertMany([
      { ...legacy(tableOf(100), { _id: 'text-id' }) },
      { ...legacy(tableOf(101), day(900)), table: { originalTable: { id: 'Bad Id!' } } },
      { ...legacy(tableOf(102), day(901)), table: { status: 'x' } },
      legacy(tableOf(103), day(902), new ObjectId()),
    ]);
    await rooms(1).insertOne(legacy(tableOf(104), day(903), world.group(1).ownPlaceId));
    const first = await get();
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual([first.body.data.length, first.body.page.limit, typeof first.body.page.next], [20, 20, 'string']);
    const second = await get(`?cursor=${first.body.page.next}`);
    const third = await get(`?cursor=${second.body.page.next}`);
    assert.deepEqual([second.body.data.length, third.body.data.length, third.body.page], [20, 1, { limit: 20, next: null }], 'the bills that cannot be returned are skipped');
    const all = [...first.body.data, ...second.body.data, ...third.body.data];
    assert.deepEqual(all.map((item: { tableId: string }) => item.tableId), Array.from({ length: 41 }, (_, n) => tableOf(n)));
    const [one] = all;
    assert.deepEqual(Object.keys(one).sort(), ['checkout', 'savedAt', 'tableId']);
    assert.equal(one.savedAt, SAVED, 'the legacy has its `savedTimestamp`');
    for (const reserved of ['_id', 'companyId', 'placeId', 'floodCloud', 'device', 'tableFromParent', 'unknownKey']) {
      assert.equal(reserved in one.checkout, false, reserved);
    }
    assert.equal(one.checkout.savedTimestamp, SAVED);
    assert.equal(JSON.stringify(one).includes('SECRET'), false);
    // The customer of a bill of the legacy comes back with the fields of the allowlist only: no account, no token, no birth date.
    assert.deepEqual(Object.keys(one.checkout.customer).sort(), ['_id', 'cGroup', 'email', 'fattura_elettronica', 'fidelities', 'name', 'surname']);
    for (const dropped of ['account', 'tokens', 'services', 'associatedCompany', 'birthDate']) {
      assert.equal(dropped in one.checkout.customer, false, dropped);
    }
    assert.deepEqual([one.checkout.customer.cGroup, one.checkout.customer.fidelities], [{ _id: 'g1', name: 'VIP', priceListId: 'list-2', discountPercentage: 5 }, [{ code: 'FC1', points: 5 }]]);
    // A bill of the legacy comes back as a written one: the containers keep their lists only.
    assert.deepEqual(Object.keys(one.checkout.products[0].selectedVariants).sort(), ['info', 'minus', 'plus']);
    assert.deepEqual(Object.keys(one.checkout.products[0]).includes('prices'), false);
    assert.deepEqual([one.checkout.products[0].sent, one.checkout.products[1].sent], [null, false]);
    assert.equal(JSON.stringify(one).includes('CATALOG'), false, 'a bill of the legacy comes back as light as a new one');
    assert.equal((await get('?limit=3')).body.data.length, 3);
    assert.deepEqual((await get('?limit=3')).body.page.limit, 3);
    assert.deepEqual((await get('', other.key)).body.data.map((item: { tableId: string }) => item.tableId), [tableOf(104)], 'another group reads its own bills only');
    assert.deepEqual((await get('', other.key)).body.page, { limit: 20, next: null });
  });

  it('gives a bill with no `savedTimestamp` its write time or the instant of its id, and a bill of ours the instant it was saved', async () => {
    const noStamp = legacy(tableOf(1), { _id: oid(1) });
    delete noStamp['savedTimestamp'];
    const textStamp = legacy(tableOf(2), { _id: oid(2), savedTimestamp: '1764844801000' });
    const dateStamp = legacy(tableOf(3), { _id: oid(3), savedTimestamp: new Date(1_764_844_802_000) });
    const badStamp = legacy(tableOf(4), { _id: oid(4), savedTimestamp: 'soon' });
    await rooms().insertMany([noStamp, textStamp, dateStamp, badStamp]);
    await put(TABLE, body(checkout(TABLE, { savedTimestamp: undefined }), SAVED + 9));
    const { data } = (await get()).body;
    const byTable = new Map(data.map((item: { tableId: string; savedAt: number; checkout: Document }) => [item.tableId, item]));
    const at = (id: string) => (byTable.get(id) as { savedAt: number; checkout: Document });
    assert.deepEqual([at(tableOf(1)).savedAt, at(tableOf(1)).checkout['savedTimestamp']], [oid(1).getTimestamp().getTime(), oid(1).getTimestamp().getTime()]);
    assert.deepEqual([at(tableOf(2)).savedAt, at(tableOf(3)).savedAt, at(tableOf(4)).savedAt], [1_764_844_801_000, 1_764_844_802_000, oid(4).getTimestamp().getTime()]);
    assert.deepEqual([at(TABLE).savedAt, at(TABLE).checkout['savedTimestamp']], [SAVED + 9, SAVED + 9]);
  });

  it('gives back a customer that is null, and reads a bill of the legacy with the projection only (its other fields are never returned)', async () => {
    await rooms().insertMany([legacy(tableOf(1), { _id: oid(1), customer: null }), legacy(tableOf(2), { _id: oid(2), customer: 'junk', products: 'junk', mystery: { SECRET: 1 }, device: { SECRET: 1 } }), legacy(tableOf(3), { _id: oid(3) })]);
    const { data } = (await get()).body as { data: Array<{ tableId: string; checkout: Document }> };
    assert.deepEqual(data.map((item) => item.checkout['customer'] === null), [true, false, false]);
    assert.equal('customer' in data[1]!.checkout, false, 'a customer that is not an object is not read');
    assert.equal(JSON.stringify(data).includes('SECRET-'), false);
    assert.equal(JSON.stringify(data[1]).includes('mystery'), false);
  });

  it('never returns `metadata.document`, `transactions[].cardPan` or `payments[].metadata.mac` of a bill of the legacy, nor writes them, and keeps the rest of those blocks', async () => {
    const extra = { metadata: { document: { company: 'SECRET-SALE', banks: [1] }, keep: 'k' }, transactions: [{ cardPan: 'SECRET-PAN', amount: 3 }], payments: [{ id: 'p1', amount: 5, metadata: { mac: 'SECRET-MAC', other: 'o' } }] };
    await rooms().insertMany([legacy(tableOf(1), { _id: oid(1), ...extra }), legacy(tableOf(2), { _id: oid(2), metadata: 'junk' }), legacy(tableOf(3), { _id: oid(3), metadata: null })]);
    const { data } = (await get()).body as { data: Array<{ checkout: Document }> };
    assert.equal(JSON.stringify(data).includes('SECRET-'), false);
    assert.deepEqual([data[0]!.checkout['metadata'], data[0]!.checkout['transactions'], data[0]!.checkout['payments']], [{ keep: 'k' }, [{ amount: 3 }], [{ id: 'p1', amount: 5, metadata: { other: 'o' } }]]);
    assert.deepEqual([data[1]!.checkout['metadata'], data[2]!.checkout['metadata']], ['junk', null]);
    assert.equal((await put(TABLE, body(checkout(TABLE, extra)))).status, 200);
    const [written] = await stored();
    assert.equal(JSON.stringify(written).includes('SECRET-'), false);
    assert.deepEqual([written!['metadata'], written!['transactions'], written!['payments']], [{ keep: 'k' }, [{ amount: 3 }], [{ id: 'p1', amount: 5, metadata: { other: 'o' } }]]);
  });

  it('reads the lines inside lines as deep as the reduction keeps them', async () => {
    const inner = (extra: Document = {}) => ({ _id: 'in', qt: 1, prices: 'CATALOG', ...extra });
    const nested = line('NS', { selectedVariants: { plus: [inner({ selectedVariants: { plus: [inner()] } })] }, modularBundleSelected: { products: [inner({ selectedVariants: { minus: [inner({ selectedVariants: { plus: [inner()] }, modularBundleSelected: { products: [inner()] } })] } })] } });
    await rooms().insertOne(legacy(tableOf(1), { _id: oid(1), products: [nested] }));
    const [item] = (await get()).body.data as Array<{ checkout: Document }>;
    const product = (item!.checkout['products'] as Document[])[0]!;
    assert.deepEqual(product['selectedVariants'].plus[0].selectedVariants.plus[0], { _id: 'in', qt: 1 });
    const third = product['modularBundleSelected'].products[0].selectedVariants.minus[0];
    assert.deepEqual(third, { _id: 'in', qt: 1 }, 'the containers of the last level are not read');
    assert.equal(JSON.stringify(item).includes('CATALOG'), false);
  });

  it('writes again, without an error, every bill it returned (the round trip of the recovery)', async () => {
    await rooms().insertMany([legacy(tableOf(1), { _id: oid(1) }), legacy(`${tableOf(2)}-1`, { _id: oid(2) }, hex(own()))]);
    await put(TABLE, body());
    const { data } = (await get()).body as { data: Array<{ tableId: string; savedAt: number; checkout: Document }> };
    assert.equal(data.length, 3);
    for (const item of data) {
      const again = await put(item.tableId, { savedAt: item.savedAt, checkout: item.checkout });
      assert.equal(again.status, 200, JSON.stringify(again.body));
    }
    assert.equal(await rooms().countDocuments({ floodCloud: { $exists: false } }), 0, 'the bills of the legacy are ours now');
    assert.equal(await rooms().countDocuments(), 3);
    assert.deepEqual((await get()).body.data.map((item: { checkout: Document }) => item.checkout['finalTotalCheckout']), [24.4, 24.4, 24.4]);
  });
});

describe('the deletion of a table', () => {
  it('answers 204 whether the table is there or not, and deletes its bills, new and of the legacy, of this point of sale only', async () => {
    await put(TABLE, body());
    await rooms().insertMany([legacy(TABLE), legacy(TABLE, {}, hex(own())), legacy(`${TABLE}-1`), legacy(TABLE, {}, new ObjectId())]);
    await put(TABLE, body(checkout(), SAVED + 1), other.key);
    const done = await del(TABLE);
    assert.deepEqual([done.status, done.body], [204, undefined]);
    assert.deepEqual((await rooms().find({}).toArray()).map((doc) => doc['table'].originalTable.id).sort(), [TABLE, `${TABLE}-1`]);
    assert.equal(await rooms(1).countDocuments(), 1, 'the same table of another group is not touched');
    assert.equal((await del(TABLE)).status, 204);
    assert.equal((await del(tableOf(77))).status, 204);
    assert.equal((await del(TABLE, other.key)).status, 204);
    assert.equal(await rooms(1).countDocuments(), 0);
  });
});

describe('who may call it', () => {
  const calls = (): Array<[string, string, unknown?]> => [['PUT', `${PATH}/${TABLE}`, body()], ['GET', PATH], ['DELETE', `${PATH}/${TABLE}`]];

  it('is refused to a user (403), to a missing, forged or public key (401) and to a revoked key, and answers STORE_DISABLED to a store that is not operational', async () => {
    const token = await world.as.tokenOf(world.group(0).sa);
    for (const [method, path, payload] of calls()) {
      const asUser = await world.office.call(method, path, token, payload);
      assert.deepEqual([asUser.status, ((await asUser.json()) as { error: { code: string } }).error.code], [403, 'FORBIDDEN'], `${method} ${path}`);
      assert.equal((await world.asStore(undefined, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_sk_${'x'.repeat(43)}`, method, path, payload)).status, 401);
      assert.equal((await world.asStore(`fc_pk_${'a'.repeat(43)}`, method, path, payload)).status, 401, 'a public API key is not a store key');
    }
    assert.equal(await rooms().countDocuments(), 0);
    // The routes of the backoffice stay shut to a store key.
    assert.equal((await send('GET', `/groups/${hex(world.group(0).groupId)}/table-states`)).status, 403);
    const old = store;
    store = await world.activate(own());
    const copies = ctx.databases.common().collection('places');
    try {
      for (const [method, path, payload] of calls()) {
        assert.equal((await world.asStore(old.key, method, path, payload)).status, 401, `revoked: ${method} ${path}`);
      }
      assert.equal((await world.asStore(old.key, 'GET', `${PATH}?cursor=${hex(oid(1))}`)).status, 401, 'revoked, with a valid cursor');
      await copies.updateOne({ _id: own() }, { $set: { status: false } });
      for (const [method, path, payload] of calls()) {
        const blocked = await send(method, path, payload);
        assert.deepEqual([blocked.status, blocked.body.error.code], [403, 'STORE_DISABLED'], `${method} ${path}`);
      }
    } finally {
      await copies.updateOne({ _id: own() }, { $set: { status: true } });
    }
    assert.equal(await rooms().countDocuments(), 0);
  });

  it('never lets a key read, overwrite or delete the bills of another point of sale or group, whatever the request says', async () => {
    const mine = legacy(TABLE, { _id: oid(1) });
    const sibling = legacy(TABLE, { _id: oid(2) }, new ObjectId());
    await rooms().insertMany([sibling]);
    await rooms(1).insertOne({ ...mine, placeId: world.group(1).ownPlaceId });
    assert.equal((await get()).body.data.length, 0);
    assert.equal((await del(TABLE)).status, 204);
    assert.equal(await rooms().countDocuments({ _id: sibling['_id'] }), 1);
    assert.equal(await rooms(1).countDocuments(), 1);
    // The place and the company of the body, even as the body of another place, are refused: they are the key's.
    for (const key of ['placeId', 'companyId', 'groupId', '_id', 'floodCloud']) {
      const reply = await put(TABLE, body(checkout(TABLE, { [key]: hex(new ObjectId()) })));
      assert.deepEqual([reply.status, issues(reply)], [422, [[`checkout.${key}`, 'notAllowed']]], key);
    }
    const query = await get(`?placeId=${hex(world.group(1).ownPlaceId)}`);
    assert.deepEqual([query.status, query.body.error.details], [422, [{ field: 'placeId', issue: 'unknown' }]]);
    assert.equal(await rooms().countDocuments({ 'floodCloud.key': { $exists: true } }), 0);
  });

  it('never returns the bills of another point of sale or group whatever the cursor is, and does not touch the ones of another point of sale whose point of sale is text, on a write or a deletion', async () => {
    const strangerPlace = new ObjectId();
    await rooms().insertMany([legacy(tableOf(1), { _id: oid(1) }), legacy(tableOf(2), { _id: oid(2) }, new ObjectId()), legacy(tableOf(3), { _id: oid(3) }, hex(strangerPlace)), legacy(tableOf(4), { _id: oid(9) })]);
    await rooms(1).insertOne(legacy(tableOf(5), { _id: oid(5) }, world.group(1).ownPlaceId));
    for (const foreign of [oid(2), oid(3), oid(5)]) {
      const page = await get(`?cursor=${hex(foreign)}`);
      assert.deepEqual([page.status, page.body.data.map((item: { tableId: string }) => item.tableId), page.body.page.next], [200, [tableOf(4)], null], hex(foreign));
    }
    assert.deepEqual((await get(`?cursor=${hex(oid(900))}`)).body.data, []);
    // The same table, with the point of sale as text, of another point of sale: not replaced, not deleted.
    const text = legacy(TABLE, { _id: oid(10) }, hex(strangerPlace));
    const asObject = legacy(TABLE, { _id: oid(11) }, strangerPlace);
    await rooms().insertMany([text, asObject]);
    assert.equal((await put(TABLE, body())).status, 200);
    assert.equal((await del(TABLE)).status, 204);
    assert.deepEqual((await rooms().find({ 'table.originalTable.id': TABLE }).toArray()).map((doc) => doc['_id']), [oid(10), oid(11)]);
  });

  it('does not touch a bill that carries the key of this point of sale but is of another one (a forged key): the write is refused with a 409 and the deletion removes it', async () => {
    const key = `${hex(own())}|${TABLE}`;
    const forged = legacy(TABLE, { _id: oid(1), finalTotalCheckout: 99, floodCloud: { v: 1, key, savedAt: 1 } }, new ObjectId());
    await rooms().insertOne(forged);
    assert.equal((await get()).body.data.length, 0, 'it is not of this point of sale: it is not read');
    for (const savedAt of [SAVED, SAVED + 1]) {
      const refused = await put(TABLE, body(checkout(), savedAt));
      assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.details], [409, 'CONFLICT', [{ field: 'tableId', issue: 'tableStateConflict' }]]);
    }
    const [untouched, ...rest] = await rooms().find({}).toArray();
    assert.deepEqual([rest.length, untouched!['finalTotalCheckout'], untouched!['placeId'], untouched!['floodCloud'].savedAt], [0, 99, forged['placeId'], 1]);
    assert.equal((await put(`${TABLE}-2`, body(checkout(`${TABLE}-2`)))).status, 200, 'the other tables are not blocked');
    assert.equal((await del(TABLE)).status, 204);
    assert.equal(await rooms().countDocuments({ 'floodCloud.key': key }), 0, 'the deletion of the table frees the key');
    assert.equal((await put(TABLE, body())).status, 200);
  });
});

describe('what is refused before anything is written', () => {
  it('judges the id of the table before the body is read', async () => {
    for (const bad of ['UPPER', 'a_b', 'a.b', 'a-b', `${'a'.repeat(41)}`, 'a-1234', 'a-', '-1', 'a%20b', 'a--1']) {
      const reply = await send('PUT', `${PATH}/${bad}`, 'not even an object');
      assert.deepEqual([reply.status, reply.body.error.details], [422, [{ field: 'tableId', issue: 'pattern' }]], bad);
      assert.equal((await del(bad)).status, 422, bad);
    }
    assert.equal((await put('a-12', body(checkout('a-12')))).status, 200);
    assert.equal((await put('a'.repeat(40), body(checkout('a'.repeat(40))))).status, 200);
    assert.equal(await rooms().countDocuments(), 2);
  });

  it('refuses a body that is too big (413) and one that is not JSON (415), and a bill of another table or without one', async () => {
    const big = await put(TABLE, body(checkout(TABLE, { device: { padding: 'x'.repeat(8 * 1024 * 1024 + 1000) } })));
    assert.deepEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
    const text = await fetch(`${world.office.app.baseUrl}/v1${PATH}/${TABLE}`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(text.status, 415);
    const wrong = await put(TABLE, body(checkout(tableOf(1))));
    assert.deepEqual([wrong.status, issues(wrong)], [422, [['checkout.table.originalTable.id', 'incorrect']]]);
    const none = await put(TABLE, body({ ...checkout(), table: undefined }));
    assert.deepEqual(issues(none), [['checkout.table', 'required']]);
    const noId = await put(TABLE, body(checkout(TABLE, { table: { originalTable: {} } })));
    assert.deepEqual(issues(noId), [['checkout.table.originalTable.id', 'required']]);
    const badId = await put(TABLE, body(checkout(TABLE, { table: { originalTable: { id: 'No Good' } } })));
    assert.deepEqual(issues(badId), [['checkout.table.originalTable.id', 'pattern']]);
    const noOriginal = await put(TABLE, body(checkout(TABLE, { table: 'x' })));
    assert.deepEqual(issues(noOriginal), [['checkout.table', 'type']]);
    assert.equal(await rooms().countDocuments(), 0);
  });

  it('refuses a body that is not the envelope, and the types of the fields the backend reads', async () => {
    const cases: Array<[unknown, Array<[string, string]>]> = [
      [{ checkout: checkout() }, [['savedAt', 'required']]],
      [{ savedAt: SAVED }, [['checkout', 'required']]],
      [{ savedAt: 0, checkout: checkout() }, [['savedAt', 'minimum']]],
      [{ savedAt: -1, checkout: checkout() }, [['savedAt', 'minimum']]],
      [{ savedAt: 1.5, checkout: checkout() }, [['savedAt', 'type']]],
      [{ savedAt: '1', checkout: checkout() }, [['savedAt', 'type']]],
      [{ savedAt: 1e20, checkout: checkout() }, [['savedAt', 'type']]],
      [{ savedAt: SAVED, checkout: checkout(), extra: 1 }, [['extra', 'unknown']]],
      [{ savedAt: SAVED, checkout: [] }, [['checkout', 'type']]],
      [{ savedAt: SAVED, checkout: 'x' }, [['checkout', 'type']]],
      [{ savedAt: SAVED, checkout: null }, [['checkout', 'type']]],
      [body(checkout(TABLE, { products: {} })), [['checkout.products', 'type']]],
      [body(checkout(TABLE, { returnedGoods: 'x' })), [['checkout.returnedGoods', 'type']]],
      [body(checkout(TABLE, { customer: 'Mario' })), [['checkout.customer', 'type']]],
      [[], [['(body)', 'type']]],
    ];
    for (const [payload, expected] of cases) {
      const reply = await put(TABLE, payload);
      assert.deepEqual([reply.status, issues(reply)], [422, expected], JSON.stringify(payload).slice(0, 80));
    }
    assert.equal((await send('PUT', `${PATH}/${TABLE}`, undefined)).status, 422);
    assert.equal(await rooms().countDocuments(), 0);
  });

  it('refuses a key that is an operator, a path or a prototype name, at any depth and also in what is dropped, and never says the value', async () => {
    const hostile = ['$where', 'a.b', '__proto__', 'constructor', 'prototype', '$set', 'a\u0000b'];
    for (const key of hostile) {
      const place = [
        (value: unknown) => checkout(TABLE, { [key]: value }),
        (value: unknown) => checkout(TABLE, { device: { deeper: { [key]: value } } }),
        (value: unknown) => checkout(TABLE, { products: [line('PZ', { price: { [key]: value } })] }),
        (value: unknown) => checkout(TABLE, { customer: { name: 'x', [key]: value } }),
        (value: unknown) => checkout(TABLE, { table: { originalTable: { id: TABLE, [key]: value } } }),
      ];
      for (const make of place) {
        // A computed key makes `__proto__` an own member, as the parser of the server does.
        const reply = await put(TABLE, body(make('SECRET-VALUE')));
        assert.equal(reply.status, 422, key);
        assert.equal(JSON.stringify(reply.body).includes('SECRET-VALUE'), false, 'the value is never reported');
      }
    }
    assert.equal(await rooms().countDocuments(), 0);
  });

  it('refuses a body that is too deep or has too many values or an ill-formed text, wherever it is, and applies the limits of the texts and lists to what is kept only', async () => {
    const reply = async (checkoutValue: Document) => put(TABLE, body(checkoutValue));
    assert.deepEqual(issues(await reply(checkout(TABLE, { device: deep(16) }))), [['checkout', 'tooDeep']]);
    assert.equal((await reply(checkout(TABLE, { device: deep(12) }))).status, 200, 'a deep device is dropped, not judged');
    assert.deepEqual(issues(await reply(checkout(TABLE, { device: { zeros: new Array(400_001).fill(0) } }))), [['checkout', 'tooMany']]);
    assert.deepEqual(issues(await reply(checkout(TABLE, { device: { text: '\ud800' } }))), [['checkout', 'format']]);
    assert.equal((await reply(checkout(TABLE, { device: { text: 'x'.repeat(5000), list: new Array(5000).fill(0) } }))).status, 200, 'texts and lists that are dropped are not judged');
    assert.deepEqual(issues(await reply(checkout(TABLE, { savedCheckoutsNote: 'x'.repeat(1001) }))), [['checkout.savedCheckoutsNote', 'tooMany']]);
    assert.equal((await reply(checkout(TABLE, { savedCheckoutsNote: 'x'.repeat(1000) }))).status, 200);
    assert.deepEqual(issues(await reply(checkout(TABLE, { tickets: new Array(2001).fill(0) }))), [['checkout.tickets', 'tooMany']]);
    assert.equal((await reply(checkout(TABLE, { tickets: new Array(2000).fill(0) }))).status, 200);
    assert.deepEqual(issues(await reply(checkout(TABLE, { customer: { name: 'x'.repeat(1001) } }))), [['checkout.customer', 'tooMany']]);
    assert.deepEqual(issues(await reply(checkout(TABLE, { products: new Array(2001).fill({}) }))), [['checkout.products', 'tooMany']]);
    assert.equal((await reply(checkout(TABLE, { products: Array.from({ length: 2000 }, (_, n) => line('P', { timestampId: String(n) })) }))).status, 200, 'many lines are fine');
    assert.equal((await reply(checkout(TABLE, { XML: deep(14) }))).status, 200, '16 levels with the envelope');
    assert.deepEqual(issues(await reply(checkout(TABLE, { XML: deep(15) }))), [['checkout', 'tooDeep']], '17 levels with the envelope');
  });
});

describe('the budget of the writes', () => {
  it('limits the writes of a key to its own budget before the operator and the body, apart from the reads', async () => {
    for (let n = 0; n < 60; n += 1) {
      assert.equal((await put(TABLE, body(checkout(), SAVED + n))).status, 200);
    }
    const refused = await put(TABLE, 'this would be a 422 if it were read');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    const unread = await fetch(`${world.office.app.baseUrl}/v1${PATH}/${TABLE}`, { method: 'PUT', headers: { authorization: `Bearer ${store.key}`, 'content-type': 'application/json' }, body: '{"savedAt":' });
    assert.equal(unread.status, 429, 'the body is not read');
    assert.equal((await del(TABLE)).status, 429, 'the deletion shares the budget');
    assert.equal((await get()).status, 200, 'a read is not a write of the budget');
    assert.equal((await put(TABLE, body(), other.key)).status, 200, 'the budget is of the key');
    assert.equal(await rooms().countDocuments({ 'floodCloud.savedAt': SAVED + 59 }), 1);
  });
});

describe('without the unique index as it must be', () => {
  it('refuses to write (503) when an index with the right name has the right key and another filter, and still reads and deletes', async () => {
    const index = 3;
    const key = await world.activate(world.group(index).ownPlaceId, index);
    await rooms(index).createIndex({ 'floodCloud.key': 1 }, { name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $exists: true } } });
    const refused = await put(TABLE, body(), key.key);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    assert.equal(await rooms(index).countDocuments(), 0);
    assert.equal((await get('', key.key)).status, 200);
    assert.equal((await del(TABLE, key.key)).status, 204);
  });
});

describe('without the unique index', () => {
  it('refuses to write a bill (503) when the unique index of the key is not there as it must be, and still reads and deletes', async () => {
    const index = 2;
    const key = await world.activate(world.group(index).ownPlaceId, index);
    // An index with the right name that is not unique, left by someone else, does not make a write a replacement (the guard checks the key and the filter too: see the unit tests).
    await rooms(index).createIndex({ 'floodCloud.key': 1 }, { name: 'floodCloud.key_1' });
    const refused = await put(TABLE, body(), key.key);
    assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
    assert.equal(await rooms(index).countDocuments(), 0);
    assert.equal((await get('', key.key)).status, 200);
    assert.equal((await del(TABLE, key.key)).status, 204);
  });
});
