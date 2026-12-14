import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { declaredTotal } from '../../src/modules/integration-orders/integration-orders.total.ts';
import { addressTextOf, buildPublicOrderDocument, publicKeyOf } from '../../src/modules/public-orders/public-orders.document.ts';
import type { PublicOrderDraft } from '../../src/modules/public-orders/public-orders.document.ts';
import { PUBLIC_ORDERS_INDEX_RETRY_MS, PUBLIC_ORDERS_KEY_INDEX, PUBLIC_ORDERS_UPDATES_INDEX, createPublicOrdersIndexGuard, createPublicOrdersIndexes, isPublicKeyTaken } from '../../src/modules/public-orders/public-orders.indexes.ts';
import { NOT_PUBLIC_ORIGIN, PUBLIC_ORIGIN, isPublicOrder, isReceived, receivedCondition } from '../../src/modules/public-orders/public-orders.origin.ts';
import { publicAddressOf, publicCloudOf, publicLinesOf } from '../../src/modules/public-orders/public-orders.read.ts';
import { createPublicOrdersRepository, publicOrdersFilter } from '../../src/modules/public-orders/public-orders.repository.ts';
import { FINAL_STATUSES, OPEN_STATUSES, PUBLIC_ORDER_STATUSES, PUBLIC_ORDER_TYPES, STORE_TARGET_STATUSES, canTransition, startStatesOf, statusOf, typeOf } from '../../src/modules/public-orders/public-orders.states.ts';
import type { PublicOrderStatus, PublicOrderType } from '../../src/modules/public-orders/public-orders.states.ts';
import { integrationOrdersFilter } from '../../src/modules/integration-orders/integration-orders.filters.ts';
import { statusValue } from '../../src/modules/integration-orders/integration-orders.values.ts';
import { storeOrderItem } from '../../src/modules/store-integration-orders/store-integration-orders.mapper.ts';
import { statusBody } from '../../src/modules/store-integration-orders/store-integration-orders.schemas.ts';
import { validate } from '../../src/shared/validation/schema.ts';

const apiKeyId = new ObjectId();
const placeId = new ObjectId();
const productId = new ObjectId();
const modifierId = new ObjectId();
const NOW = new Date('2026-12-14T18:00:00.000Z');

/** A complete delivery order of the public API. */
function draft(extra: Partial<PublicOrderDraft> = {}): PublicOrderDraft {
  return {
    placeId,
    apiKeyId,
    reference: 'WEB-1042',
    type: 'delivery',
    tableId: null,
    seats: null,
    priceListId: 'list-1',
    deliveryDate: new Date('2026-12-14T19:30:00.000Z'),
    customer: { name: 'Mario Rossi', telephone: '+39 333 1234567', email: 'mario@example.test', address: { street: 'Via Roma 1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT', notes: 'Scala B', latitude: 45.46, longitude: 9.19 } },
    note: 'Citofono Rossi',
    lines: [
      { productId, quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: modifierId, type: 'add', quantity: 3, grossCents: 50 }, { productId: new ObjectId(), type: 'remove', quantity: 1, grossCents: 0 }, { productId: new ObjectId(), type: 'info', quantity: 2, grossCents: 0 }] },
      { productId: new ObjectId(), quantity: 1, grossCents: 1, note: null, modifiers: [] },
    ],
    shippingCents: 300,
    discountCents: 29,
    totalCents: 2 * (850 + 3 * 50) + 1 + 300 - 29,
    currency: 'EUR',
    payments: [{ id: 'pay-1', method: 'electronic', amountCents: 2272, paidAt: new Date('2026-12-14T18:29:00.000Z') }],
    priceMismatch: false,
    ...extra,
  };
}

