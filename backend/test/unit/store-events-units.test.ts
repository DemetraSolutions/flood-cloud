import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { ClientSession, Db } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { STORE_EVENTS_INDEX_RETRY_MS, STORE_EVENTS_SEQ_INDEX, STORE_EVENTS_TTL_INDEX, createStoreEventsIndexGuard, createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { resourceKindOf } from '../../src/modules/store-events/store-events.document.ts';
import { createStoreEventsService } from '../../src/modules/store-events/store-events.service.ts';
import { recordStoreEvent } from '../../src/modules/store-events/store-events.record.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import type { StoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import { createStoreIntegrationOrdersRepository } from '../../src/modules/store-integration-orders/store-integration-orders.repository.ts';
import { createStoreTableReservationsRepository } from '../../src/modules/store-table-reservations/store-table-reservations.repository.ts';
import type { Databases } from '../../src/db/databases.ts';

describe('the kind of resource of an event', () => {
  it('is derived from the type', () => {
    assert.deepEqual((['order.created', 'order.canceled', 'tableReservation.created', 'tableReservation.updated', 'tableReservation.canceled', 'tableQrKey.rotated', 'tableQr.tableRegenerated'] as const).map(resourceKindOf), ['order', 'order', 'tableReservation', 'tableReservation', 'tableReservation', 'tableQr', 'tableQr']);
  });
});

describe('the indexes of the events of the stores', () => {
  const groupId = new ObjectId();
  const right = { name: 'placeId_1_seq_1', unique: true, key: { placeId: 1, seq: 1 } };
  const ttl = { name: 'occurredAt_1', expireAfterSeconds: 1_209_600, key: { occurredAt: 1 } };

  function fakeDb(answer: (key: Record<string, unknown>) => Promise<string>, calls: unknown[] = [], listed?: Array<Record<string, unknown>> | Error): Db {
    return {
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer(key)),
        listIndexes: () => ({
          toArray: async () => {
            if (listed instanceof Error) {
              throw listed;
            }
            return listed ?? [{ name: '_id_' }, right, ttl];
          },
        }),
      }),
    } as unknown as Db;
  }

  it('creates the unique index and the TTL one, and says so only when the server lists the unique one as it must be', async () => {
    const calls: unknown[] = [];
    const logs = memoryLogger();
    assert.equal(await createStoreEventsIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.deepEqual(calls, [
      ['store_events', { placeId: 1, seq: 1 }, { name: 'placeId_1_seq_1', unique: true }],
      ['store_events', { occurredAt: 1 }, { name: 'occurredAt_1', expireAfterSeconds: 1_209_600 }],
    ]);
    assert.deepEqual([STORE_EVENTS_SEQ_INDEX.options.name, STORE_EVENTS_TTL_INDEX.options.expireAfterSeconds, STORE_EVENTS_INDEX_RETRY_MS], ['placeId_1_seq_1', 1_209_600, 600_000]);
    assert.equal(logs.events.length, 0);
    const wrong = [{ ...right, key: { seq: 1 } }, { ...right, unique: false }, { ...right, key: undefined }, { ...right, partialFilterExpression: { seq: { $exists: true } } }];
    for (const listed of [[], [{ name: 'placeId_1_seq_1' }], ...wrong.map((index) => [index])]) {
      assert.equal(await createStoreEventsIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('reports a TTL index that is missing or keeps the events for another time, and goes on: only the unique one decides', async () => {
    for (const listed of [[right], [right, { ...ttl, expireAfterSeconds: 60 }], [right, { ...ttl, partialFilterExpression: {} }], [right, { ...ttl, key: { seq: 1 } }]]) {
      const logs = memoryLogger();
      assert.equal(await createStoreEventsIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), true);
      assert.deepEqual(logs.events.map((event) => event['index']), ['occurredAt_1']);
    }
    const calls: unknown[] = [];
    await createStoreEventsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('x'), { codeName: 'IndexOptionsConflict' })), calls), groupId, memoryLogger().logger);
    assert.equal(calls.length, 2, 'the failure of the first index does not stop the second');
  });

  it('treats an index that is there as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    for (const codeName of ['IndexOptionsConflict', 'IndexBuildAlreadyInProgress', 'IndexKeySpecsConflict']) {
      assert.equal(await createStoreEventsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName, code: 85 }))), groupId, logs.logger), true);
    }
    assert.equal(await createStoreEventsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict' })), [], []), groupId, logs.logger), false);
    assert.equal(await createStoreEventsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 })), [], []), groupId, logs.logger), false);
    assert.equal(await createStoreEventsIndexes(fakeDb(async () => 'ok', [], new Error('secret listing')), groupId, logs.logger), false);
    assert.equal(logs.lines.some((line) => line.includes('secret')), false);
    assert.ok(logs.events.some((event) => event['errorCode'] === 13 && event['groupId'] === groupId.toHexString()));
  });

  it('builds a guard that creates once per group, and again after the pause when it failed', async () => {
    const logs = memoryLogger();
    let now = 1_000;
    let creates = 0;
    let broken = true;
    const databases = { group: () => (broken ? (() => { throw Object.assign(new Error('secret'), { name: 'MongoNetworkError' }); })() : fakeDb(async () => { creates += 1; return 'ok'; })) } as unknown as Databases;
    const guard = createStoreEventsIndexGuard(databases, logs.logger, () => now);
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    assert.equal(await guard.ensure(principal, access), false);
    assert.ok(logs.events.some((event) => event['errorName'] === 'MongoNetworkError' && event['groupId'] === groupId.toHexString()));
    broken = false;
    now += STORE_EVENTS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(creates > 0, true);
    const defaultClock = createStoreEventsIndexGuard(databases, logs.logger);
    assert.equal(await defaultClock.ensure(principal, access), true);
  });
});

