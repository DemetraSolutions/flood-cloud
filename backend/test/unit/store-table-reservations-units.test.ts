import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { TABLE_RESERVATION_OWNED_FIELDS } from '../../src/db/collections.ts';
import { TABLE_RESERVATIONS_INDEX_RETRY_MS, createTableReservationsIndexGuard } from '../../src/modules/table-reservations/table-reservations.indexes.ts';
import type { Databases } from '../../src/db/databases.ts';
import { memoryLogger } from '../helpers/app.ts';
import { LIST_MAX_TIME_MS } from '../../src/shared/http/list.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { MANUAL_PROVIDER, RESERVATION_PROJECTION, reservationChanges, reservationItemOf } from '../../src/modules/store-table-reservations/store-table-reservations.document.ts';
import { duplicatesFilter, keyCondition, placeCondition, removeFilter, tableReservationKey } from '../../src/modules/store-table-reservations/store-table-reservations.filters.ts';
import { createStoreTableReservationsRepository } from '../../src/modules/store-table-reservations/store-table-reservations.repository.ts';
import type { StoreTableReservationsRepository } from '../../src/modules/store-table-reservations/store-table-reservations.repository.ts';
import { TIMESTAMP_ID_PATTERN, putTableReservationBody, storeTableReservationsQuery } from '../../src/modules/store-table-reservations/store-table-reservations.schemas.ts';
import { createStoreTableReservationsService } from '../../src/modules/store-table-reservations/store-table-reservations.service.ts';
import type { StoreTableReservationsContext } from '../../src/modules/store-table-reservations/store-table-reservations.service.ts';

import { NOT_PUBLIC_ORIGIN } from '../../src/modules/public-orders/public-orders.origin.ts';
const placeId = new ObjectId();
const NOW = new Date('2026-12-10T10:00:00.000Z');
const body = (extra: Document = {}) => validate(putTableReservationBody, { dateFrom: '2026-12-11T19:00:00.000Z', seats: 2, status: 'confirmed', ...extra }, '(body)');

describe('the filters of the table reservations of a store', () => {
  it('builds the key and always binds a filter to the point of sale', () => {
    assert.equal(tableReservationKey(placeId, 'x'), `${placeId.toHexString()}|x`);
    assert.deepEqual(removeFilter(placeId, 'x'), { $and: [placeCondition(placeId), NOT_PUBLIC_ORIGIN, { $or: [{ timestampId: 'x' }, keyCondition(tableReservationKey(placeId, 'x'))] }] });
    const ids = [new ObjectId()];
    assert.deepEqual(duplicatesFilter(placeId, ids), { $and: [placeCondition(placeId), NOT_PUBLIC_ORIGIN, { _id: { $in: ids } }] });
  });

  it('refuses a filter without a point of sale, without a `timestampId` or without ids', () => {
    for (const bad of [undefined, null, 'abc', {}]) {
      assert.throws(() => placeCondition(bad as never), /one point of sale/);
      assert.throws(() => removeFilter(bad as never, 'x'), /one point of sale/);
      assert.throws(() => duplicatesFilter(bad as never, [new ObjectId()]), /one point of sale/);
    }
    for (const bad of [undefined, null, '', 5]) {
      assert.throws(() => removeFilter(placeId, bad as never), /needs its timestampId/);
    }
    assert.throws(() => duplicatesFilter(placeId, []), /needs their ids/);
    assert.throws(() => duplicatesFilter(placeId, ['x' as never]), /needs their ids/);
  });
});