describe('the states of an order of the public API', () => {
  const moves = (by: 'store' | 'integrator', type: PublicOrderType): Array<[PublicOrderStatus, PublicOrderStatus]> =>
    PUBLIC_ORDER_STATUSES.flatMap((from) => PUBLIC_ORDER_STATUSES.filter((to) => canTransition(from, to, by, type)).map((to): [PublicOrderStatus, PublicOrderStatus] => [from, to]));

  it('lets the store go forward along one table, and a delivery alone go out', () => {
    const expected: Array<[PublicOrderStatus, PublicOrderStatus]> = [
      ['pending', 'accepted'], ['pending', 'rejected'], ['pending', 'canceled'],
      ['accepted', 'preparing'], ['accepted', 'ready'], ['accepted', 'completed'], ['accepted', 'canceled'],
      ['preparing', 'ready'], ['preparing', 'completed'], ['preparing', 'canceled'],
      ['ready', 'completed'], ['ready', 'canceled'],
      ['outForDelivery', 'completed'], ['outForDelivery', 'canceled'],
    ];
    const delivery: Array<[PublicOrderStatus, PublicOrderStatus]> = [...expected, ['ready', 'outForDelivery']];
    assert.deepEqual(new Set(moves('store', 'delivery').map((move) => move.join('>'))), new Set(delivery.map((move) => move.join('>'))));
    for (const type of ['pickup', 'table'] as const) {
      assert.deepEqual(new Set(moves('store', type).map((move) => move.join('>'))), new Set(expected.map((move) => move.join('>'))));
    }
  });

  it('lets the integrator only cancel a pending or accepted order, and no state is left once it is final', () => {
    for (const type of PUBLIC_ORDER_TYPES) {
      assert.deepEqual(moves('integrator', type), [['pending', 'canceled'], ['accepted', 'canceled']]);
    }
    for (const from of FINAL_STATUSES) {
      assert.deepEqual(PUBLIC_ORDER_STATUSES.filter((to) => canTransition(from, to, 'store', 'delivery')), []);
    }
    assert.deepEqual([...OPEN_STATUSES], ['pending', 'accepted', 'preparing', 'ready', 'outForDelivery']);
    assert.deepEqual([...STORE_TARGET_STATUSES], PUBLIC_ORDER_STATUSES.filter((status) => status !== 'pending'));
  });

  it('gives the starting states of a move, and reads a state and a type only from the closed lists', () => {
    assert.deepEqual(startStatesOf('canceled', 'integrator', 'table'), ['pending', 'accepted']);
    assert.deepEqual(startStatesOf('canceled', 'store', 'table'), [...OPEN_STATUSES]);
    assert.deepEqual(startStatesOf('outForDelivery', 'store', 'delivery'), ['ready']);
    assert.deepEqual(startStatesOf('outForDelivery', 'store', 'pickup'), []);
    assert.deepEqual([statusOf('ready'), statusOf('nope'), statusOf(1), typeOf('table'), typeOf('x'), typeOf(undefined)], ['ready', null, null, 'table', null, null]);
  });
});

describe('the origin of an order', () => {
  const pub = { floodCloud: { origin: 'public', receivedAt: new Date() } };
  it('tells an order of the public API by the origin, and whether the store took it in charge by the date, never by the flag', () => {
    assert.deepEqual([isPublicOrder(pub), isPublicOrder({ floodCloud: {} }), isPublicOrder({ floodCloud: null }), isPublicOrder({ floodCloud: 'public' }), isPublicOrder({})], [true, false, false, false, false]);
    assert.deepEqual([isReceived(pub), isReceived({ floodCloud: { origin: 'public' } }), isReceived({ received: true, floodCloud: { origin: 'public' } }), isReceived({ received: true }), isReceived({ received: false }), isReceived({})], [true, false, false, true, false, false]);
    assert.deepEqual([PUBLIC_ORIGIN, NOT_PUBLIC_ORIGIN], [{ 'floodCloud.origin': 'public' }, { 'floodCloud.origin': { $ne: 'public' } }]);
    assert.deepEqual(receivedCondition(true), { $or: [{ 'floodCloud.origin': { $ne: 'public' }, received: true }, { 'floodCloud.origin': 'public', 'floodCloud.receivedAt': { $type: 'date' } }] });
    assert.deepEqual(receivedCondition(false), { $or: [{ 'floodCloud.origin': { $ne: 'public' }, received: { $ne: true } }, { 'floodCloud.origin': 'public', 'floodCloud.receivedAt': { $not: { $type: 'date' } } }] });
  });

  it('is what the state of the backoffice and its filters go by', () => {
    assert.deepEqual([statusValue(pub), statusValue({ floodCloud: { origin: 'public' } }), statusValue({ ...pub, canceled: true }), statusValue({ received: true }), statusValue({})], ['received', 'new', 'canceled', 'received', 'new']);
    const place = new ObjectId();
    const group = { kind: 'group' as const, groupId: place };
    assert.deepEqual(integrationOrdersFilter(group, { status: 'received' }, null), { $and: [{}, { _id: { $type: 'objectId' } }, receivedCondition(true), { canceled: { $ne: true } }] });
    assert.deepEqual(integrationOrdersFilter(group, { status: 'new' }, null), { $and: [{}, { _id: { $type: 'objectId' } }, receivedCondition(false), { canceled: { $ne: true } }] });
  });
});

