import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { POS_RECORD_INDEX_RETRY_MS, createPosRecordIndexGuard, createPosRecordIndexes } from '../../src/modules/pos-records/pos-records.indexes.ts';
import { recordsFilter } from '../../src/modules/pos-records/pos-records.filters.ts';
import { POS_RECORD_SPECS } from '../../src/modules/pos-records/pos-records.kinds.ts';
import { shiftDetail } from '../../src/modules/pos-records/pos-records.mapper.ts';
import { readOperatorNames } from '../../src/modules/pos-records/pos-records.operators.ts';
import { ticketsFilter } from '../../src/modules/tickets/tickets.filters.ts';
import { buildClosureDocument, buildShiftDocument, buildWorkshiftDocument } from '../../src/modules/store-pos-records/store-pos-records.documents.ts';
import { createStorePosRecordsRepository } from '../../src/modules/store-pos-records/store-pos-records.repository.ts';
import { createStorePosRecordsService } from '../../src/modules/store-pos-records/store-pos-records.service.ts';
import type { StorePosRecordsRepository } from '../../src/modules/store-pos-records/store-pos-records.repository.ts';

const groupId = new ObjectId();
const scope = { kind: 'group' } as never;

describe('the filters without a period', () => {
  it('apply no bound of the period when the caller left none (the routes always require one)', () => {
    const date = (filter: Document) => (filter['$and'] as Document[]).find((condition) => 'date' in condition || 'start' in condition);
    assert.deepEqual(date(recordsFilter(scope, POS_RECORD_SPECS.closure, { limit: 1 } as never, null) as Document), { date: { $type: 'date' } });
    assert.deepEqual(date(ticketsFilter(scope, {} as never, null) as Document), { date: { $type: 'date' } });
  });
});

describe('the mapper of a shift', () => {
  it('shows a movement of a type it does not know without a type', () => {
    const view = shiftDetail({ _id: new ObjectId(), start: new Date(), details: [{ type: 'weird', value: 2 }] }, new Map());
    assert.deepEqual(view.movements.map((movement) => movement.type), [null]);
  });
});

describe('the names of the operators', () => {
  it('falls back to the user name, and leaves out a user without any name', async () => {
    const a = new ObjectId();
    const b = new ObjectId();
    const c = new ObjectId();
    const databases = { common: () => ({ collection: () => ({ find: () => ({ toArray: async () => [{ _id: a, userName: 'mario' }, { _id: b, name: 'Anna', surname: 'Bianchi' }, { _id: c }] }) }) }) } as never;
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    assert.deepEqual([...(await readOperatorNames(databases, access, [a, b, c])).entries()], [[a.toHexString(), 'mario'], [b.toHexString(), 'Anna Bianchi']]);
    assert.equal((await readOperatorNames(databases, access, [])).size, 0);
  });
});

describe('the documents of the store writes', () => {
  const identity = { groupId, companyId: new ObjectId(), placeId: new ObjectId(), storeKeyId: new ObjectId() };
  const now = new Date();
  it('fill what the till left out', () => {
    const closure = buildClosureDocument({ timestampId: 't', date: now, userId: new ObjectId(), amount: 1, taxDetails: [{}] } as never, identity, null, now);
    assert.deepEqual([closure['settings'], closure['taxDetails'], closure['receiptsNumber']], [{}, [{ value: 0, natura: '', tax: 0, taxable: 0 }], 0]);
    const closureSettings = buildClosureDocument({ timestampId: 't', date: now, userId: new ObjectId(), amount: 1, settings: { id: 'x', name: null } } as never, identity, null, now);
    assert.deepEqual(closureSettings['settings'], { id: 'x' });
    const shift = buildShiftDocument('k', { start: now, userId: new ObjectId(), details: [{ type: 'entry' }] } as never, identity, null, now);
    assert.deepEqual([shift['details'], shift['closed'], shift['end']], [[{ date: null, description: '', type: 'entry', value: 0, print: false }], false, null]);
    assert.equal(Object.keys(shift['cashDetails']).length, 15);
    assert.deepEqual(buildShiftDocument('k', { start: now, userId: new ObjectId(), end: now } as never, identity, null, now)['details'], []);
    assert.equal(buildShiftDocument('k', { start: now, userId: new ObjectId(), end: now } as never, identity, null, now)['closed'], true);
    const workshift = buildWorkshiftDocument('k', { start: now } as never, identity, now);
    assert.deepEqual([workshift['name'], workshift['end']], [null, null]);
    assert.equal(buildWorkshiftDocument('k', { start: now, end: null, name: null } as never, identity, now)['name'], null);
  });
});

