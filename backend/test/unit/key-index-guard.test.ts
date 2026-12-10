import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Collection, Db } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import type { Databases } from '../../src/db/databases.ts';
import { createKeyIndexGuard, hasUniqueKeyIndex, indexFailureFields, isIndexAlreadyThere } from '../../src/shared/security/scope/key-index-guard.ts';

describe('the guard of the unique indexes of the writes of the stores', () => {
  const groupId = new ObjectId();
  const db = {} as Db;
  const databases = { group: () => db } as unknown as Databases;

  it('creates once per group and process, and again only after the pause when the indexes are not there', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    let answer = false;
    const calls: unknown[] = [];
    const guard = createKeyIndexGuard({ databases, now: () => now, retryMs: 50, failed: () => assert.fail('no failure here'), create: async (given, group) => (calls.push([given, group]), answer) });
    assert.equal(await guard.ensure(principal, access), false);
    now += 49;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause: the remembered answer');
    assert.deepEqual(calls, [[db, groupId]]);
    answer = true;
    now += 1;
    assert.equal(await guard.ensure(principal, access), true, 'after the pause: a new try');
    now += 1_000_000;
    assert.equal(await guard.ensure(principal, access), true, 'a success is never tried again');
    assert.equal(calls.length, 2);
    // Another group has its own memory.
    const other = new ObjectId();
    const otherPrincipal = principalOf('SA', { groupId: other });
    assert.equal(await guard.ensure(otherPrincipal, (await accessFor(otherPrincipal, other))!), true);
    assert.equal(calls.length, 3);
  });

  it('never rejects and never keeps a rejected promise: a creation that rejects or throws, and a database that cannot be opened, are reported, answer false and are tried again after the pause', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    const secret = Object.assign(new Error('secret message'), { name: 'MongoNetworkError' });
    const failures: Array<[string, (failing: boolean) => Parameters<typeof createKeyIndexGuard>[0]['create'], Databases]> = [
      ['a rejection', (failing) => () => (failing ? Promise.reject(secret) : Promise.resolve(true)), databases],
      ['a synchronous throw', (failing) => () => { if (failing) { throw secret; } return Promise.resolve(true); }, databases],
      ['a rejection with nothing', (failing) => () => (failing ? Promise.reject(null) : Promise.resolve(true)), databases],
    ];
    for (const [title, createOf, given] of failures) {
      let now = 1_000;
      let failing = true;
      let tries = 0;
      const reported: unknown[] = [];
      const guard = createKeyIndexGuard({ databases: given, now: () => now, retryMs: 50, failed: (error, group) => reported.push([error, group]), create: (...args) => ((tries += 1), createOf(failing)(...args)) });
      const first = guard.ensure(principal, access);
      const kept = guard.ensure(principal, access);
      assert.equal(first, kept, `${title}: one promise per group`);
      assert.equal(await first, false, title);
      assert.equal(await guard.ensure(principal, access), false, `${title}: inside the pause the kept promise is not a rejected one`);
      assert.equal(tries, 1, title);
      assert.equal(reported.length, 1, title);
      assert.deepEqual((reported[0] as unknown[])[1], groupId);
      failing = false;
      now += 50;
      assert.equal(await guard.ensure(principal, access), true, `${title}: tried again after the pause`);
      assert.equal(tries, 2, title);
    }
    // The database of the group that cannot be opened: the creation is never reached.
    let now = 1_000;
    let closed = true;
    const reported: unknown[] = [];
    const guard = createKeyIndexGuard({ databases: { group: () => { if (closed) { throw secret; } return db; } } as unknown as Databases, now: () => now, retryMs: 50, failed: (error) => reported.push(error), create: async () => true });
    assert.equal(await guard.ensure(principal, access), false);
    assert.deepEqual(reported, [secret]);
    closed = false;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause');
    now += 50;
    assert.equal(await guard.ensure(principal, access), true);
  });

  it('tells an index that is there already from a failure, and logs a failure without the message of the server', () => {
    for (const codeName of ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict']) {
      assert.equal(isIndexAlreadyThere(Object.assign(new Error('x'), { codeName })), true);
    }
    for (const other of [new Error('x'), Object.assign(new Error('x'), { codeName: 'Unauthorized' }), { codeName: 85 }, null, undefined, 'IndexOptionsConflict']) {
      assert.equal(isIndexAlreadyThere(other), false);
    }
    assert.deepEqual(indexFailureFields(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }), groupId), { groupId: groupId.toHexString(), errorName: 'MongoServerError', errorCode: 13 });
    assert.deepEqual(indexFailureFields(Object.assign(new Error('secret message'), { code: '13' }), groupId), { groupId: groupId.toHexString(), errorName: 'Error', errorCode: null });
    assert.deepEqual(indexFailureFields(null, groupId), { groupId: groupId.toHexString(), errorName: 'undefined', errorCode: null });
  });

  it('says the unique index of the key is there only when the server lists it with its name, key, uniqueness and partial filter', async () => {
    const right = { name: 'floodCloud.key_1', unique: true, key: { 'floodCloud.key': 1 }, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } };
    const listing = (listed: unknown[]) => ({ listIndexes: () => ({ toArray: async () => listed }) }) as unknown as Collection;
    assert.equal(await hasUniqueKeyIndex(listing([{ name: '_id_' }, right]), 'floodCloud.key_1'), true);
    assert.equal(await hasUniqueKeyIndex(listing([{ ...right, partialFilterExpression: { 'floodCloud.key': { $type: 2 } } }]), 'floodCloud.key_1'), true);
    const wrong = [{ ...right, name: 'other' }, { ...right, key: { other: 1 } }, { ...right, key: undefined }, { ...right, unique: false }, { ...right, partialFilterExpression: { 'floodCloud.key': { $exists: true } } }, { ...right, partialFilterExpression: undefined }];
    for (const listed of [[], ...wrong.map((index) => [index])]) {
      assert.equal(await hasUniqueKeyIndex(listing(listed), 'floodCloud.key_1'), false, JSON.stringify(listed));
    }
    await assert.rejects(hasUniqueKeyIndex({ listIndexes: () => ({ toArray: () => Promise.reject(new Error('down')) }) } as unknown as Collection, 'floodCloud.key_1'), /down/);
  });
});
