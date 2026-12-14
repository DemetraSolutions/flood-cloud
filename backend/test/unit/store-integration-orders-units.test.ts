import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { integrationOrderFilter, integrationOrdersFilter, integrationOrdersPerimeter } from '../../src/modules/integration-orders/integration-orders.filters.ts';
import { keyFilter, orderKey, providerFilter, providerIdOf } from '../../src/modules/store-integration-orders/store-integration-orders.document.ts';
import { INTEGRATION_ORDERS_INDEX_RETRY_MS, INTEGRATION_ORDERS_KEY_INDEX, INTEGRATION_ORDERS_LIST_INDEX, INTEGRATION_ORDERS_PLACE_INDEX, createIntegrationOrdersIndexGuard, createIntegrationOrdersIndexes } from '../../src/modules/store-integration-orders/store-integration-orders.indexes.ts';
import { createStoreIntegrationOrdersRepository } from '../../src/modules/store-integration-orders/store-integration-orders.repository.ts';
import { createStoreIntegrationOrdersService } from '../../src/modules/store-integration-orders/store-integration-orders.service.ts';
import type { StoreIntegrationOrdersRepository } from '../../src/modules/store-integration-orders/store-integration-orders.repository.ts';
import type { PublicOrderChange, PublicOrdersRepository } from '../../src/modules/public-orders/public-orders.repository.ts';
import { STATUS_ATTEMPTS } from '../../src/modules/store-integration-orders/store-integration-orders.service.ts';
import { optionalReceiptBody } from '../../src/modules/store-integration-orders/store-integration-orders.schemas.ts';

describe('the perimeter of the orders of the integrations', () => {
  const id = new ObjectId();
  it('is the whole group for the wide scopes, the places of the scope for a company and a place administrator, and nothing for the others', () => {
    for (const kind of ['platform', 'dealer', 'group'] as const) {
      assert.deepEqual(integrationOrdersPerimeter({ kind, groupIds: new Set(), groupId: id } as never), {});
    }
    for (const kind of ['companies', 'places'] as const) {
      assert.deepEqual(integrationOrdersPerimeter({ kind, groupId: id, companyIds: [], placeIds: [id] } as never), { placeId: { $in: [id, id.toHexString()] } });
    }
    for (const scope of [{ kind: 'none' }, { kind: 'store', groupId: id, companyId: id, placeId: id }]) {
      assert.deepEqual(integrationOrdersPerimeter(scope as never), { _id: { $in: [] } });
    }
    assert.deepEqual(integrationOrderFilter({ kind: 'group', groupId: id }, id), { $and: [{}, { _id: { $type: 'objectId' } }, { _id: id }] });
    assert.deepEqual(integrationOrdersFilter({ kind: 'group', groupId: id }, {}, null), { $and: [{}, { _id: { $type: 'objectId' } }] });
  });
});

describe('the filters of the orders of one point of sale', () => {
  it('always contain the point of sale, and refuse a value that is not an ObjectId', () => {
    const place = new ObjectId();
    assert.deepEqual(keyFilter(place, 'o1'), { placeId: { $in: [place, place.toHexString()] }, 'floodCloud.key': { $eq: `${place.toHexString()}|o1`, $type: 'string' } });
    const order = new ObjectId();
    assert.deepEqual(providerFilter(place, order), { _id: order, placeId: { $in: [place, place.toHexString()] }, 'floodCloud.key': { $not: { $type: 'string' } } });
    for (const bad of [undefined, null, 'abc', place.toHexString(), {}]) {
      assert.throws(() => keyFilter(bad as never, 'o1'), /needs the id of one point of sale/);
      assert.throws(() => providerFilter(bad as never, order), /needs the id of one point of sale/);
    }
    assert.equal(orderKey(place, 'x'), `${place.toHexString()}|x`);
    assert.deepEqual([providerIdOf('0e0000000000000000000001')?.toHexString(), providerIdOf('0e000000000000000000000'), providerIdOf('zz')], ['0e0000000000000000000001', null, null]);
  });
});