describe('the repository of the store writes', () => {
  it('refuses a field this backend does not own, on an insert and on a replacement', async () => {
    const principal = principalOf('SA', {});
    const access = (await accessFor(principal, principal.groupId!))!;
    const repository = createStorePosRecordsRepository({ group: () => ({ collection: () => ({ insertOne: async () => ({ insertedId: 1 }), replaceOne: async () => ({ modifiedCount: 1 }) }) }) } as never);
    const caller = { scope: principal.scope } as never;
    await assert.rejects(repository.insert(caller, access, 'closure', { amount: 1, secret: 1 }), /do not own the field secret/);
    await assert.rejects(repository.replaceOpen(caller, access, 'shift', new ObjectId(), 'k', {}, { secret: 1 }), /do not own the field secret/);
  });
});

describe('the indexes of the closures, shifts and work shifts', () => {
  const right = { name: 'floodCloud.key_1', unique: true, key: { 'floodCloud.key': 1 }, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } };
  const fakeDb = (answer: (key: Record<string, unknown>) => Promise<string>, calls: unknown[] = [], listed?: Array<Record<string, unknown>>): Db =>
    ({
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer(key)),
        listIndexes: () => ({ toArray: async () => listed ?? [right] }),
      }),
    }) as unknown as Db;

  it('creates the unique key index and the one of the date on each collection and says so only when the server lists the unique one', async () => {
    const calls: unknown[] = [];
    const logs = memoryLogger();
    assert.equal(await createPosRecordIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((call) => (call as unknown[])[0]), ['pos_clousures', 'pos_clousures', 'pos_shift', 'pos_shift', 'pos_workshift', 'pos_workshift']);
    assert.equal(await createPosRecordIndexes(fakeDb(async () => 'ok', [], [{ ...right, partialFilterExpression: { 'floodCloud.key': { $type: 2 } } }]), groupId, logs.logger), true);
    for (const listed of [[], [{ name: right.name }], [{ ...right, unique: false }], [{ ...right, key: { other: 1 } }], [{ ...right, partialFilterExpression: { x: 1 } }]]) {
      assert.equal(await createPosRecordIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('treats an index that is there as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    const reject = (extra: object) => () => Promise.reject(Object.assign(new Error('secret message'), extra));
    assert.equal(await createPosRecordIndexes(fakeDb(reject({ codeName: 'IndexOptionsConflict', code: 85 })), groupId, logs.logger), true);
    assert.equal(await createPosRecordIndexes(fakeDb(reject({ codeName: 'IndexOptionsConflict', code: 85 }), [], [{ name: 'x' }]), groupId, logs.logger), false);
    assert.equal(await createPosRecordIndexes(fakeDb(reject({ name: 'MongoServerError', code: 13 })), groupId, logs.logger), false);
    assert.equal(await createPosRecordIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), false);
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
    assert.ok(logs.lines.some((line) => /could not be created/.test(line)));
  });

  it('asks once per group and process, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    let fail = true;
    const calls: unknown[] = [];
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls) } as never;
    const guard = createPosRecordIndexGuard(databases, memoryLogger().logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause');
    assert.equal(calls.length, 3, 'three collections, one try');
    fail = false;
    now += POS_RECORD_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 9);
    assert.equal(await createPosRecordIndexGuard(databases, memoryLogger().logger).ensure(principal, access), true, 'the clock defaults to the system one');
  });

  it('never rejects, even when the listing after a conflict fails, and tries again after the pause', async () => {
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
    const guard = createPosRecordIndexGuard({ group: () => db } as never, logs.logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    assert.ok(logs.lines.some((line) => /checking the indexes/.test(line) && line.includes('MongoNetworkError')));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
    broken = false;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause');
    now += POS_RECORD_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    const nameless = createPosRecordIndexGuard({ group: () => ({ collection: () => ({ ...db.collection(), listIndexes: () => ({ toArray: () => Promise.reject(null) }) }) }) } as never, logs.logger, () => now);
    assert.equal(await nameless.ensure(principal, access), false, 'a failure without a name');
  });
});