describe('the schemas of the table reservations of a store', () => {
  it('accepts the page size, the cursor and the period, and an equal period', () => {
    const query = validate(storeTableReservationsQuery, { limit: '5', cursor: 'a'.repeat(24), from: '2026-12-01', to: '2026-12-01' }, '(query)');
    assert.deepEqual([query.limit, query.cursor?.toHexString(), query.from?.toISOString(), query.to?.toISOString()], [5, 'a'.repeat(24), '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
    assert.deepEqual(validate(storeTableReservationsQuery, {}, '(query)'), {});
  });
});

describe('what a write changes of a reservation', () => {
  const input = (value: ReturnType<typeof body>) => ({ body: value, placeId, timestampId: 'ts1', storeKeyId: new ObjectId(), now: NOW });

  it('sets the owned fields, removes the absent optionals and sets the creation date and the provider only on insert', () => {
    const complete = reservationChanges(input(body({ duration: 60, tableIds: ['a'], contact: { name: 'M', email: 'm@x.test' }, customerId: null, notes: 'n', preferences: [{ name: 'p', active: false }] })));
    assert.deepEqual(Object.keys(complete.setOnInsert), ['insertDate', 'provider']);
    assert.equal(complete.setOnInsert['provider'], MANUAL_PROVIDER);
    assert.deepEqual([complete.set['duration'], complete.set['tables'], complete.set['contact.name'], complete.set['customerId'], complete.set['received'], complete.set['floodCloud.key']], [60, [{ tableId: 'a' }], 'M', null, true, `${placeId.toHexString()}|ts1`]);
    assert.deepEqual(Object.keys(complete.unset).sort(), ['contact.aggregatedName', 'contact.surname', 'contact.telephone']);
    const bare = reservationChanges(input(body()));
    assert.deepEqual(bare.set['tables'], []);
    assert.deepEqual(Object.keys(bare.unset).sort(), ['contact.aggregatedName', 'contact.email', 'contact.name', 'contact.surname', 'contact.telephone', 'customerId', 'duration', 'notes', 'preferences']);
    for (const path of [...Object.keys(bare.set), ...Object.keys(bare.unset), ...Object.keys(bare.setOnInsert)]) {
      assert.ok(TABLE_RESERVATION_OWNED_FIELDS.includes(path) || TABLE_RESERVATION_OWNED_FIELDS.includes(path.split('.', 1)[0]!), path);
    }
    assert.equal('reference' in RESERVATION_PROJECTION && 'provider' in RESERVATION_PROJECTION, true);
  });
});

describe('the reading of a stored reservation', () => {
  const id = new ObjectId();

  it('reads what is there and gives null or an empty list for what is missing or has the wrong type', () => {
    const item = reservationItemOf({
      _id: id,
      timestampId: 'ts',
      reference: 'R',
      provider: 'p',
      status: 'arrived',
      dateFrom: new Date('2026-12-11T19:00:00.000Z'),
      duration: 0,
      seats: 3,
      tables: [{ tableId: 'a', roomName: 'Hall', tableName: 'T1' }, { tableId: 'b' }, { tableId: 5 }, 'x', { tableId: 'c', roomName: 5 }],
      contact: { name: 'N', surname: 'S', aggregatedName: 'A', telephone: '1', email: 'e' },
      customerId: id,
      notes: 'n',
      preferences: [{ name: 'q', active: true, n: 1, 'bad key': 'x', o: { x: 1 }, t: 'text' }, 'x', 5],
      received: true,
      insertDate: new Date('2026-12-01T00:00:00.000Z'),
      updateDate: new Date('2026-12-02T00:00:00.000Z'),
    });
    assert.deepEqual(item.tables, [{ tableId: 'a', roomName: 'Hall', tableName: 'T1' }, { tableId: 'b' }, { tableId: 'c' }]);
    assert.deepEqual(item.preferences[0], { name: 'q', active: true, t: 'text' });
    assert.deepEqual([item.id, item.duration, item.customerId, item.received, item.createdAt, item.updatedAt, item.dateFrom], [id.toHexString(), 0, id.toHexString(), true, '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', '2026-12-11T19:00:00.000Z']);
    const empty = reservationItemOf({ _id: id, status: '  ', duration: -5, contact: 'x', tables: 'x', preferences: 'x', received: 'yes' });
    assert.deepEqual([empty.status, empty.duration, empty.seats, empty.tables, empty.preferences, empty.received, empty.contact.name, empty.provider, empty.timestampId, empty.createdAt], [null, null, null, [], [], false, null, null, null, null]);
    assert.equal(reservationItemOf({ _id: id, status: 4 }).status, null);
    assert.equal(reservationItemOf({ _id: id, status: 'x'.repeat(41) }).status, null);
    assert.equal(reservationItemOf({ _id: id, status: 'x'.repeat(40) }).status, 'x'.repeat(40));
  });
});

describe('the repository of the table reservations of a store', () => {
  const principal = principalOf('SA', {});
  const fakeCollection = (calls: unknown[]) => ({
    updateOne: async (...args: unknown[]) => (calls.push(['updateOne', ...args]), {}),
    findOne: async (...args: unknown[]) => (calls.push(['findOne', ...args]), null),
    deleteMany: async (...args: unknown[]) => (calls.push(['deleteMany', ...args]), { deletedCount: 2 }),
    find: (...args: unknown[]) => (calls.push(['find', ...args]), { toArray: async () => [] }),
  });

  it('refuses to write a field this backend does not own', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const calls: unknown[] = [];
    const repository = createStoreTableReservationsRepository({ group: () => ({ collection: () => fakeCollection(calls) }) } as never);
    await assert.rejects(repository.save(principal, access, placeId, 'k', null, { set: { notes2: 'x' }, unset: {}, setOnInsert: {} }), /do not own the field notes2/);
    await assert.rejects(repository.save(principal, access, placeId, 'k', null, { set: {}, unset: { 'contact.birthday': '' }, setOnInsert: {} }), /do not own the field contact.birthday/);
    assert.equal(calls.length, 0);
    const target = new ObjectId();
    await repository.save(principal, access, placeId, 'k', target, { set: { seats: 1 }, unset: {}, setOnInsert: { provider: 'manually' } });
    await repository.save(principal, access, placeId, 'k', null, { set: { seats: 1 }, unset: { notes: '' }, setOnInsert: { provider: 'manually' } });
    const adopted = calls[0] as unknown[];
    assert.deepEqual([adopted[0], adopted[2], adopted[3]], ['updateOne', { $set: { seats: 1 } }, { upsert: false, maxTimeMS: LIST_MAX_TIME_MS }]);
    assert.ok(JSON.stringify(adopted[1]).includes(placeId.toHexString()), 'the adoption is bound to the point of sale');
    assert.ok(JSON.stringify(adopted[1]).includes(target.toHexString()));
    assert.deepEqual((calls[1] as unknown[])[2], { $set: { seats: 1 }, $unset: { notes: '' }, $setOnInsert: { provider: 'manually' } });
    assert.deepEqual((calls[1] as unknown[])[3], { upsert: true, maxTimeMS: LIST_MAX_TIME_MS });
  });

  it('removes the `contact` and the `floodCloud` that are not objects, on the point of sale and the document, with a time limit', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const calls: unknown[][] = [];
    const repository = createStoreTableReservationsRepository({ group: () => ({ collection: () => fakeCollection(calls) }) } as never);
    const target = new ObjectId();
    await repository.dropMalformedObjects(principal, access, placeId, target);
    assert.deepEqual(calls.map((call) => [call[0], call[2], call[3]]), [
      ['updateOne', { $unset: { contact: '' } }, { maxTimeMS: LIST_MAX_TIME_MS }],
      ['updateOne', { $unset: { floodCloud: '' } }, { maxTimeMS: LIST_MAX_TIME_MS }],
    ]);
    for (const call of calls) {
      assert.ok(JSON.stringify(call[1]).includes(placeId.toHexString()) && JSON.stringify(call[1]).includes(target.toHexString()));
    }
  });

  it('builds every read and deletion on the point of sale, and reads with a period only when it is given', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const calls: unknown[][] = [];
    const repository = createStoreTableReservationsRepository({ group: () => ({ collection: () => fakeCollection(calls) }) } as never);
    assert.equal(await repository.findKeyedId(principal, access, placeId, 'k'), null);
    assert.deepEqual(await repository.findLegacyIds(principal, access, placeId, 't'), []);
    assert.equal(await repository.deleteDuplicates(principal, access, placeId, [new ObjectId()]), 2);
    assert.equal(await repository.findByKey(principal, access, placeId, 'k'), null);
    assert.deepEqual(await repository.list(principal, access, placeId, null, {}, 5), []);
    assert.deepEqual(await repository.list(principal, access, placeId, new ObjectId(), { from: NOW }, 5), []);
    assert.deepEqual(await repository.list(principal, access, placeId, null, { to: NOW }, 5), []);
    assert.equal(await repository.remove(principal, access, placeId, 't'), 2);
    for (const call of calls) {
      assert.ok(JSON.stringify(call[1]).includes(placeId.toHexString()), String(call[0]));
    }
  });
});

