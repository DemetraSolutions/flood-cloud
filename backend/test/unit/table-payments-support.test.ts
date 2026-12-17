import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { memoryLogger, testConfig } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { TABLE_PAYMENTS_INDEX_RETRY_MS, TABLE_PAYMENTS_PROVIDER_INDEX, TABLE_PAYMENTS_REFERENCE_INDEX, createTablePaymentsIndexGuard, createTablePaymentsIndexes } from '../../src/modules/table-payments/table-payments.indexes.ts';
import { RELEASE_WINDOW_MS, createTablePaymentsAccessHook } from '../../src/modules/table-payments/table-payments.hook.ts';
import { createTablePaymentRefsRepository, duplicateOf } from '../../src/modules/table-payments/table-payments.repository.ts';
import { billPreconditionOf } from '../../src/modules/table-payments/table-payments.schemas.ts';
import { readStoredBill, revOf } from '../../src/modules/table-bills/table-bills.stored.ts';
import { createStoreReadiness } from '../../src/modules/table-bills/table-bills.service.ts';
import { tableStateKey } from '../../src/modules/store-table-states/store-table-states.document.ts';
import { readPlaceGroupId } from '../../src/shared/security/scope/group-mirror.ts';
import { noopIntegratorAccessHook } from '../../src/modules/integrators/integrators.hooks.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import type { IntegratorGrant } from '../../src/modules/integrators/integrators.types.ts';

describe('the indexes of the payments of the tables', () => {
  const groupId = new ObjectId();
  const listedRight = [{ name: '_id_' }, { ...TABLE_PAYMENTS_REFERENCE_INDEX.options, key: { ...TABLE_PAYMENTS_REFERENCE_INDEX.key } }, { ...TABLE_PAYMENTS_PROVIDER_INDEX.options, key: { ...TABLE_PAYMENTS_PROVIDER_INDEX.key } }];
  const fakeDb = (answer: () => Promise<string>, calls: unknown[] = [], listed: Document[] | Error = listedRight): Db =>
    ({
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer()),
        listIndexes: () => ({ toArray: () => (listed instanceof Error ? Promise.reject(listed) : Promise.resolve(listed)) }),
      }),
    }) as unknown as Db;

  it('creates the two unique indexes and the supporting ones, and says so only when the server lists the unique ones as they must be', async () => {
    const calls: unknown[][] = [];
    const logs = memoryLogger();
    assert.equal(await createTablePaymentsIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.deepEqual(calls.map((call) => [call[0], (call[2] as { name: string }).name]), [
      ['table_payments', 'integratorId_1_placeId_1_reference_1'],
      ['table_payments', 'integratorId_1_providerReference_1'],
      ['table_payments', 'ledgerId_1_status_1'],
      ['table_payments', 'integratorId_1_placeId_1_updatedAt_1__id_1'],
      ['table_payments', 'integratorId_1_placeId_1_status_1'],
      ['table_payments', 'placeId_1_status_1__id_1'],
      ['table_payments', 'held_integratorId_1'],
    ]);
    assert.deepEqual(calls[1]![2], { name: 'integratorId_1_providerReference_1', unique: true, partialFilterExpression: { providerReference: { $type: 'string' } } });
    const wrong: Document[][] = [[], [listedRight[1]!], [listedRight[2]!], [{ ...listedRight[1]!, unique: false }, listedRight[2]!], [listedRight[1]!, { ...listedRight[2]!, partialFilterExpression: undefined }], [{ ...listedRight[1]!, key: { other: 1 } }, listedRight[2]!]];
    for (const listed of wrong) {
      assert.equal(await createTablePaymentsIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('treats an index that is there as no failure, reports any other failure without the message of the server and never rejects', async () => {
    const logs = memoryLogger();
    const there = () => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 }));
    assert.equal(await createTablePaymentsIndexes(fakeDb(there), groupId, logs.logger), true);
    assert.equal(await createTablePaymentsIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), true);
    assert.ok(logs.lines.some((line) => /could not be created/.test(line)));
    assert.equal(await createTablePaymentsIndexes(fakeDb(async () => 'ok', [], new Error('secret message')), groupId, logs.logger), false);
    assert.ok(logs.lines.some((line) => /could not be checked/.test(line)));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('asks once per group and process, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const calls: unknown[] = [];
    let fail = true;
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls, fail ? [] : listedRight) } as never;
    const guard = createTablePaymentsIndexGuard(databases, memoryLogger().logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false);
    assert.equal(calls.length, 7);
    fail = false;
    now += TABLE_PAYMENTS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 14);
    assert.equal(await createTablePaymentsIndexGuard(databases, memoryLogger().logger).ensure(principal, access), true, 'the clock defaults to the system one');
    const closed = createTablePaymentsIndexGuard({ group: () => { throw Object.assign(new Error('secret message'), { name: 'MongoNotConnectedError' }); } } as never, memoryLogger().logger, () => now);
    assert.equal(await closed.ensure(principal, access), false);
  });
});

