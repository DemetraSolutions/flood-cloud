import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction } from '../../src/db/session-databases.ts';
import { buildPublicOrderDocument } from '../../src/modules/public-orders/public-orders.document.ts';
import type { PublicOrderDraft } from '../../src/modules/public-orders/public-orders.document.ts';
import { createPublicOrdersIndexGuard, createPublicOrdersIndexes, isPublicKeyTaken } from '../../src/modules/public-orders/public-orders.indexes.ts';
import { createPublicOrdersRepository } from '../../src/modules/public-orders/public-orders.repository.ts';
import { STATUS_HISTORY_MAX } from '../../src/modules/public-orders/public-orders.states.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { recordStoreEvent } from '../../src/modules/store-events/store-events.record.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The orders of the public API for the server of a point of sale (step OP3, part A): the shared domain and the routes of the store, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let store: ActivatedKey;
let other: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const groupId = () => world.group(0).groupId;
const col = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('integration_orders');
const eventsOf = (index = 0) => ctx.databases.group(world.group(index).groupId, 'cluster0').collection('store_events');
const PATH = '/store-context/integration-orders';
const send = (method: string, path: string, body?: unknown, key = store.key) => world.asStore(key, method, path, body);
const status = (id: ObjectId | string, body: unknown, key = store.key) => send('PUT', `${PATH}/${typeof id === 'string' ? id : hex(id)}/status`, body, key);
const get = (query = '', key = store.key) => send('GET', `${PATH}${query}`, undefined, key);
const one = (id: ObjectId | string, key = store.key) => send('GET', `${PATH}/${typeof id === 'string' ? id : hex(id)}`, undefined, key);
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0f${n.toString(16).padStart(22, '0')}`);
const NOW = new Date();
const KEY_A = new ObjectId();
const KEY_B = new ObjectId();
const repository = () => createPublicOrdersRepository(ctx.databases);
const caller = (index = 0) => principalOf('SA', { groupId: world.group(index).groupId });
const accessOf = async (index = 0) => (await accessFor(caller(index), world.group(index).groupId))!;

/** A delivery order of the public API with the amounts of the contract. */
const draft = (extra: Partial<PublicOrderDraft> = {}): PublicOrderDraft => ({
  placeId: own(),
  apiKeyId: KEY_A,
  reference: 'WEB-1',
  type: 'delivery',
  tableId: null,
  seats: null,
  priceListId: null,
  deliveryDate: null,
  customer: { name: 'Mario', telephone: '+39 333', email: null, address: { street: 'Via Roma 1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT', notes: null, latitude: null, longitude: null } },
  note: null,
  lines: [{ productId: oid(900), quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: oid(901), type: 'add', quantity: 3, grossCents: 50 }] }],
  shippingCents: 300,
  discountCents: 100,
  totalCents: 2 * (850 + 150) + 300 - 100,
  currency: 'EUR',
  payments: [],
  priceMismatch: false,
  ...extra,
});

/** Creates an order the way the public API does: its event and its document in one transaction of the group. Returns the id and the number of the event. */
async function create(n: number, extra: Partial<PublicOrderDraft> = {}, index = 0): Promise<{ id: ObjectId; seq: number }> {
  const placeId = extra.placeId ?? world.group(index).ownPlaceId;
  const input = draft({ placeId, reference: `WEB-${n}`, ...extra });
  const principal = caller(index);
  const access = await accessOf(index);
  return inGroupTransaction(principal, access, ctx.databases, async (session) => {
    const seq = await recordStoreEvent(ctx.databases, session, principal, access, placeId, { type: 'order.created', resourceId: oid(n) }, new Date());
    await repository().insert(principal, access, buildPublicOrderDocument(input, oid(n), seq, new Date()), session);
    return { id: oid(n), seq };
  });
}

const stored = async (id: ObjectId, index = 0): Promise<Document> => (await col(index).findOne({ _id: id }))!;
const providerOrder = (n: number, extra: Document = {}): Document => ({ _id: oid(n), placeId: own(), provider: 'glovo', reference: `G-${n}`, products: [], payments: [], discountValue: 0, prepaid: false, insertDate: NOW, ...extra });

/** What the legacy does at every new order: deletes the documents with `received: true` older than some days (here: all of them, which is worse). */
async function legacyCleanup(): Promise<void> {
  await col().deleteMany({ received: true, insertDate: { $lt: new Date(Date.now() + 86_400_000) } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE: '1000' } });
  store = await world.activate(own());
  other = await world.activate(world.group(1).ownPlaceId, 1);
  for (const index of [0, 1]) {
    const db = ctx.databases.group(world.group(index).groupId, 'cluster0');
    assert.equal(await createStoreEventsIndexes(db, world.group(index).groupId, memoryLogger().logger), true);
    assert.equal(await createPublicOrdersIndexes(db, world.group(index).groupId, memoryLogger().logger), true);
  }
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await Promise.all([0, 1].flatMap((index) => [col(index).deleteMany({}), eventsOf(index).deleteMany({}), ctx.databases.group(world.group(index).groupId, 'cluster0').collection('store_event_counters').deleteMany({})]));
});

describe('the creation of an order of the public API with its event', () => {
  it('writes the document and the event in one transaction, and the store reads the order as the current state of the event', async () => {
    const { id, seq } = await create(1);
    assert.equal(seq, 1);
    const doc = await stored(id);
    assert.equal('received' in doc, false);
    assert.deepEqual([doc['floodCloud'].eventSeq, doc['floodCloud'].version, doc['floodCloud'].status, doc['provider'], doc['deliveryType']], [1, 1, 'pending', 'flood', 'delivery']);
    const events = await send('GET', '/store-context/events?after=0');
    assert.equal(events.status, 200, JSON.stringify(events.body));
    assert.deepEqual(events.body.data.map((item: Document) => [item.seq, item.type, item.resource]), [[1, 'order.created', { kind: 'order', id: hex(id) }]]);
    const current = events.body.data[0].current;
    assert.deepEqual([current.id, current.origin, current.type, current.status, current.version, current.received, current.totalCents, current.shippingCents, current.discountCents, current.currency, current.priceMismatch, current.eta], [hex(id), 'public', 'delivery', 'pending', 1, false, 2200, 300, 100, 'EUR', false, null]);
    assert.deepEqual(current.lines, [{ productId: hex(oid(900)), quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: hex(oid(901)), type: 'add', quantity: 3, grossCents: 50 }] }]);
    assert.deepEqual(current.addressDetails, { street: 'Via Roma 1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT', notes: null, latitude: null, longitude: null });
    assert.equal(JSON.stringify(events.body).includes('apiKeyId'), false);
    assert.equal(JSON.stringify(events.body).includes('publicKey'), false);
  });

  it('leaves neither the order nor the event when the transaction fails, and no hole in the numbers', async () => {
    const principal = caller();
    const access = await accessOf();
    await assert.rejects(
      inGroupTransaction(principal, access, ctx.databases, async (session) => {
        const seq = await recordStoreEvent(ctx.databases, session, principal, access, own(), { type: 'order.created', resourceId: oid(1) }, new Date());
        await repository().insert(principal, access, buildPublicOrderDocument(draft(), oid(1), seq, new Date()), session);
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.deepEqual([await col().countDocuments(), await eventsOf().countDocuments()], [0, 0]);
    assert.equal((await create(2)).seq, 1);
  });

  it('refuses a second order with the same key, point of sale and reference as a duplicate of the public key, and any other duplicate as something else', async () => {
    await create(1);
    const principal = caller();
    const access = await accessOf();
    const duplicate = (id: ObjectId, reference: string, key = KEY_A) =>
      inGroupTransaction(principal, access, ctx.databases, (session) => repository().insert(principal, access, buildPublicOrderDocument(draft({ reference, apiKeyId: key }), id, 9, new Date()), session));
    await assert.rejects(duplicate(oid(2), 'WEB-1'), (error) => error instanceof MongoServerError && error.code === 11000 && isPublicKeyTaken(error));
    await assert.rejects(duplicate(oid(1), 'WEB-OTHER'), (error) => error instanceof MongoServerError && error.code === 11000 && !isPublicKeyTaken(error));
    await duplicate(oid(3), 'WEB-1', KEY_B);
    assert.equal(await col().countDocuments(), 2);
  });

  it('has the unique index of the key on a group that has none only when the guard creates it, and refuses nothing of the orders of the providers', async () => {
    const db = ctx.databases.group(world.group(0).groupId, 'cluster0');
    await col().dropIndex('floodCloud.publicKey_1');
    const guard = createPublicOrdersIndexGuard(ctx.databases, memoryLogger().logger);
    assert.equal(await guard.ensure(caller(), await accessOf()), true);
    assert.equal((await db.collection('integration_orders').indexes()).some((index) => index.name === 'floodCloud.publicKey_1' && index.unique === true), true);
    await col().insertMany([providerOrder(1), providerOrder(2)]);
    assert.equal(await col().countDocuments(), 2);
  });
});

describe('the reads of the store over the orders of the public API', () => {
  it('shows the public order, filters by origin, by open and by received, and keeps the orders of the providers as they were', async () => {
    const pending = await create(1);
    const done = await create(2);
    await col().updateOne({ _id: done.id }, { $set: { 'floodCloud.status': 'completed', 'floodCloud.receivedAt': NOW } });
    await col().insertOne(providerOrder(3, { received: true, floodCloud: { storeOrderId: 'x' } }));
    await col().insertOne(providerOrder(4));
    const ids = (reply: Awaited<ReturnType<typeof get>>) => reply.body.data.map((item: { id: string }) => item.id);
    assert.deepEqual(ids(await get()), [hex(oid(1)), hex(oid(2)), hex(oid(3)), hex(oid(4))]);
    assert.deepEqual(ids(await get('?origin=public')), [hex(oid(1)), hex(oid(2))]);
    assert.deepEqual(ids(await get('?open=true')), [hex(oid(1))]);
    assert.deepEqual(ids(await get('?received=true')), [hex(oid(2)), hex(oid(3))]);
    assert.deepEqual(ids(await get('?received=false')), [hex(oid(1)), hex(oid(4))]);
    assert.deepEqual(ids(await get('?origin=public&received=false&open=true')), [hex(oid(1))]);
    assert.equal((await get('?origin=integration')).status, 422);
    assert.equal((await get('?open=false')).status, 422);
    const [first, , legacy] = (await get()).body.data;
    assert.deepEqual([first.origin, first.type, first.received, legacy.origin, legacy.type, legacy.status, legacy.lines, legacy.received], ['public', 'delivery', false, 'integration', null, null, null, true]);
    assert.equal((await one(pending.id)).body.data.id, hex(pending.id));
  });

  it('is invisible to the store of another point of sale and of another group', async () => {
    const mine = await create(1);
    await create(2, {}, 1);
    assert.equal((await one(mine.id, other.key)).status, 404);
    assert.deepEqual((await get('', other.key)).body.data.map((item: { id: string }) => item.id), [hex(oid(2))]);
    assert.equal((await status(mine.id, { status: 'accepted' }, other.key)).status, 404);
    assert.equal((await send('DELETE', `${PATH}/${hex(mine.id)}`, undefined, other.key)).status, 204);
    assert.equal((await stored(mine.id))['floodCloud'].status, 'pending');
  });
});

describe('the change of the state by the store', () => {
  it('moves the order along its life with one conditional write each: version, history, first receipt, and never `received`', async () => {
    const { id } = await create(1);
    const eta = new Date(Date.now() + 3_600_000);
    assert.equal((await status(id, { status: 'accepted', eta: eta.toISOString() })).status, 204);
    let doc = await stored(id);
    assert.deepEqual([doc['floodCloud'].status, doc['floodCloud'].version, doc['floodCloud'].eta, doc['floodCloud'].receivedAt instanceof Date, 'received' in doc, 'canceled' in doc], ['accepted', 2, eta, true, false, false]);
    const firstReceipt = doc['floodCloud'].receivedAt;
    for (const next of ['preparing', 'ready', 'outForDelivery', 'completed']) {
      assert.equal((await status(id, { status: next })).status, 204, next);
    }
    doc = await stored(id);
    assert.deepEqual([doc['floodCloud'].status, doc['floodCloud'].version, doc['floodCloud'].receivedAt, 'received' in doc, 'canceled' in doc], ['completed', 6, firstReceipt, false, false]);
    assert.deepEqual(doc['floodCloud'].statusHistory.map((entry: Document) => [entry.status, entry.by]), [['pending', 'integrator'], ['accepted', 'store'], ['preparing', 'store'], ['ready', 'store'], ['outForDelivery', 'store'], ['completed', 'store']]);
    const read = (await one(id)).body.data;
    assert.deepEqual([read.status, read.version, read.received, read.receivedAt, read.eta], ['completed', 6, true, firstReceipt.toISOString(), eta.toISOString()]);
  });

  it('rejects with a reason, which is kept as text, and refuses a rejection without one', async () => {
    const { id } = await create(1);
    const lack = await status(id, { status: 'rejected' });
    assert.deepEqual([lack.status, lack.body.error.details], [422, [{ field: 'reason', issue: 'required' }]]);
    assert.equal((await status(id, { status: 'rejected', reason: '$where: closed' })).status, 204);
    const doc = await stored(id);
    assert.deepEqual([doc['floodCloud'].status, doc['floodCloud'].reason, doc['floodCloud'].statusHistory.at(-1).reason], ['rejected', '$where: closed', '$where: closed']);
    assert.equal((await one(id)).body.data.reason, '$where: closed');
  });

  it('refuses the moves the table does not allow, a canceled order, a past estimate and a body that is not one, and writes nothing', async () => {
    const { id } = await create(1);
    const before = await stored(id);
    const refused = async (body: unknown, code: number, field?: string, issue?: string) => {
      const reply = await status(id, body);
      assert.equal(reply.status, code, JSON.stringify(reply.body));
      if (field !== undefined) {
        assert.deepEqual(reply.body.error.details, [{ field, issue }]);
      }
    };
    await refused({ status: 'ready' }, 409, 'status', 'invalidTransition');
    await refused({ status: 'outForDelivery' }, 409, 'status', 'invalidTransition');
    await refused({ status: 'completed' }, 409, 'status', 'invalidTransition');
    await refused({ status: 'pending' }, 422);
    await refused({ status: 'accepted', eta: new Date(world.office.clock.now() - 1000).toISOString() }, 422, 'eta', 'minimum');
    await refused({ status: 'accepted', other: 1 }, 422);
    await refused({ status: 'accepted', reason: 'a\nb' }, 422);
    await refused({}, 422);
    assert.deepEqual(await stored(id), before);
    assert.equal((await status(id, { status: 'canceled' })).status, 204);
    await refused({ status: 'accepted' }, 409, 'status', 'canceled');
    const canceled = await stored(id);
    assert.deepEqual([canceled['floodCloud'].status, canceled['canceled'], canceled['floodCloud'].canceledBy, 'received' in canceled], ['canceled', true, 'store', false]);
    assert.equal((await status(id, { status: 'canceled' })).status, 204, 'the same state again');
    assert.equal((await stored(id))['floodCloud'].version, 2);
  });

  it('lets only a delivery go out for delivery, and a pickup or a table go from ready to completed', async () => {
    const delivery = await create(1);
    const pickup = await create(2, { type: 'pickup', customer: { name: 'A', telephone: '1', email: null, address: null } });
    const table = await create(3, { type: 'table', tableId: 'T-1', seats: 2, customer: null, shippingCents: 0, discountCents: 0, totalCents: 2000 });
    for (const { id } of [delivery, pickup, table]) {
      assert.equal((await status(id, { status: 'accepted' })).status, 204);
      assert.equal((await status(id, { status: 'ready' })).status, 204);
    }
    assert.equal((await status(delivery.id, { status: 'outForDelivery' })).status, 204);
    assert.equal((await status(pickup.id, { status: 'outForDelivery' })).status, 409);
    assert.equal((await status(table.id, { status: 'outForDelivery' })).status, 409);
    assert.equal((await one(table.id)).body.data.seats, 2);
    assert.equal((await status(table.id, { status: 'completed' })).status, 204);
    assert.equal((await status(pickup.id, { status: 'completed' })).status, 204);
  });

  it('writes nothing when the state is the same, and moves the estimate of an order that is still open', async () => {
    const { id } = await create(1);
    await status(id, { status: 'accepted' });
    const accepted = await stored(id);
    assert.equal((await status(id, { status: 'accepted' })).status, 204);
    assert.deepEqual(await stored(id), accepted);
    const eta = new Date(Date.now() + 3_600_000);
    assert.equal((await status(id, { status: 'accepted', eta: eta.toISOString() })).status, 204);
    const moved = await stored(id);
    assert.deepEqual([moved['floodCloud'].eta, moved['floodCloud'].version, moved['floodCloud'].statusHistory.length], [eta, 3, 2]);
    assert.equal((await status(id, { status: 'accepted', eta: eta.toISOString() })).status, 204);
    assert.deepEqual(await stored(id), moved);
  });

  it('answers 404 for an order that is not there, 409 for the order of a provider, and never changes either', async () => {
    assert.equal((await status(oid(99), { status: 'accepted' })).status, 404);
    assert.equal((await status('not-an-order', { status: 'accepted' })).status, 404);
    await col().insertOne(providerOrder(5));
    const refused = await status(oid(5), { status: 'accepted' });
    assert.deepEqual([refused.status, refused.body.error.details], [409, [{ field: 'orderId', issue: 'notPublic' }]]);
    const keyed = await send('PUT', `${PATH}/mine`, { products: [{ productId: hex(oid(900)), price: 1, qt: 1 }] });
    assert.equal(keyed.status, 201);
    assert.deepEqual((await status('mine', { status: 'accepted' })).body.error.details, [{ field: 'orderId', issue: 'notPublic' }]);
    assert.deepEqual(await col().findOne({ _id: oid(5) }), providerOrder(5));
  });

  it('keeps only the last entries of the history', async () => {
    const { id } = await create(1);
    await col().updateOne({ _id: id }, { $set: { 'floodCloud.statusHistory': Array.from({ length: STATUS_HISTORY_MAX + 5 }, (_, n) => ({ status: 'pending', at: new Date(n), by: 'integrator' })) } });
    assert.equal((await status(id, { status: 'accepted' })).status, 204);
    const history = (await stored(id))['floodCloud'].statusHistory;
    assert.deepEqual([history.length, history.at(-1).status, history[0].at], [STATUS_HISTORY_MAX, 'accepted', new Date(6)]);
  });
});

describe('the writes that two parties make together', () => {
  it('lets one of two opposite moves win, every time, with a history that agrees with the state', async () => {
    const principal = caller();
    const access = await accessOf();
    for (let round = 1; round <= 30; round += 1) {
      const { id } = await create(round);
      const [byStore, byIntegrator] = await Promise.all([
        status(id, { status: 'rejected', reason: 'no' }),
        repository().change(principal, access, { apiKeyId: KEY_A, placeId: own() }, id, { from: ['pending', 'accepted'], to: 'canceled', by: 'integrator', now: new Date() }),
      ]);
      const doc = await stored(id);
      const history = doc['floodCloud'].statusHistory.map((entry: Document) => entry.status);
      assert.equal((byStore.status === 204 ? 1 : 0) + (byIntegrator === null ? 0 : 1), 1, `round ${round}: ${JSON.stringify([byStore.status, byIntegrator === null])}`);
      assert.deepEqual([doc['floodCloud'].version, history.length, history.at(-1) === doc['floodCloud'].status], [2, 2, true], `round ${round}`);
      assert.equal(doc['floodCloud'].status, byStore.status === 204 ? 'rejected' : 'canceled');
      assert.equal(doc['canceled'] === true, byStore.status !== 204);
    }
  });

  it('lets one of two moves of the store win, and answers the other with 409', async () => {
    for (let round = 1; round <= 20; round += 1) {
      const { id } = await create(round);
      const replies = await Promise.all([status(id, { status: 'accepted' }), status(id, { status: 'rejected', reason: 'no' })]);
      assert.deepEqual(replies.map((reply) => reply.status).sort(), [204, 409], `round ${round}`);
      const doc = await stored(id);
      assert.deepEqual([doc['floodCloud'].version, doc['floodCloud'].statusHistory.length], [2, 2], `round ${round}`);
    }
  });

  it('keeps an order of the integrator that created it away from another key of the same group', async () => {
    const { id } = await create(1);
    const principal = caller();
    const access = await accessOf();
    const change = { from: ['pending' as const], to: 'canceled' as const, by: 'integrator' as const, now: new Date() };
    assert.equal(await repository().change(principal, access, { apiKeyId: KEY_B, placeId: own() }, id, change), null);
    assert.equal(await repository().findOne(principal, access, { apiKeyId: KEY_B }, id), null);
    assert.equal(await repository().findOne(principal, access, { placeIds: [new ObjectId()] }, id), null);
    assert.notEqual(await repository().findOne(principal, access, { apiKeyId: KEY_A }, id), null);
    assert.notEqual(await repository().findOne(principal, access, { placeIds: [own()] }, id), null);
    assert.equal((await stored(id))['floodCloud'].status, 'pending');
  });
});

describe('the receipt, the replacement and the deletion of the till over an order of the public API', () => {
  it('refuses to replace it or to take it in charge with 409, writes no new order and leaves the document as it is', async () => {
    const { id } = await create(1);
    const before = await stored(id);
    const put = await send('PUT', `${PATH}/${hex(id)}`, { products: [{ productId: hex(oid(900)), price: 1, qt: 1 }], received: true });
    assert.deepEqual([put.status, put.body.error.details], [409, [{ field: 'orderId', issue: 'publicOrder' }]]);
    const receipt = await send('PUT', `${PATH}/${hex(id)}/receipt`, { outcome: 'applied' });
    assert.deepEqual([receipt.status, receipt.body.error.details], [409, [{ field: 'orderId', issue: 'publicOrder' }]]);
    assert.deepEqual(await stored(id), before);
    assert.equal(await col().countDocuments(), 1);
    assert.equal((await send('PUT', `${PATH}/${hex(oid(77))}/receipt`)).status, 404);
  });

  it('does not delete it: it cancels it as the store, once, and leaves a final order as it is, always with 204', async () => {
    const open = await create(1);
    const done = await create(2);
    await status(done.id, { status: 'accepted' });
    await status(done.id, { status: 'completed' });
    const completed = await stored(done.id);
    assert.equal((await send('DELETE', `${PATH}/${hex(open.id)}`)).status, 204);
    const canceled = await stored(open.id);
    assert.deepEqual([canceled['floodCloud'].status, canceled['canceled'], canceled['floodCloud'].canceledBy, canceled['floodCloud'].version, canceled['floodCloud'].receivedAt instanceof Date, 'received' in canceled], ['canceled', true, 'store', 2, true, false]);
    assert.equal((await send('DELETE', `${PATH}/${hex(open.id)}`)).status, 204);
    assert.deepEqual(await stored(open.id), canceled);
    assert.equal((await send('DELETE', `${PATH}/${hex(done.id)}`)).status, 204);
    assert.deepEqual(await stored(done.id), completed);
    assert.equal((await one(open.id)).body.data.canceled, true);
  });

  it('still deletes an order of a provider, with or without a key', async () => {
    await col().insertOne(providerOrder(5));
    assert.equal((await send('PUT', `${PATH}/mine`, { products: [{ productId: hex(oid(900)), price: 1, qt: 1 }] })).status, 201);
    assert.equal((await send('DELETE', `${PATH}/${hex(oid(5))}`)).status, 204);
    assert.equal((await send('DELETE', `${PATH}/mine`)).status, 204);
    assert.equal(await col().countDocuments(), 0);
  });

  it('survives the cleaning of the legacy after every route of the store, and never has `received`', async () => {
    const orders = [await create(1), await create(2), await create(3), await create(4)];
    const steps: Array<() => Promise<unknown>> = [
      () => get(),
      () => one(orders[0]!.id),
      () => status(orders[0]!.id, { status: 'accepted' }),
      () => status(orders[1]!.id, { status: 'rejected', reason: 'x' }),
      () => send('PUT', `${PATH}/${hex(orders[2]!.id)}`, { products: [{ productId: hex(oid(900)), price: 1, qt: 1 }] }),
      () => send('PUT', `${PATH}/${hex(orders[2]!.id)}/receipt`, { outcome: 'applied' }),
      () => send('DELETE', `${PATH}/${hex(orders[3]!.id)}`),
      () => status(orders[0]!.id, { status: 'completed' }),
    ];
    for (const [index, step] of steps.entries()) {
      await step();
      await legacyCleanup();
      assert.equal(await col().countDocuments({ 'floodCloud.origin': 'public' }), 4, `after step ${index}`);
      assert.equal(await col().countDocuments({ received: { $exists: true } }), 0, `after step ${index}`);
    }
    assert.deepEqual((await get('?received=true&origin=public')).body.data.map((item: { id: string }) => item.id), [hex(oid(1)), hex(oid(2)), hex(oid(4))]);
  });
});

describe('the orders of the public API in the backoffice', () => {
  it('shows an order as new until the store takes it, and then as received, in the state and in the filter', async () => {
    const waiting = await create(1);
    const taken = await create(2);
    const canceled = await create(3);
    await status(taken.id, { status: 'accepted' });
    await status(canceled.id, { status: 'canceled' });
    const path = `/groups/${hex(groupId())}/integration-orders`;
    const rows = async (query = '') => (await world.as.call(world.group(0).sa, 'GET', `${path}${query}`)).body.data.map((row: { id: string; status: string }) => [row.id, row.status]);
    assert.deepEqual((await rows()).sort(), [[hex(waiting.id), 'new'], [hex(taken.id), 'received'], [hex(canceled.id), 'canceled']].sort());
    assert.deepEqual(await rows('?status=received'), [[hex(taken.id), 'received']]);
    assert.deepEqual(await rows('?status=new'), [[hex(waiting.id), 'new']]);
    assert.deepEqual(await rows('?status=canceled'), [[hex(canceled.id), 'canceled']]);
    const detail = await world.as.call(world.group(0).sa, 'GET', `${path}/${hex(taken.id)}`);
    assert.deepEqual([detail.body.data.status, typeof detail.body.data.receivedAt], ['received', 'string']);
  });
});