describe('the service of the events, with the repositories replaced', () => {
  const placeId = new ObjectId();
  const groupId = new ObjectId();
  const store = { keyId: new ObjectId(), groupId, companyId: new ObjectId(), placeId, scope: { kind: 'store', groupId, companyId: new ObjectId(), placeId } } as never;
  const access = { groupId } as never;
  const ctx = { store, access };
  const failure = (name: string) => Object.assign(new Error('the secret message of the server'), { name });
  const repository = (overrides: Partial<StoreEventsRepository> = {}): StoreEventsRepository => ({
    lastSeq: async () => 0,
    list: async () => [],
    eventTime: async () => null,
    announce: async () => undefined,
    markSeen: async () => undefined,
    acknowledged: async () => null,
    presences: async () => [],
    acknowledge: async () => undefined,
    openChannel: async () => 1,
    releaseChannel: async () => undefined,
    invalidateChannel: async () => undefined,
    setCapability: async () => undefined,
    resetCapabilities: async () => undefined,
    channelStates: async () => [],
    watchChannels: () => {
      throw new Error('not watched here');
    },
    ...overrides,
  });
  const build = (over: Partial<StoreEventsRepository>, logs = memoryLogger(), now = () => 1_000_000_000_123) => ({ logs, service: createStoreEventsService({ databases: {} as Databases, logger: logs.logger, now, repositoryOver: () => repository(over) }) });

  it('announces once when it works, repeats once when it fails, and logs only the ids and the name when it fails twice, never rejecting', async () => {
    let calls = 0;
    const once = build({ announce: async () => { calls += 1; } });
    await once.service.announce(groupId, placeId, 3);
    assert.equal(calls, 1);
    let attempts = 0;
    const flaky = build({ announce: async () => { attempts += 1; if (attempts === 1) { throw failure('MongoNetworkError'); } } });
    await flaky.service.announce(groupId, placeId, 3);
    assert.deepEqual([attempts, flaky.logs.events.length], [2, 0]);
    let tries = 0;
    const broken = build({ announce: async () => { tries += 1; throw failure('MongoNetworkError'); } });
    await broken.service.announce(groupId, placeId, 3);
    assert.equal(tries, 2);
    assert.equal(broken.logs.events.length, 1);
    assert.deepEqual([broken.logs.events[0]!['groupId'], broken.logs.events[0]!['placeId'], broken.logs.events[0]!['errorName']], [groupId.toHexString(), placeId.toHexString(), 'MongoNetworkError']);
    assert.equal(broken.logs.lines.join().includes('secret'), false);
    const nothing = build({ announce: () => Promise.reject(null) });
    await nothing.service.announce(groupId, placeId, 3);
    assert.equal(nothing.logs.events[0]!['errorName'], 'undefined');
  });

  it('invalidates the channel of a place, and logs only the id and the name when it fails, never rejecting', async () => {
    const seen: ObjectId[] = [];
    const fine = build({ invalidateChannel: async (id) => void seen.push(id) });
    await fine.service.invalidate(placeId);
    assert.deepEqual([seen, fine.logs.events.length], [[placeId], 0]);
    const broken = build({ invalidateChannel: async () => { throw failure('MongoNetworkError'); } });
    await broken.service.invalidate(placeId);
    assert.deepEqual([broken.logs.events[0]!['placeId'], broken.logs.events[0]!['errorName']], [placeId.toHexString(), 'MongoNetworkError']);
    assert.equal(broken.logs.lines.join().includes('secret'), false);
    let attempts = 0;
    const second = build({ invalidateChannel: async () => { attempts += 1; if (attempts === 1) { throw failure('MongoNetworkError'); } } });
    await second.service.invalidate(placeId);
    assert.deepEqual([attempts, second.logs.events.length], [2, 0], 'a passing failure is repeated once and not logged');
    const nothing = build({ invalidateChannel: () => Promise.reject(null) });
    await nothing.service.invalidate(placeId);
    assert.equal(nothing.logs.events[0]!['errorName'], 'undefined');
  });

  it('gives the payments of the feed even when their delivery cannot be recorded, and logs only the name of the error', async () => {
    const paymentId = new ObjectId();
    const confirmed = { id: paymentId, ledgerId: 'l', placeId, tableId: 't', billId: 'b', billRef: 'R', integratorId: new ObjectId(), integratorName: 'Pay', reference: 'r', idempotencyKey: 'k', status: 'confirmed', amountCents: 1, tipCents: 0, lines: [], holdExpiresAt: new Date(1_000_000_000_000), method: 'electronic', providerReference: 'P', confirmedAt: new Date(1_000_000_000_000), outcome: null, createdAt: new Date(), updatedAt: new Date() };
    const logs = memoryLogger();
    let ensured = 0;
    const service = createStoreEventsService({
      databases: {} as Databases,
      logger: logs.logger,
      now: () => 1_000_000_000_123,
      repositoryOver: () => repository({ lastSeq: async () => 1, list: async () => [{ seq: 1, type: 'tablePayment.confirmed', resourceKind: 'tablePayment', resourceId: paymentId, occurredAt: new Date() }] }),
      paymentsOver: () => ({ findManyInPlace: async () => [confirmed], markDelivered: async () => { throw failure('MongoNetworkError'); } }) as never,
      paymentIndexes: { ensure: async () => { ensured += 1; return true; } },
    });
    const page = await service.list(ctx, { after: 0 });
    assert.deepEqual([page.items.length, (page.items[0]!.current as { id: string }).id, ensured], [1, paymentId.toHexString(), 1]);
    assert.deepEqual(logs.events.map((event) => event['errorName']), ['MongoNetworkError']);
    assert.equal(logs.lines.join().includes('secret'), false);
    const bare = createStoreEventsService({ databases: {} as Databases, logger: logs.logger, now: () => 1_000_000_000_123, repositoryOver: () => repository({ lastSeq: async () => 1, list: async () => [{ seq: 1, type: 'tablePayment.confirmed', resourceKind: 'tablePayment', resourceId: paymentId, occurredAt: new Date() }] }), paymentsOver: () => ({ findManyInPlace: async () => [], markDelivered: async () => undefined }) as never });
    assert.equal((await bare.list(ctx, { after: 0 })).items[0]!.current, null);
  });

  it('logs a presence that fails, with the ids and the name, and still answers the page; the instant is the 30-second step below the clock', async () => {
    const seen: Date[] = [];
    const { service, logs } = build({ markSeen: async (_group, _place, at) => { seen.push(at); throw failure('MongoNetworkError'); } });
    assert.deepEqual(await service.list(ctx, { after: 0 }), { items: [], next: null });
    assert.equal(seen[0]!.getTime(), 1_000_000_000_123 - (1_000_000_000_123 % 30_000));
    assert.deepEqual([logs.events.length, logs.events[0]!['errorName'], logs.events[0]!['placeId']], [1, 'MongoNetworkError', placeId.toHexString()]);
    assert.equal(logs.lines.join().includes('secret'), false);
  });

  it('answers 409 and marks nothing when the cursor cannot be continued from', async () => {
    const seen: Date[] = [];
    const event = (seq: number) => ({ seq, type: 'order.created' as const, resourceKind: 'order' as const, resourceId: new ObjectId(), occurredAt: new Date(0) });
    const cases: Array<[number, number, number[]]> = [[0, 5, []], [9, 5, []], [0, 5, [2, 3]], [3, 5, [5]], [7, 5, [8]]];
    for (const [after, last, found] of cases) {
      const { service } = build({ lastSeq: async () => last, list: async () => found.map(event), markSeen: async (_group, _place, at) => void seen.push(at) });
      await assert.rejects(service.list(ctx, { after }), { code: 'CONFLICT', details: [{ field: 'after', issue: 'eventsExpired' }] });
    }
    assert.equal(seen.length, 0);
  });

  it('asks for one event more than the limit and the current state in one query per kind, and gives nothing for an empty kind', async () => {
    const asked: number[] = [];
    const id = new ObjectId();
    const events = [1, 2, 3].map((seq) => ({ seq, type: 'order.created' as const, resourceKind: 'order' as const, resourceId: id, occurredAt: new Date(0) }));
    const calls: string[] = [];
    const service = createStoreEventsService({
      databases: {} as Databases,
      logger: memoryLogger().logger,
      now: Date.now,
      repositoryOver: () => repository({ lastSeq: async () => 3, list: async (_c, _a, _p, _after, limit) => (asked.push(limit), events) }),
      ordersOver: () => ({ findByIds: async (_c: unknown, _a: unknown, _p: unknown, ids: readonly ObjectId[]) => (calls.push(`orders:${ids.length}`), [{ _id: id, reference: 'R' }]) }) as never,
      reservationsOver: () => ({ findByIds: async () => assert.fail('no reservation is asked for') }) as never,
    });
    const page = await service.list(ctx, { after: 0, limit: 2 });
    assert.deepEqual([asked, calls, page.items.map((item) => item.seq), page.next], [[3], ['orders:1'], [1, 2], 2]);
    assert.equal((page.items[0]!.current as { reference: string }).reference, 'R');
  });

  it('refuses a confirmation above the last number, and passes the number read before the counter to the write', async () => {
    const order: string[] = [];
    const written: unknown[] = [];
    const { service } = build({
      acknowledged: async () => (order.push('acknowledged'), 10),
      lastSeq: async () => (order.push('last'), 4),
      acknowledge: async (...args) => void written.push(args),
    });
    await assert.rejects(service.acknowledge(ctx, 5), { code: 'VALIDATION_ERROR', details: [{ field: 'acknowledged', issue: 'maximum' }] });
    assert.equal(written.length, 0);
    await service.acknowledge(ctx, 4);
    assert.deepEqual(order, ['acknowledged', 'last', 'acknowledged', 'last']);
    assert.deepEqual(written, [[groupId, placeId, 4, 10, 4, new Date(1_000_000_000_123)]]);
  });
});