describe('the duplicate key of a payment', () => {
  it('tells the provider reference from the reference of the integrator and from anything else', () => {
    const duplicate = (keyPattern?: Record<string, number>) => Object.assign(new MongoServerError({ message: 'E11000', code: 11000 }), keyPattern === undefined ? {} : { keyPattern });
    assert.equal(duplicateOf(duplicate({ integratorId: 1, providerReference: 1 })), 'providerReference');
    assert.equal(duplicateOf(duplicate({ integratorId: 1, placeId: 1, reference: 1 })), 'reference');
    assert.equal(duplicateOf(duplicate()), 'reference');
    assert.equal(duplicateOf(new MongoServerError({ message: 'x', code: 13 })), null);
    assert.equal(duplicateOf(null), null);
    assert.equal(duplicateOf(new Error('E11000')), null);
  });
});

describe('the precondition of a hold', () => {
  const request = (header?: string) => ({ get: (name: string) => (name === 'if-match' ? header : undefined) }) as never;
  it('is the reference and the revision of one tag of the bill', () => {
    assert.deepEqual(billPreconditionOf(request('"AAAAAAAAAAAAAAAAAAAAAA.12"')), { ref: 'AAAAAAAAAAAAAAAAAAAAAA', rev: 12 });
    assert.deepEqual(billPreconditionOf(request('  "abcdefghijklmnopqrstu_.0"  ')), { ref: 'abcdefghijklmnopqrstu_', rev: 0 });
  });

  it('is a 422 on If-Match when it is missing or is anything else', () => {
    assert.throws(() => billPreconditionOf(request()), (error: { code: string; details: unknown }) => error.code === 'VALIDATION_ERROR' && JSON.stringify(error.details) === '[{"field":"If-Match","issue":"required"}]');
    for (const bad of ['', '*', 'W/"AAAAAAAAAAAAAAAAAAAAAA.1"', 'AAAAAAAAAAAAAAAAAAAAAA.1', '"AAAAAAAAAAAAAAAAAAAAAA.x"', '"AAAAAAAAAAAAAAAAAAAAAA.1","AAAAAAAAAAAAAAAAAAAAAA.2"', '"short.1"', '"AAAAAAAAAAAAAAAAAAAAAA.1234567890123456"']) {
      assert.throws(() => billPreconditionOf(request(bad)), (error: { details: Array<{ issue: string }> }) => error.details[0]!.issue === 'format', bad);
    }
  });
});

describe('the identity of a stored bill', () => {
  const placeId = new ObjectId();
  const cloud = (extra: Document = {}) => ({ key: tableStateKey(placeId, 't1'), billId: 'b1', rev: 3, ...extra });
  it('reads the revision as a safe whole number, zero otherwise', () => {
    assert.deepEqual([revOf({ rev: 7 }), revOf(undefined), revOf({ rev: -1 }), revOf({ rev: 1.5 }), revOf({ rev: '3' }), revOf({ rev: Number.MAX_SAFE_INTEGER + 2 }), revOf({})], [7, 0, 0, 0, 0, 0, 0]);
  });

  it('is none, synced with the id and the revision, or unsynced for everything else', () => {
    assert.deepEqual(readStoredBill([], placeId, 't1'), { kind: 'none' });
    const stored = { floodCloud: cloud() };
    assert.deepEqual(readStoredBill([stored], placeId, 't1'), { kind: 'synced', stored, billId: 'b1', rev: 3 });
    for (const documents of [[{ floodCloud: cloud({ key: 5 }) }], [{ floodCloud: cloud({ billId: 7 }) }], [{ floodCloud: cloud({ billId: 'has space' }) }], [stored, {}], [{}], [{ floodCloud: cloud() }, { floodCloud: cloud() }]]) {
      assert.equal(readStoredBill(documents, placeId, 't1').kind, 'unsynced');
    }
    assert.equal(readStoredBill([stored], placeId, 't2').kind, 'unsynced');
  });
});