describe('the document of an order of the public API', () => {
  const id = new ObjectId();
  const doc = buildPublicOrderDocument(draft(), id, 7, NOW);

  it('has the shape of the legacy, with the amounts in decimal units and one text for the address', () => {
    assert.deepEqual([doc['_id'], doc['placeId'], doc['provider'], doc['reference'], doc['priceListId'], doc['deliveryType'], doc['note'], doc['discountValue'], doc['insertDate'], doc['updateDate']], [id, placeId, 'flood', 'WEB-1042', 'list-1', 'delivery', 'Citofono Rossi', 0.29, NOW, NOW]);
    assert.deepEqual(doc['deliveryDate'], new Date('2026-12-14T19:30:00.000Z'));
    assert.equal('tableId' in doc, false);
    assert.deepEqual(doc['customer'], { name: 'Mario Rossi', telephone: '+39 333 1234567', email: 'mario@example.test', address: 'Via Roma 1, 20100, Milano, MI, IT, Scala B' });
    assert.deepEqual(doc['payments'], [{ id: 'pay-1', date: new Date('2026-12-14T18:29:00.000Z'), type: 'electronic', amount: 22.72 }]);
    assert.equal(doc['prepaid'], true);
  });

  it('never writes `received`, and writes `canceled` only when the order is canceled', () => {
    assert.equal('received' in doc, false);
    assert.equal('canceled' in doc, false);
  });

  it('stores the quantity of a modifier as the one of the line times its own, and the total it declares is the one that was sent', () => {
    const line = (doc['products'] as Document[])[0]!;
    assert.deepEqual(line['variants'], [
      { _id: modifierId, price: 0.5, type: 'p', qt: 6 },
      { _id: (line['variants'] as Document[])[1]!['_id'], price: 0, type: 'm', qt: 2 },
      { _id: (line['variants'] as Document[])[2]!['_id'], price: 0, type: 'i', qt: 4 },
    ]);
    // The goods less the discount: 2 × (8.50 + 3 × 0.50) + 0.01 − 0.29, never the shipping, which the legacy shape has no place for.
    const { gross, total } = declaredTotal(doc['products'], doc['discountValue']);
    assert.deepEqual([gross, total], [20.01, 19.72]);
    assert.equal(Math.round((total as number) * 100), draft().totalCents - draft().shippingCents);
  });

  it('keeps the contract in cents in `floodCloud`: the key, the state and its history, the lines per unit, the address in parts, the amounts', () => {
    assert.deepEqual(doc['floodCloud'], {
      origin: 'public',
      apiKeyId,
      publicKey: publicKeyOf(apiKeyId, placeId, 'WEB-1042'),
      type: 'delivery',
      status: 'pending',
      statusHistory: [{ status: 'pending', at: NOW, by: 'integrator' }],
      version: 1,
      eventSeq: 7,
      address: { street: 'Via Roma 1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT', notes: 'Scala B', latitude: 45.46, longitude: 9.19 },
      lines: [
        { productId, quantity: 2, grossCents: 850, note: 'Ben cotta', modifiers: [{ productId: modifierId, type: 'add', quantity: 3, grossCents: 50 }, { productId: (doc['floodCloud'] as Document)['lines'][0].modifiers[1].productId, type: 'remove', quantity: 1, grossCents: 0 }, { productId: (doc['floodCloud'] as Document)['lines'][0].modifiers[2].productId, type: 'info', quantity: 2, grossCents: 0 }] },
        { productId: (doc['floodCloud'] as Document)['lines'][1].productId, quantity: 1, grossCents: 1, modifiers: [] },
      ],
      shippingCents: 300,
      discountCents: 29,
      totalCents: 2272,
      currency: 'EUR',
      priceMismatch: false,
    });
    assert.equal(publicKeyOf(apiKeyId, placeId, 'A|B'), `${apiKeyId.toHexString()}|${placeId.toHexString()}|A|B`);
  });

  it('leaves out what an order does not have: a table has no delivery type, no customer, no date, no note and keeps its seats; a payment without a date has the instant of the order', () => {
    const table = buildPublicOrderDocument(
      draft({ type: 'table', tableId: 'T-4', seats: 3, deliveryDate: null, customer: null, note: null, priceListId: null, shippingCents: 0, discountCents: 0, totalCents: 2201, payments: [{ id: 'p', method: 'cash', amountCents: 100, paidAt: null }] }),
      id,
      1,
      NOW,
    );
    assert.deepEqual([table['tableId'], table['deliveryDate'], 'deliveryType' in table, 'customer' in table, 'note' in table, 'priceListId' in table, table['prepaid']], ['T-4', null, false, false, false, false, false]);
    assert.deepEqual((table['floodCloud'] as Document)['seats'], 3);
    assert.equal('address' in (table['floodCloud'] as Document), false);
    assert.deepEqual(table['payments'], [{ id: 'p', date: NOW, type: 'cash', amount: 1 }]);
    const none = buildPublicOrderDocument(draft({ payments: [], customer: { name: null, telephone: null, email: null, address: null } }), id, 1, NOW);
    assert.deepEqual([none['prepaid'], 'customer' in none, none['payments']], [false, false, []]);
    const noAddress = buildPublicOrderDocument(draft({ customer: { name: 'A', telephone: null, email: null, address: { street: null, postcode: null, city: null, province: null, country: null, notes: null, latitude: null, longitude: null } } }), id, 1, NOW);
    assert.deepEqual(noAddress['customer'], { name: 'A' });
    assert.deepEqual((noAddress['floodCloud'] as Document)['address'], {});
    assert.equal(addressTextOf({ street: null, postcode: null, city: null, province: null, country: null, notes: null, latitude: 1, longitude: 2 }), null);
  });
});