describe('the indexes of the orders of the integrations', () => {
  const groupId = new ObjectId();
  const right = { name: 'floodCloud.key_1', unique: true, key: { 'floodCloud.key': 1 }, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } };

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
    assert.equal(await createIntegrationOrdersIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.deepEqual(calls, [
      ['integration_orders', { 'floodCloud.key': 1 }, { name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }],
      ['integration_orders', { placeId: 1, insertDate: -1 }, { name: 'placeId_1_insertDate_-1' }],
      ['integration_orders', { placeId: 1, _id: 1 }, { name: 'placeId_1__id_1' }],
    ]);
    assert.deepEqual([INTEGRATION_ORDERS_KEY_INDEX.options.name, INTEGRATION_ORDERS_PLACE_INDEX.options.name, INTEGRATION_ORDERS_LIST_INDEX.options.name], ['floodCloud.key_1', 'placeId_1_insertDate_-1', 'placeId_1__id_1']);
    assert.equal(await createIntegrationOrdersIndexes(fakeDb(async () => 'ok', [], [{ ...right, partialFilterExpression: { 'floodCloud.key': { $type: 2 } } }]), groupId, logs.logger), true);
    const wrong = [{ ...right, key: { other: 1 } }, { ...right, partialFilterExpression: { 'floodCloud.key': { $exists: true } } }, { ...right, unique: false }, { ...right, key: undefined }, { ...right, partialFilterExpression: undefined }];
    for (const listed of [[], [{ name: 'floodCloud.key_1' }], ...wrong.map((index) => [index])]) {
      assert.equal(await createIntegrationOrdersIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('treats an index that is there as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    for (const codeName of ['IndexOptionsConflict', 'IndexBuildAlreadyInProgress', 'IndexKeySpecsConflict']) {
      assert.equal(await createIntegrationOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName, code: 85 }))), groupId, logs.logger), true);
    }
    assert.equal(await createIntegrationOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 })), [], [{ name: 'floodCloud.key_1' }]), groupId, logs.logger), false);
    assert.equal(await createIntegrationOrdersIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createIntegrationOrdersIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), false);
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('asks once per group and process, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const calls: unknown[] = [];
    let fail = true;
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls) } as never;
    const guard = createIntegrationOrdersIndexGuard(databases, memoryLogger().logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false);
    assert.equal(calls.length, 1);
    fail = false;
    now += INTEGRATION_ORDERS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 4);
    assert.equal(await createIntegrationOrdersIndexGuard(databases, memoryLogger().logger).ensure(principal, access), true, 'the clock defaults to the system one');
  });

  it('never rejects when the listing of the indexes fails after a conflict: the failure is logged without the message of the server and tried again after the pause', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    let broken = true;
    const db = {
      collection: () => ({
        createIndex: () => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 })),
        listIndexes: () => ({ toArray: () => (broken ? Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoNetworkError' })) : Promise.resolve([right])) }),
      }),
    };
    const logs = memoryLogger();
    const guard = createIntegrationOrdersIndexGuard({ group: () => db } as never, logs.logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    assert.ok(logs.lines.some((line) => /could not be checked/.test(line) && line.includes('MongoNetworkError')));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
    broken = false;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause');
    now += INTEGRATION_ORDERS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    const nameless = createIntegrationOrdersIndexGuard({ group: () => ({ collection: () => ({ ...db.collection(), listIndexes: () => ({ toArray: () => Promise.reject(null) }) }) }) } as never, logs.logger, () => now);
    assert.equal(await nameless.ensure(principal, access), false, 'a failure without a name');
    // The same when the indexes were created and only the listing fails (the path of the onboarding, which calls the creation directly).
    const created = { collection: () => ({ createIndex: async () => 'ok', listIndexes: () => ({ toArray: () => Promise.reject(new Error('secret message')) }) }) };
    assert.equal(await createIntegrationOrdersIndexes(created as never, groupId, logs.logger), false);
    // And when the database of the group cannot be opened at all: reported by the guard, never a rejection.
    const closed = createIntegrationOrdersIndexGuard({ group: () => { throw Object.assign(new Error('secret message'), { name: 'MongoNotConnectedError' }); } } as never, logs.logger, () => now);
    assert.equal(await closed.ensure(principal, access), false);
    assert.ok(logs.lines.some((line) => /checking the indexes of the orders of the integrations failed/.test(line) && line.includes('MongoNotConnectedError')));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });
});

describe('the repository of the orders of the integrations', () => {
  it('refuses to write a field this backend does not own', async () => {
    const principal = principalOf('SA', {});
    const access = (await accessFor(principal, principal.groupId!))!;
    const repository = createStoreIntegrationOrdersRepository({ group: () => ({ collection: () => ({ findOneAndUpdate: async () => ({ value: null }) }) }) } as never);
    const place = new ObjectId();
    await assert.rejects(repository.write(principal, access, place, 'o', { set: { requestRaw: {} }, unset: [] }, new Date()), /do not own the field requestRaw/);
    await assert.rejects(repository.write(principal, access, place, 'o', { set: {}, unset: ['requestRaw'] }, new Date()), /do not own the field requestRaw/);
    await assert.rejects(repository.write(principal, access, place, 'o', { set: { a: 1 }, unset: [] }, new Date()), /do not own the field a/);
  });
});