describe('the delay of an acknowledgement', () => {
  const placeId = new ObjectId();
  const groupId = new ObjectId();
  const ctx = { store: { keyId: new ObjectId(), groupId, companyId: new ObjectId(), placeId, scope: { kind: 'store', groupId, companyId: new ObjectId(), placeId } } as never, access: { groupId } as never };
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const base = (over: Partial<StoreEventsRepository>): StoreEventsRepository =>
    ({ acknowledged: async () => 2, lastSeq: async () => 9, acknowledge: async () => undefined, eventTime: async () => new Date(900), ...over }) as unknown as StoreEventsRepository;
  const build = (over: Partial<StoreEventsRepository>, logs = memoryLogger()) => {
    const delays: number[] = [];
    const service = createStoreEventsService({ databases: {} as Databases, logger: logs.logger, now: () => 1000, metrics: { ackDelay: (ms) => void delays.push(ms) }, repositoryOver: () => base(over) });
    return { service, delays, logs };
  };

  it('measures the time from the event the cursor reached to the confirmation, only when the cursor moves', async () => {
    const asked: number[] = [];
    const { service, delays } = build({ eventTime: async (_c, _a, _p, seq) => (asked.push(seq), new Date(900)) });
    await service.acknowledge(ctx, 5);
    await flush();
    await service.acknowledge(ctx, 2);
    await flush();
    await service.acknowledge(ctx, 1);
    await flush();
    assert.deepEqual([delays, asked], [[100], [5]]);
    const first = build({ acknowledged: async () => null });
    await first.service.acknowledge(ctx, 0);
    await flush();
    await first.service.acknowledge(ctx, 3);
    await flush();
    assert.deepEqual(first.delays, [100], 'a first confirmation of 0 moves nothing; a first of 3 does');
  });

  it('skips an event that expired, and measures nothing without a collector', async () => {
    const expired = build({ eventTime: async () => null });
    await expired.service.acknowledge(ctx, 5);
    await flush();
    assert.deepEqual(expired.delays, []);
    let reads = 0;
    const logs = memoryLogger();
    const plain = createStoreEventsService({ databases: {} as Databases, logger: logs.logger, now: () => 1000, repositoryOver: () => base({ eventTime: async () => (reads += 1, new Date(0)) }) });
    await plain.acknowledge(ctx, 5);
    await flush();
    assert.equal(reads, 0);
  });

  it('does not make the answer wait for the read of the time of the event', async () => {
    const gate = new Promise<Date>((resolve) => setTimeout(() => resolve(new Date(900)), 50));
    const { service, delays } = build({ eventTime: () => gate });
    await service.acknowledge(ctx, 5);
    assert.deepEqual(delays, [], 'the confirmation answered before the read ended');
    await gate;
    await flush();
    assert.deepEqual(delays, [100]);
  });

  it('logs only the name of a failed read and still confirms', async () => {
    const written: number[] = [];
    const { service, logs } = build({ acknowledge: async (_g, _p, value) => void written.push(value), eventTime: async () => { throw Object.assign(new Error('the secret message'), { name: 'MongoNetworkError' }); } });
    await service.acknowledge(ctx, 5);
    await flush();
    assert.deepEqual(written, [5]);
    const failed = logs.events.filter((event) => event['level'] === 'error');
    assert.deepEqual(failed.map((event) => [event['msg'], event['errorName']]), [['the acknowledge delay of a store event could not be measured', 'MongoNetworkError']]);
    assert.ok(!logs.lines.join('').includes('secret'));
  });
});