describe('the reading of what `floodCloud` holds', () => {
  it('reads the lines, the address and the fields tolerantly, never past the limits', () => {
    assert.deepEqual(publicLinesOf(undefined), []);
    assert.deepEqual(publicLinesOf([null, { productId: productId, quantity: 1, grossCents: 5, note: 'n', modifiers: [{ productId, type: 'info', quantity: 2, grossCents: 0 }, { type: 'x' }, 7] }]), [
      { productId: null, quantity: null, grossCents: null, note: null, modifiers: [] },
      {
        productId: productId.toHexString(),
        quantity: 1,
        grossCents: 5,
        note: 'n',
        modifiers: [
          { productId: productId.toHexString(), type: 'info', quantity: 2, grossCents: 0 },
          { productId: null, type: null, quantity: null, grossCents: null },
          { productId: null, type: null, quantity: null, grossCents: null },
        ],
      },
    ]);
    assert.equal(publicLinesOf(Array.from({ length: 300 }, () => ({}))).length, 200);
    assert.equal(publicAddressOf(null), null);
    assert.deepEqual(publicAddressOf({ street: 'S', postcode: 'P', city: 'C', province: 'PR', country: 'IT', notes: 'N', latitude: 1.5, longitude: 'x' }), { street: 'S', postcode: 'P', city: 'C', province: 'PR', country: 'IT', notes: 'N', latitude: 1.5, longitude: null });
    const cloud = publicCloudOf({ floodCloud: { status: 'pending', type: 'table', version: 3, eventSeq: 9, seats: 2, shippingCents: 0, discountCents: 1, totalCents: 5, currency: 'EUR', priceMismatch: true, eta: NOW, reason: 'r', canceledBy: 'store', receivedAt: NOW } });
    assert.deepEqual(cloud, { status: 'pending', type: 'table', version: 3, eventSeq: 9, seats: 2, shippingCents: 0, discountCents: 1, totalCents: 5, currency: 'EUR', priceMismatch: true, eta: NOW.toISOString(), reason: 'r', canceledBy: 'store', receivedAt: NOW.toISOString() });
    assert.deepEqual(publicCloudOf({}), { status: null, type: null, version: null, eventSeq: null, seats: null, shippingCents: null, discountCents: null, totalCents: null, currency: null, priceMismatch: false, eta: null, reason: null, canceledBy: null, receivedAt: null });
  });
});