describe('the readiness of the store', () => {
  it('is online by the channel and accepts payments only when the active key is the one that declared the capability', async () => {
    const key = new ObjectId();
    const channel = (online: boolean, capabilities: string[] | null, capabilityKeyId: ObjectId | null, keyId: ObjectId | null) => async () => ({ channel: { online }, presence: capabilities === null ? undefined : { capabilities, capabilityKeyId }, keyId }) as never;
    const ask = (reader: ReturnType<typeof channel>) => createStoreReadiness(reader as never)({} as never, new ObjectId());
    assert.deepEqual(await ask(channel(true, ['tablePayments'], key, key)), { online: true, acceptsTablePayments: true, keyId: key });
    assert.deepEqual(await ask(channel(true, ['other'], key, key)), { online: true, acceptsTablePayments: false, keyId: key });
    assert.deepEqual(await ask(channel(false, null, null, key)), { online: false, acceptsTablePayments: false, keyId: key });
    assert.deepEqual(await ask(channel(true, ['tablePayments'], key, null)), { online: true, acceptsTablePayments: false, keyId: null });
    assert.deepEqual(await ask(channel(true, ['tablePayments'], null, key)), { online: true, acceptsTablePayments: false, keyId: key });
    assert.deepEqual(await ask(channel(true, ['tablePayments'], new ObjectId(), key)), { online: true, acceptsTablePayments: false, keyId: key });
  });
});

describe('the release of the holds when the access ends', () => {
  it('walks the groups of the integrator a page at a time, releases the grant in its own group, and walks every group on the switch-off', async () => {
    const groups = [new ObjectId(), new ObjectId(), new ObjectId()].sort((a, b) => a.toHexString().localeCompare(b.toHexString()));
    const integratorId = new ObjectId();
    const released: Array<[string, string | null]> = [];
    const asked: Array<[string | null, string | null]> = [];
    const hook = createTablePaymentsAccessHook({
      refs: { groupsOf: async (id, after, limit) => (asked.push([id === null ? null : id.toHexString(), after === null ? null : after.toHexString()]), assert.equal(limit, 100), groups.filter((group) => after === null || group.toHexString() > after.toHexString()).slice(0, 2)) },
      release: async (groupId, id) => void released.push([groupId.toHexString(), id === null ? null : id.toHexString()]),
      logger: { error: () => undefined },
      now: () => 0,
    });
    await hook.integratorSuspended(integratorId);
    assert.deepEqual(asked.map(([, after]) => after), [null, groups[1]!.toHexString(), groups[2]!.toHexString()]);
    assert.deepEqual(released.map(([group]) => group), groups.map((group) => group.toHexString()));
    asked.length = 0;
    await hook.integratorRevoked(integratorId);
    await hook.integratorNarrowed(integratorId);
    assert.equal(asked.length, 6);
    released.length = 0;
    const grant = { groupId: groups[0], integratorId } as IntegratorGrant;
    await hook.grantRevoked(grant);
    await hook.grantNarrowed(grant);
    assert.deepEqual(released, Array(2).fill([groups[0]!.toHexString(), integratorId.toHexString()]));
    released.length = 0;
    asked.length = 0;
    await hook.partnerApiDisabled();
    assert.deepEqual([asked[0]![0], released.map(([, id]) => id)], [null, [null, null, null]]);
  });
});