describe('the service of the table reservations of a store, with the transaction and the repository replaced', () => {
  const store = { keyId: new ObjectId(), groupId: new ObjectId(), companyId: new ObjectId(), placeId, scope: { kind: 'store', placeIds: [placeId] } } as never;
  const access = { groupId: new ObjectId() } as never;
  const ctx: StoreTableReservationsContext = { store, access };
  const duplicate = () => new MongoServerError({ message: 'E11000 duplicate key', code: 11000 });
  const saved = (): Document => ({ _id: new ObjectId(), timestampId: 'ts' });
  const repository = (overrides: Partial<StoreTableReservationsRepository> = {}): StoreTableReservationsRepository => ({
    findKeyedId: async () => null,
    findState: async () => null,
    cancelPublic: async () => false,
    findLegacyIds: async () => [],
    deleteDuplicates: async () => 0,
    dropMalformedObjects: async () => undefined,
    save: async () => undefined,
    findByIds: async () => [],
    findByKey: async () => saved(),
    list: async () => [],
    remove: async () => 0,
    ...overrides,
  });
  const build = (repo: StoreTableReservationsRepository, ensure = true) =>
    createStoreTableReservationsService({ databases: {} as never, indexes: { ensure: async () => ensure }, now: () => NOW.getTime(), repositoryOver: () => repo, inTransaction: (_ctx, work) => work(repo) });

  it('refuses without the unique index before any transaction', async () => {
    let opened = 0;
    const service = createStoreTableReservationsService({ databases: {} as never, indexes: { ensure: async () => false }, now: () => 1, repositoryOver: () => repository(), inTransaction: (_ctx, work) => (opened += 1, work(repository())) });
    await assert.rejects(service.put(ctx, 'ts', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(opened, 0);
  });

  it('answers 503 while the indexes cannot be listed, never rejects the guard, and writes once they can after the pause', async () => {
    const principal = principalOf('SA', {});
    const groupAccess = (await accessFor(principal, principal.groupId!))!;
    let now = 1_000;
    let listable = false;
    const db = { collection: () => ({ createIndex: async () => 'ok', listIndexes: () => ({ toArray: async () => (listable ? [{ name: 'floodCloud.key_1', key: { 'floodCloud.key': 1 }, unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }] : Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }))) }) }) };
    const logs = memoryLogger();
    const guard = createTableReservationsIndexGuard({ group: () => db } as unknown as Databases, logs.logger, () => now);
    const service = createStoreTableReservationsService({ databases: {} as never, indexes: { ensure: () => guard.ensure(principal, groupAccess) }, now: () => NOW.getTime(), repositoryOver: () => repository(), inTransaction: (_ctx, work) => work(repository()) });
    const guarded = ctx;
    await assert.rejects(service.put(guarded, 'ts', body()), { code: 'SERVICE_UNAVAILABLE' });
    now += 1;
    await assert.rejects(service.put(guarded, 'ts', body()), { code: 'SERVICE_UNAVAILABLE' });
    listable = true;
    now += TABLE_RESERVATIONS_INDEX_RETRY_MS;
    assert.equal((await service.put(guarded, 'ts', body())).created, true);
    assert.ok(logs.lines.some((line) => /could not be listed/.test(line)));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('picks the document with the key, else the oldest of the legacy, and deletes the other ones of the legacy', async () => {
    const [keyed, first, second] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const seen: Array<{ target: ObjectId | null; deleted: ObjectId[] | null }> = [];
    const spying = (keyedId: ObjectId | null, legacyIds: ObjectId[]) => {
      const record: { target: ObjectId | null; deleted: ObjectId[] | null } = { target: null, deleted: null };
      seen.push(record);
      return repository({ findKeyedId: async () => keyedId, findLegacyIds: async () => legacyIds, deleteDuplicates: async (_c, _a, _p, ids) => ((record.deleted = [...ids]), ids.length), save: async (_c, _a, _p, _k, target) => ((record.target = target), undefined) });
    };
    assert.equal((await build(spying(keyed, [first, second])).put(ctx, 'ts', body())).created, false);
    assert.equal((await build(spying(null, [first, second])).put(ctx, 'ts', body())).created, false);
    assert.equal((await build(spying(null, [])).put(ctx, 'ts', body())).created, true);
    assert.deepEqual(seen, [{ target: keyed, deleted: [first, second] }, { target: first, deleted: [second] }, { target: null, deleted: null }]);
  });

  it('removes the malformed objects of an adopted document before the save, and of no new one', async () => {
    const [keyed, legacyId] = [new ObjectId(), new ObjectId()];
    const order: string[] = [];
    const spying = (keyedId: ObjectId | null, legacyIds: ObjectId[]) =>
      repository({ findKeyedId: async () => keyedId, findLegacyIds: async () => legacyIds, dropMalformedObjects: async (_c, _a, _p, target) => void order.push(`drop ${target.toHexString()}`), save: async () => void order.push('save') });
    await build(spying(null, [legacyId])).put(ctx, 'ts', body());
    await build(spying(keyed, [])).put(ctx, 'ts', body());
    await build(spying(null, [])).put(ctx, 'ts', body());
    assert.deepEqual(order, [`drop ${legacyId.toHexString()}`, 'save', `drop ${keyed.toHexString()}`, 'save', 'save']);
  });

  it('refuses a `timestampId` made only of dots, and accepts the other ones', () => {
    for (const bad of ['.', '..', '...', 'a b', '']) {
      assert.equal(TIMESTAMP_ID_PATTERN.test(bad), false, bad);
    }
    for (const good of ['a', '.a', 'a.', 'A_b.c:d-1', 'a'.repeat(64)]) {
      assert.equal(TIMESTAMP_ID_PATTERN.test(good), true, good);
    }
  });

  it('writes once more when a concurrent write of the same new reservation made it first, and gives up on any other failure', async () => {
    let attempts = 0;
    const racing = repository({ save: async () => { attempts += 1; if (attempts === 1) { throw duplicate(); } } });
    assert.equal((await build(racing).put(ctx, 'ts', body())).item.timestampId, 'ts');
    assert.equal(attempts, 2);
    await assert.rejects(build(repository({ save: async () => { throw new Error('down'); } })).put(ctx, 'ts', body()), /down/);
    await assert.rejects(build(repository({ save: async () => { throw duplicate(); } })).put(ctx, 'ts', body()), { code: 'CONFLICT', details: [{ field: 'timestampId', issue: 'tableReservationConflict' }] });
    let tries = 0;
    await assert.rejects(build(repository({ save: async () => { tries += 1; throw tries === 1 ? duplicate() : new Error('down again'); } })).put(ctx, 'ts', body()), /down again/);
  });

  it('pages the reading by one more document than the page and passes the period on', async () => {
    const ids = [1, 2, 3].map((n) => ObjectId.createFromTime(n));
    const documents: Document[] = ids.map((id) => ({ _id: id }));
    const asked: unknown[] = [];
    const service = build(repository({ list: async (_c, _a, _p, after, period, limit) => (asked.push([after, period, limit]), documents) }));
    const page = await service.list(ctx, { limit: 2, from: NOW, to: NOW });
    assert.deepEqual([page.items.length, page.next], [2, ids[1]]);
    const last = await service.list(ctx, { cursor: ids[0]! });
    assert.deepEqual([last.items.length, last.next], [3, null]);
    assert.deepEqual(asked, [[null, { from: NOW, to: NOW }, 3], [ids[0], {}, 101]]);
    const none = await build(repository()).list(ctx, {});
    assert.deepEqual([none.items, none.next], [[], null]);
  });

  it('deletes by the `timestampId` of the point of sale of the key', async () => {
    const asked: unknown[] = [];
    await build(repository({ remove: async (_c, _a, p, t) => (asked.push([p, t]), 0) })).remove(ctx, 'ts');
    assert.deepEqual(asked, [[placeId, 'ts']]);
  });
});