describe('the representation of an order for the store', () => {
  it('adds the fields of the public API to an order that came from it, `null` to the others, and takes `received` from the date', () => {
    const own = buildPublicOrderDocument(draft(), new ObjectId(), 4, NOW);
    const item = storeOrderItem(own);
    assert.deepEqual([item.origin, item.type, item.status, item.version, item.seats, item.shippingCents, item.discountCents, item.totalCents, item.currency, item.priceMismatch, item.eta, item.received, item.receivedAt, item.canceled], ['public', 'delivery', 'pending', 1, null, 300, 29, 2272, 'EUR', false, null, false, null, false]);
    assert.deepEqual(item.addressDetails, { street: 'Via Roma 1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT', notes: 'Scala B', latitude: 45.46, longitude: 9.19 });
    assert.equal(item.lines![0]!.modifiers[0]!.quantity, 3);
    assert.equal(item.lines![0]!.note, 'Ben cotta');
    assert.equal(item.deliveryType, 'delivery');
    const taken = storeOrderItem({ ...own, floodCloud: { ...(own['floodCloud'] as Document), receivedAt: NOW, eta: NOW, status: 'accepted' } });
    assert.deepEqual([taken.received, taken.receivedAt, taken.eta, taken.status], [true, NOW.toISOString(), NOW.toISOString(), 'accepted']);
    const legacy = storeOrderItem({ _id: new ObjectId(), received: true, provider: 'glovo', floodCloud: { storeOrderId: 'x', type: 'delivery', status: 'pending' } });
    assert.deepEqual([legacy.origin, legacy.type, legacy.status, legacy.version, legacy.seats, legacy.addressDetails, legacy.lines, legacy.shippingCents, legacy.discountCents, legacy.totalCents, legacy.currency, legacy.priceMismatch, legacy.eta, legacy.received], ['integration', null, null, null, null, null, null, null, null, null, null, null, null, true]);
  });
});

describe('the body of the change of the state', () => {
  it('refuses `pending`, an unknown key and a rejection without a reason, and takes the reason and the estimate when given', () => {
    assert.deepEqual(validate(statusBody, { status: 'accepted' }, '(body)'), { status: 'accepted' });
    assert.deepEqual(validate(statusBody, { status: 'rejected', reason: 'closed', eta: '2026-12-20T10:00:00.000Z' }, '(body)'), { status: 'rejected', reason: 'closed', eta: new Date('2026-12-20T10:00:00.000Z') });
    for (const bad of [{ status: 'pending' }, { status: 'rejected' }, { status: 'accepted', other: 1 }, { status: 'accepted', reason: 'two\nlines' }, {}]) {
      assert.throws(() => validate(statusBody, bad, '(body)'), { code: 'VALIDATION_ERROR' }, JSON.stringify(bad));
    }
    assert.throws(() => validate(statusBody, { status: 'rejected' }, '(body)'), (error: { details: Array<{ field: string; issue: string }> }) => error.details.some((detail) => detail.field === 'reason' && detail.issue === 'required'));
  });
});