describe('the time limit of the writes of the orders of the integrations', () => {
  it('answers 503 when a write, a receipt or a deletion exceeds its time limit, and rethrows any other failure unchanged', async () => {
    const principal = principalOf('SA', {});
    const access = (await accessFor(principal, principal.groupId!))!;
    const place = new ObjectId();
    const hexId = new ObjectId().toHexString();
    const expired = () => Promise.reject(new MongoServerError({ message: 'exceeded time limit', code: 50 }));
    const unavailable = { code: 'SERVICE_UNAVAILABLE' };
    // A collection whose `method` answers `{ value: null }` (or no match) the first `ok` times and then exceeds its time limit.
    const after = (method: 'findOneAndUpdate' | 'updateOne', ok: number, lookup: () => Promise<unknown> = async () => null) => {
      let calls = 0;
      const answer = method === 'updateOne' ? { matchedCount: 0 } : { value: null };
      return createStoreIntegrationOrdersRepository({ group: () => ({ collection: () => ({ [method]: async () => (++calls <= ok ? answer : expired()), findOne: lookup }) }) } as never);
    };
    const write = (repository: StoreIntegrationOrdersRepository, id: string) => repository.write(principal, access, place, id, { set: {}, unset: [] }, new Date());
    // The three steps of a write: the key, the order of a provider (a hexadecimal id) and the creation.
    await assert.rejects(write(after('findOneAndUpdate', 0), 'plain'), unavailable);
    await assert.rejects(write(after('findOneAndUpdate', 1), hexId), unavailable);
    await assert.rejects(write(after('findOneAndUpdate', 2), hexId), unavailable);
    // And the lookup that tells whether the id is the one of an order of the public API, between the order of a provider and the creation.
    await assert.rejects(write(after('findOneAndUpdate', 2, expired), hexId), unavailable);
    // The two steps of a receipt.
    const receipt = (repository: StoreIntegrationOrdersRepository, id: string) => repository.receipt(principal, access, place, id, undefined, undefined, new Date());
    await assert.rejects(receipt(after('updateOne', 0), 'plain'), unavailable);
    await assert.rejects(receipt(after('updateOne', 1), hexId), unavailable);
    await assert.rejects(receipt(after('updateOne', 2, expired), hexId), unavailable);
    const broken = createStoreIntegrationOrdersRepository({ group: () => ({ collection: () => ({ findOneAndUpdate: () => Promise.reject(new MongoServerError({ message: 'x', code: 11000 })) }) }) } as never);
    await assert.rejects(broken.write(principal, access, place, 'plain', { set: {}, unset: [] }, new Date()), (error) => error instanceof MongoServerError && error.code === 11000);
  });
});

describe('the service of the orders of the integrations, with the repository replaced', () => {
  const place = new ObjectId();
  const store = { placeId: place, scope: { kind: 'store', groupId: new ObjectId(), companyId: new ObjectId(), placeId: place }, keyId: new ObjectId() };
  const duplicate = () => new MongoServerError({ message: 'E11000 secret', code: 11000 });
  const stored = { _id: new ObjectId(), floodCloud: { storeOrderId: 'o' } };
  const body = { products: [{ productId: new ObjectId(), price: 1, qt: 1 }] };
  const build = (write: StoreIntegrationOrdersRepository['write'], ensure = true) => {
    const repository = { write } as unknown as StoreIntegrationOrdersRepository;
    const service = createStoreIntegrationOrdersService({ databases: {} as never, indexes: { ensure: async () => ensure }, now: () => 1_000, repositoryOver: () => repository });
    return (service.put as (ctx: unknown, id: string, body: unknown) => ReturnType<typeof service.put>).bind(null, { store, access: {} });
  };

  it('repeats a write that met a duplicate key once, and refuses with 409 when the key is still held', async () => {
    let calls = 0;
    const retried = await build(async () => (++calls === 1 ? Promise.reject(duplicate()) : { document: stored, created: false }))('o', body);
    assert.deepEqual([calls, retried.created, retried.item.storeOrderId], [2, false, 'o']);
    calls = 0;
    await assert.rejects(build(async () => (calls++, Promise.reject(duplicate())))('o', body), (error: { code: string; details: unknown }) => error.code === 'CONFLICT' && JSON.stringify(error.details).includes('orderConflict'));
    assert.equal(calls, 2);
    await assert.rejects(build(async () => Promise.reject(new Error('boom')))('o', body), /boom/);
    let again = 0;
    await assert.rejects(build(async () => (++again === 1 ? Promise.reject(duplicate()) : Promise.reject(new Error('second'))))('o', body), /second/);
    await assert.rejects(build(async () => ({ document: stored, created: true }), false)('o', body), (error: { code: string }) => error.code === 'SERVICE_UNAVAILABLE');
  });
});