describe('the service of the store writes, with the repository replaced', () => {
  const placeId = new ObjectId();
  const store = { keyId: new ObjectId(), groupId, companyId: new ObjectId(), placeId, scope: { kind: 'store', placeIds: [placeId] } } as never;
  const access = { groupId } as never;
  const ctx = { store, access };
  const client = { requestId: 'r', ip: null } as never;
  const body = { start: new Date(1_000), end: null, userId: new ObjectId() } as never;
  const duplicate = () => new MongoServerError({ message: 'E11000', code: 11000 });
  const repository = (overrides: Partial<StorePosRecordsRepository> = {}): StorePosRecordsRepository => ({ findByKey: async () => null, insert: async () => new ObjectId(), replaceOpen: async () => true, ...overrides });
  const build = (repo: StorePosRecordsRepository, record: () => Promise<void> = async () => undefined, logger = memoryLogger().logger) =>
    createStorePosRecordsService({ repository: repo, databases: {} as never, indexes: { ensure: async () => true }, activityLog: { record } as never, logger, storeUsers: { findUser: async () => null }, now: () => 2_000 });

  it('does not write without the unique index (503)', async () => {
    const service = createStorePosRecordsService({ repository: repository(), databases: {} as never, indexes: { ensure: async () => false }, activityLog: { record: async () => undefined } as never, logger: memoryLogger().logger, storeUsers: { findUser: async () => null }, now: () => 2_000 });
    await assert.rejects(service.putWorkshift(ctx, 'w', body, client), { code: 'SERVICE_UNAVAILABLE' });
  });

  it('logs and goes on when the activity cannot be recorded', async () => {
    const logs = memoryLogger();
    const service = build(repository(), async () => { throw new Error('log down'); }, logs.logger);
    assert.equal((await service.putWorkshift(ctx, 'w', body, { requestId: 'r', ip: '10.0.0.1' } as never)).outcome, 'created');
    assert.ok(logs.lines.some((line) => /recording the activity/.test(line)));
  });

  it('looks again after a concurrent insert, and gives up on any other failure', async () => {
    let looks = 0;
    const racing = repository({ findByKey: async () => (looks += 1) === 1 ? null : { _id: new ObjectId(), floodCloud: { fingerprint: 'x' }, start: new Date(), end: null }, insert: async () => { throw duplicate(); } });
    assert.equal((await build(racing).putWorkshift(ctx, 'w', body, client)).outcome, 'updated');
    await assert.rejects(build(repository({ insert: async () => { throw new Error('down'); } })).putWorkshift(ctx, 'w', body, client), /down/);
    // Two concurrent writes that never settle: the answer is a conflict.
    const never = repository({ insert: async () => { throw duplicate(); } });
    await assert.rejects(build(never).putWorkshift(ctx, 'w', body, client), { code: 'CONFLICT' });
  });

  it('keeps the creation date of a record without a date of its own and tells a lost replacement from a stored one', async () => {
    const open = { _id: new ObjectId(), floodCloud: {}, start: new Date(), end: null };
    let replaced: Document | undefined;
    const kept = repository({ findByKey: async () => open, replaceOpen: async (_c, _a, _k, _i, _key, _open, document) => { replaced = document; return true; } });
    assert.equal((await build(kept).putWorkshift(ctx, 'w', body, client)).outcome, 'updated');
    assert.deepEqual((replaced!['floodCloud'] as Document)['createdAt'], new Date(2_000));
    const lost = repository({ findByKey: async () => open, replaceOpen: async () => false });
    await assert.rejects(build(lost).putWorkshift(ctx, 'w', body, client), { code: 'CONFLICT', details: [{ field: 'end', issue: 'immutable' }] });
  });
});