describe('the release over many groups', () => {
  it('goes on when a group fails, logs only the name of the error, and throws one aggregated error at the end', async () => {
    const groups = [new ObjectId(), new ObjectId(), new ObjectId()];
    const released: string[] = [];
    const logged: Array<Record<string, unknown>> = [];
    const hook = createTablePaymentsAccessHook({
      refs: { groupsOf: async (_id, after) => (after === null ? groups : []) },
      release: async (groupId) => {
        if (groupId.equals(groups[0]!) || groupId.equals(groups[2]!)) {
          throw groupId.equals(groups[0]!) ? new RangeError('secret detail') : 'plain text';
        }
        released.push(groupId.toHexString());
      },
      logger: { error: (_message, fields) => void logged.push(fields ?? {}) },
      now: () => 0,
    });
    await assert.rejects(hook.partnerApiDisabled(), (error: unknown) => error instanceof AggregateError && error.errors.length === 2);
    assert.deepEqual(released, [groups[1]!.toHexString()]);
    assert.deepEqual(logged.map((fields) => fields['errorName']), ['RangeError', 'string']);
    assert.ok(!JSON.stringify(logged).includes('secret detail'));
  });

  it('looks only at the payments of the last minutes when every integrator is released, and at all of them for one', async () => {
    const seen: Array<Date | undefined> = [];
    const hook = createTablePaymentsAccessHook({
      refs: { groupsOf: async (_id, _after, _limit, since) => (seen.push(since), []) },
      release: async () => undefined,
      logger: { error: () => undefined },
      now: () => 100 * 60_000,
    });
    await hook.partnerApiDisabled();
    await hook.integratorSuspended(new ObjectId());
    assert.deepEqual(seen, [new Date(100 * 60_000 - RELEASE_WINDOW_MS), undefined]);
    assert.equal(RELEASE_WINDOW_MS, 20 * 60_000);
  });
});

describe('the group of a place', () => {
  it('is read from the copy of the place, null when there is none and refused for a value that is not an id', async () => {
    const groupId = new ObjectId();
    const databases = (found: Document | null) => ({ common: () => ({ collection: () => ({ findOne: async () => found }) }) }) as never;
    assert.deepEqual(await readPlaceGroupId(databases({ groupId }), new ObjectId()), groupId);
    assert.equal(await readPlaceGroupId(databases(null), new ObjectId()), null);
    assert.equal(await readPlaceGroupId(databases({ groupId: 'text' }), new ObjectId()), null);
    await assert.rejects(readPlaceGroupId(databases(null), 'x' as never), /needs its id/);
  });
});

describe('the rule of the writes of payments', () => {
  it('counts per integrator and has no subject without one', () => {
    const rule = createRateLimitRules(testConfig()).tablePaymentsWritePerIntegrator;
    const integratorId = new ObjectId();
    assert.equal(rule.key({} as never, { locals: { integrator: { integratorId } } } as never), integratorId.toHexString());
    assert.equal(rule.key({} as never, { locals: {} } as never), null);
    const read = createRateLimitRules(testConfig()).tablePaymentsReadPerIntegrator;
    assert.equal(read.key({} as never, { locals: { integrator: { integratorId } } } as never), integratorId.toHexString());
    assert.equal(read.key({} as never, { locals: {} } as never), null);
  });
});

describe('the hook that does nothing', () => {
  it('answers every event of the access of an integrator', async () => {
    const grant = {} as IntegratorGrant;
    await Promise.all([noopIntegratorAccessHook.integratorSuspended(new ObjectId()), noopIntegratorAccessHook.integratorRevoked(new ObjectId()), noopIntegratorAccessHook.integratorNarrowed(new ObjectId()), noopIntegratorAccessHook.grantRevoked(grant), noopIntegratorAccessHook.grantNarrowed(grant), noopIntegratorAccessHook.partnerApiDisabled()]);
  });
});

describe('the claim of a provider reference', () => {
  it('is taken when the duplicate it met has vanished by the time it is read', async () => {
    const duplicate = Object.assign(new MongoServerError({ message: 'E11000', code: 11000 }), { keyPattern: { providerReference: 1 } });
    const databases = { common: () => ({ collection: () => ({ insertOne: async () => Promise.reject(duplicate), findOne: async () => null }) }) } as never;
    assert.equal(await createTablePaymentRefsRepository(databases).claimProvider({ integratorId: new ObjectId(), providerReference: 'p', paymentId: new ObjectId(), groupId: new ObjectId() }, new Date()), 'taken');
  });

  it('rethrows a failure of the insert that is not a duplicate key', async () => {
    const boom = new Error('boom');
    const databases = { common: () => ({ collection: () => ({ insertOne: async () => Promise.reject(boom) }) }) } as never;
    await assert.rejects(createTablePaymentRefsRepository(databases).claimProvider({ integratorId: new ObjectId(), providerReference: 'p', paymentId: new ObjectId(), groupId: new ObjectId() }, new Date()), (error) => error === boom);
  });
});