describe('the optional body of the receipt', () => {
  it('is `{}` when there is no body and validated otherwise', () => {
    const res = { locals: {} as Record<string, unknown> };
    let nexts = 0;
    optionalReceiptBody({ body: undefined } as never, res as never, (() => nexts++) as never);
    assert.deepEqual([res.locals['input'], nexts], [{ body: {} }, 1]);
    const other = { locals: {} as Record<string, unknown> };
    optionalReceiptBody({ body: { outcome: 'applied' } } as never, other as never, (() => nexts++) as never);
    assert.deepEqual([other.locals['input'], nexts], [{ body: { outcome: 'applied' } }, 2]);
  });
});

describe('the orders of the public API in the service of the store, with the repositories replaced', () => {
  const place = new ObjectId();
  const store = { placeId: place, scope: { kind: 'store', groupId: new ObjectId(), companyId: new ObjectId(), placeId: place }, keyId: new ObjectId() };
  const NOW = Date.parse('2026-12-14T18:00:00.000Z');
  const orderId = new ObjectId();
  const pub = (status: string | undefined, extra: Record<string, unknown> = {}, type: string | null = 'delivery') => ({ _id: orderId, floodCloud: { origin: 'public', ...(status === undefined ? {} : { status }), type, ...extra } });
  const FUTURE = new Date(NOW + 60_000);

  /** A service whose reads answer from `reads` in turn (the last one repeats) and whose changes answer from `changes` in turn (`null` is a lost race). */
  function build(reads: Array<Record<string, unknown> | null>, changes: Array<Record<string, unknown> | null> = [{}], over: Partial<StoreIntegrationOrdersRepository> = {}) {
    let read = 0;
    let change = 0;
    const made: PublicOrderChange[] = [];
    const repository = { findOne: async () => reads[Math.min(read++, reads.length - 1)] ?? null, ...over } as unknown as StoreIntegrationOrdersRepository;
    const publicOrders = { change: async (_c: unknown, _a: unknown, _s: unknown, _id: unknown, spec: PublicOrderChange) => (made.push(spec), changes[Math.min(change++, changes.length - 1)] ?? null) } as unknown as PublicOrdersRepository;
    const service = createStoreIntegrationOrdersService({ databases: {} as never, indexes: { ensure: async () => true }, now: () => NOW, repositoryOver: () => repository, publicOrdersOver: () => publicOrders });
    const status = (body: Record<string, unknown>, id = 'o') => (service.setStatus as (ctx: unknown, id: string, body: unknown) => Promise<void>)({ store, access: {} }, id, body);
    return { service, status, made, reads: () => read };
  }
  const refuses = (promise: Promise<unknown>, code: string, detail?: string) => assert.rejects(promise, (error: { code: string; details?: unknown }) => error.code === code && (detail === undefined || JSON.stringify(error.details).includes(detail)));

  it('moves an order as the store, on the state it was read in, and passes the reason and the estimate', async () => {
    const { status, made } = build([pub('pending')]);
    await status({ status: 'rejected', reason: 'closed', eta: FUTURE });
    assert.deepEqual(made, [{ from: ['pending'], to: 'rejected', by: 'store', now: new Date(NOW), markReceived: true, reason: 'closed', eta: FUTURE }]);
    const plain = build([pub('accepted')]);
    await plain.status({ status: 'ready' });
    assert.deepEqual(plain.made, [{ from: ['accepted'], to: 'ready', by: 'store', now: new Date(NOW), markReceived: true }]);
  });

  it('refuses an estimate that is not in the future, an order that does not exist, one of a provider, a broken one, a canceled one and a move the table does not allow', async () => {
    await refuses(build([pub('pending')]).status({ status: 'accepted', eta: new Date(NOW) }), 'VALIDATION_ERROR', 'minimum');
    await refuses(build([null]).status({ status: 'accepted' }), 'NOT_FOUND');
    await refuses(build([{ _id: orderId, provider: 'glovo' }]).status({ status: 'accepted' }), 'CONFLICT', 'notPublic');
    await refuses(build([pub(undefined)]).status({ status: 'accepted' }), 'CONFLICT', 'invalidTransition');
    await refuses(build([pub('pending', {}, null)]).status({ status: 'accepted' }), 'CONFLICT', 'invalidTransition');
    await refuses(build([pub('canceled')]).status({ status: 'accepted' }), 'CONFLICT', '"canceled"');
    await refuses(build([pub('completed')]).status({ status: 'preparing' }), 'CONFLICT', 'invalidTransition');
    await refuses(build([pub('ready', {}, 'pickup')]).status({ status: 'outForDelivery' }), 'CONFLICT', 'invalidTransition');
    const never = build([pub('canceled')]);
    await refuses(never.status({ status: 'accepted' }), 'CONFLICT');
    assert.deepEqual(never.made, []);
  });

  it('writes nothing when the order is in the state already, except a new estimate of an order that is still open', async () => {
    const same = build([pub('accepted', { eta: FUTURE })]);
    await same.status({ status: 'accepted' });
    await same.status({ status: 'accepted', eta: FUTURE });
    await build([pub('canceled')]).status({ status: 'canceled' });
    await build([pub('completed', { eta: FUTURE })]).status({ status: 'completed', eta: new Date(NOW + 120_000) });
    assert.deepEqual(same.made, []);
    const other = new Date(NOW + 120_000);
    const moved = build([pub('accepted', { eta: FUTURE })]);
    await moved.status({ status: 'accepted', eta: other });
    assert.deepEqual(moved.made, [{ from: ['accepted'], to: 'accepted', by: 'store', now: new Date(NOW), markReceived: true, eta: other }]);
    const first = build([pub('accepted')]);
    await first.status({ status: 'accepted', eta: other });
    assert.equal(first.made.length, 1);
  });

  it('decides again on the state the order has now when another write moved it first, and gives up after a few turns', async () => {
    const lost = build([pub('pending'), pub('canceled')], [null]);
    await refuses(lost.status({ status: 'accepted' }), 'CONFLICT', '"canceled"');
    assert.equal(lost.made.length, 1);
    const won = build([pub('accepted'), pub('preparing')], [null, {}]);
    await won.status({ status: 'completed' });
    assert.deepEqual(won.made.map((spec) => [spec.from, spec.to]), [[['accepted'], 'completed'], [['preparing'], 'completed']]);
    const gone = build([pub('pending'), null], [null]);
    await refuses(gone.status({ status: 'accepted' }), 'NOT_FOUND');
    const always = build([pub('pending')], [null]);
    await refuses(always.status({ status: 'accepted' }), 'CONFLICT', 'invalidTransition');
    assert.equal(always.made.length, STATUS_ATTEMPTS);
  });

  it('refuses with 409 to replace or take in charge an order of the public API, and tells an order that is not there', async () => {
    const put = (result: unknown) => build([], [], { write: async () => result, receipt: async () => result } as never);
    const ctx = { store, access: {} };
    const body = { products: [{ productId: new ObjectId(), price: 1, qt: 1 }] };
    const writes = put(null).service;
    await refuses(writes.put(ctx as never, 'x', body as never), 'CONFLICT', 'publicOrder');
    await refuses(put('public').service.receipt(ctx as never, 'x', {}), 'CONFLICT', 'publicOrder');
    await refuses(put('missing').service.receipt(ctx as never, 'x', {}), 'NOT_FOUND');
    await put('done').service.receipt(ctx as never, 'x', {});
  });

  it('cancels, never deletes, an order of the public API on a deletion, by the id of an order, and does nothing else for another id', async () => {
    const removed: string[] = [];
    const { service, made } = build([], [{}], { remove: async (_c: unknown, _a: unknown, _p: unknown, id: string) => void removed.push(id) } as never);
    const ctx = { store, access: {} } as never;
    await service.remove(ctx, 'plain-id');
    assert.deepEqual([removed, made], [['plain-id'], []]);
    await service.remove(ctx, orderId.toHexString());
    assert.deepEqual(made, [{ from: ['pending', 'accepted', 'preparing', 'ready', 'outForDelivery'], to: 'canceled', by: 'store', now: new Date(NOW), markReceived: true }]);
  });
});