describe('the channel and the recording', () => {
  const expired = () => Promise.reject(new MongoServerError({ message: 'the secret message of the server', code: 50, codeName: 'MaxTimeMSExpired' }));

  it('answers 503 when the channel is too slow to give or to take a position', async () => {
    const repository = createStoreEventsRepository({ common: () => ({ collection: () => ({ findOne: expired, updateOne: expired }) }) } as unknown as Databases);
    await assert.rejects(repository.acknowledged(new ObjectId()), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(repository.acknowledge(new ObjectId(), new ObjectId(), 1, null, 1, new Date()), { code: 'SERVICE_UNAVAILABLE' });
  });

  it('does not wait for the replicas to write the presence', async () => {
    const options: unknown[] = [];
    const repository = createStoreEventsRepository({ common: () => ({ collection: () => ({ updateOne: async (...args: unknown[]) => void options.push(args[2]) }) }) } as unknown as Databases);
    await repository.markSeen(new ObjectId(), new ObjectId(), new Date(0));
    assert.deepEqual((options[0] as { writeConcern: unknown }).writeConcern, { w: 1 });
  });

  it('refuses to record an event without an open transaction, before it touches the database', async () => {
    const session = { inTransaction: () => false } as unknown as ClientSession;
    await assert.rejects(recordStoreEvent({} as Databases, session, {} as never, {} as never, new ObjectId(), { type: 'order.created', resourceId: new ObjectId() }, new Date()), /only inside a transaction/);
  });
});

describe('the reads of the current state by id', () => {
  it('refuse an empty list of ids in the repositories of the orders and of the table reservations', () => {
    const databases = {} as Databases;
    const caller = {} as never;
    for (const repository of [createStoreIntegrationOrdersRepository(databases), createStoreTableReservationsRepository(databases)]) {
      assert.throws(() => repository.findByIds(caller, {} as never, new ObjectId(), []), /needs their ids/);
    }
  });
});