describe('the indexes of the orders of the public API', () => {
  const groupId = new ObjectId();
  const right = { name: 'floodCloud.publicKey_1', unique: true, key: { 'floodCloud.publicKey': 1 }, partialFilterExpression: { 'floodCloud.publicKey': { $type: 'string' } } };

  function fakeDb(answer: (spec: Record<string, unknown>) => Promise<string>, calls: unknown[] = [], listed?: Array<Record<string, unknown>>): Db {
    return {
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer(key)),
        listIndexes: () => ({ toArray: async () => listed ?? [{ name: '_id_' }, right] }),
      }),
    } as unknown as Db;
  }

  it('creates the unique partial index and the supporting one, and says so only when the server lists the unique one as it must be', async () => {
    const calls: unknown[] = [];
    const logs = memoryLogger();
    assert.equal(await createPublicOrdersIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.deepEqual(calls, [
      ['integration_orders', { 'floodCloud.publicKey': 1 }, { name: 'floodCloud.publicKey_1', unique: true, partialFilterExpression: { 'floodCloud.publicKey': { $type: 'string' } } }],
      ['integration_orders', { 'floodCloud.apiKeyId': 1, updateDate: 1, _id: 1 }, { name: 'floodCloud.apiKeyId_1_updateDate_1__id_1', partialFilterExpression: { 'floodCloud.apiKeyId': { $type: 'objectId' } } }],
    ]);
    assert.deepEqual([PUBLIC_ORDERS_KEY_INDEX.options.name, PUBLIC_ORDERS_UPDATES_INDEX.options.name], ['floodCloud.publicKey_1', 'floodCloud.apiKeyId_1_updateDate_1__id_1']);
    assert.equal(await createPublicOrdersIndexes(fakeDb(async () => 'ok', [], [{ ...right, partialFilterExpression: { 'floodCloud.publicKey': { $type: 2 } } }]), groupId, logs.logger), true);
    const wrong = [{ ...right, key: { other: 1 } }, { ...right, partialFilterExpression: { 'floodCloud.publicKey': { $exists: true } } }, { ...right, unique: false }, { ...right, key: undefined }, { ...right, partialFilterExpression: undefined }];
    for (const listed of [[], [{ name: 'floodCloud.publicKey_1' }], ...wrong.map((index) => [index])]) {
      assert.equal(await createPublicOrdersIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('treats an index that is there as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    for (const codeName of ['IndexOptionsConflict', 'IndexBuildAlreadyInProgress', 'IndexKeySpecsConflict']) {
      assert.equal(await createPublicOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName, code: 85 }))), groupId, logs.logger), true);
    }
    assert.equal(await createPublicOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 })), [], [{ name: 'floodCloud.publicKey_1' }]), groupId, logs.logger), false);
    assert.equal(await createPublicOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createPublicOrdersIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), false);
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('asks once per group and process, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const calls: unknown[] = [];
    let fail = true;
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls) } as never;
    const guard = createPublicOrdersIndexGuard(databases, memoryLogger().logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false);
    assert.equal(calls.length, 1);
    fail = false;
    now += PUBLIC_ORDERS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 3);
    assert.equal(await createPublicOrdersIndexGuard(databases, memoryLogger().logger).ensure(principal, access), true, 'the clock defaults to the system one');
  });

  it('never rejects: a listing that fails, and a database that cannot be opened, are logged without the message of the server and tried again after the pause', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const logs = memoryLogger();
    const created = { collection: () => ({ createIndex: async () => 'ok', listIndexes: () => ({ toArray: () => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoNetworkError' })) }) }) };
    assert.equal(await createPublicOrdersIndexes(created as never, groupId, logs.logger), false);
    assert.ok(logs.lines.some((line) => /could not be checked/.test(line) && line.includes('MongoNetworkError')));
    const nameless = { collection: () => ({ createIndex: async () => 'ok', listIndexes: () => ({ toArray: () => Promise.reject(null) }) }) };
    assert.equal(await createPublicOrdersIndexes(nameless as never, groupId, logs.logger), false);
    const closed = createPublicOrdersIndexGuard({ group: () => { throw Object.assign(new Error('secret message'), { name: 'MongoNotConnectedError' }); } } as never, logs.logger, () => now);
    assert.equal(await closed.ensure(principal, access), false);
    assert.ok(logs.lines.some((line) => /checking the indexes of the orders of the public API failed/.test(line) && line.includes('MongoNotConnectedError')));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
    now += 1;
  });

  it('tells the refusal of a duplicate public key from any other duplicate key and from any other failure', () => {
    const duplicate = (extra: Record<string, unknown>, message = 'E11000 duplicate key') => Object.assign(new MongoServerError({ message, code: 11000 }), extra);
    assert.equal(isPublicKeyTaken(duplicate({ keyPattern: { 'floodCloud.publicKey': 1 } })), true);
    assert.equal(isPublicKeyTaken(duplicate({ keyPattern: { _id: 1 } })), false);
    assert.equal(isPublicKeyTaken(duplicate({}, 'E11000 duplicate key error index: floodCloud.publicKey_1 dup key')), true);
    assert.equal(isPublicKeyTaken(duplicate({}, 'E11000 duplicate key error index: _id_ dup key')), false);
    assert.equal(isPublicKeyTaken(new MongoServerError({ message: 'x', code: 13 })), false);
    assert.equal(isPublicKeyTaken(new Error('E11000 floodCloud.publicKey_1')), false);
    assert.equal(isPublicKeyTaken(null), false);
  });
});

describe('the repository of the orders of the public API', () => {
  const principal = principalOf('SA', {});
  const orderId = new ObjectId();

  it('refuses a read without a scope, and a scope names the origin and what narrows it', () => {
    assert.throws(() => publicOrdersFilter({}), /needs a point of sale, some places or a key/);
    assert.deepEqual(publicOrdersFilter({ placeId }), { $and: [{ 'floodCloud.origin': 'public' }, { placeId }] });
    assert.deepEqual(publicOrdersFilter({ placeIds: [placeId], apiKeyId }), { $and: [{ 'floodCloud.origin': 'public' }, { placeId: { $in: [placeId] } }, { 'floodCloud.apiKeyId': apiKeyId }, { 'floodCloud.apiKeyId': { $type: 'objectId' } }] });
  });

  it('refuses to insert a document with a field this backend does not own', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const repository = createPublicOrdersRepository({ group: () => ({ collection: () => ({ insertOne: async () => ({}) }) }) } as never);
    await assert.rejects(repository.insert(principal, access, { _id: orderId, requestRaw: {} }, {} as never), /do not own the field requestRaw/);
  });

  it('answers 503 when a read or the change exceeds its time limit, and gives the session to the ones that run in a transaction', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const expired = () => Promise.reject(new MongoServerError({ message: 'exceeded time limit', code: 50 }));
    const unavailable = { code: 'SERVICE_UNAVAILABLE' };
    const slow = createPublicOrdersRepository({ group: () => ({ collection: () => ({ findOne: expired, findOneAndUpdate: expired }) }) } as never);
    await assert.rejects(slow.findOne(principal, access, { placeId }, orderId), unavailable);
    await assert.rejects(slow.change(principal, access, { placeId }, orderId, { from: ['pending'], to: 'accepted', by: 'store', now: NOW }), unavailable);
    const seen: Array<Record<string, unknown>> = [];
    const repository = createPublicOrdersRepository({
      group: () => ({
        collection: () => ({
          findOne: async (_filter: unknown, options: Record<string, unknown>) => (seen.push(options), null),
          findOneAndUpdate: async (_filter: unknown, _update: unknown, options: Record<string, unknown>) => (seen.push(options), null),
          updateOne: async (_filter: unknown, _update: unknown, options: Record<string, unknown>) => (seen.push(options), {}),
        }),
      }),
    } as never);
    const session = { id: 'session' } as never;
    await repository.findOne(principal, access, { placeId }, orderId, session);
    await repository.findOne(principal, access, { placeId }, orderId);
    await repository.change(principal, access, { placeId }, orderId, { from: ['pending'], to: 'accepted', by: 'store', now: NOW }, session);
    await repository.change(principal, access, { placeId }, orderId, { from: ['pending'], to: 'accepted', by: 'store', now: NOW });
    await repository.setEventSeq(principal, access, { placeId }, orderId, 3, session);
    assert.deepEqual(seen.map((options) => options['session'] ?? null), [session, null, session, null, session]);
  });

  it('builds a change whose every text of the client is a literal and that does not touch what it is not given', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const calls: Array<{ filter: Document; update: Document[] }> = [];
    const repository = createPublicOrdersRepository({ group: () => ({ collection: () => ({ findOneAndUpdate: async (filter: Document, update: Document[]) => (calls.push({ filter, update }), null) }) }) } as never);
    await repository.change(principal, access, { placeId }, orderId, { from: ['pending', 'accepted'], to: 'canceled', by: 'integrator', now: NOW, reason: '$dangerous', eta: NOW, markReceived: true });
    await repository.change(principal, access, { placeId }, orderId, { from: ['ready'], to: 'completed', by: 'store', now: NOW });
    const [canceled, completed] = calls.map((call) => call.update[0]!['$set'] as Document);
    assert.deepEqual(calls[0]!.filter, { $and: [{ $and: [{ _id: orderId }, { $and: [{ 'floodCloud.origin': 'public' }, { placeId }] }] }, { 'floodCloud.status': { $in: ['pending', 'accepted'] } }] });
    assert.deepEqual([canceled!['canceled'], canceled!['floodCloud.canceledBy'], canceled!['floodCloud.reason'], canceled!['floodCloud.eta'], canceled!['floodCloud.status']], [true, { $literal: 'integrator' }, { $literal: '$dangerous' }, { $literal: NOW }, { $literal: 'canceled' }]);
    assert.deepEqual(canceled!['floodCloud.receivedAt'], { $ifNull: ['$floodCloud.receivedAt', { $literal: NOW }] });
    for (const name of ['canceled', 'floodCloud.canceledBy', 'floodCloud.reason', 'floodCloud.eta', 'floodCloud.receivedAt']) {
      assert.equal(name in completed!, false, name);
    }
    assert.equal('received' in canceled! || 'received' in completed!, false);
  });
});
