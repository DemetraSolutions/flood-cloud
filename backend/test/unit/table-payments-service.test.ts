import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createTablePaymentsService } from '../../src/modules/table-payments/table-payments.service.ts';
import type { TablePaymentsServiceDeps } from '../../src/modules/table-payments/table-payments.service.ts';
import { createPlaceGateCloser } from '../../src/modules/table-payments/table-payments.gate.ts';
import { createHeldReleaser } from '../../src/modules/table-payments/table-payments.release.ts';
import type { TablePaymentRefsRepository, TablePaymentsRepository } from '../../src/modules/table-payments/table-payments.repository.ts';
import type { StoredPayment } from '../../src/modules/table-payments/table-payments.types.ts';
import { tableStateKey } from '../../src/modules/store-table-states/store-table-states.document.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { memoryLogger } from '../helpers/app.ts';

/** The race and failure paths of the service of the payments that a real database cannot be made to show: every collaborator is a stub, the transaction runs its work once. */
const NOW = 1_800_000_000_000;
const placeId = new ObjectId();
const groupId = new ObjectId();
const integratorId = new ObjectId();
const principal = { integratorId, maxPermissions: new Set(['tablePayments:read', 'tablePayments:write']) } as never;
const payment = (over: Partial<StoredPayment> = {}): StoredPayment => ({
  id: new ObjectId(), ledgerId: 'led', placeId, tableId: 't1', billId: 'b1', billRef: 'REF', integratorId, integratorName: 'Pay Co', reference: 'r1', idempotencyKey: 'k', status: 'held', amountCents: 100, tipCents: 0, lines: [], holdExpiresAt: new Date(NOW + 60_000), method: null, providerReference: null, confirmedAt: null, outcome: null, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over,
});
const cloud = (extra: Document = {}) => ({ key: tableStateKey(placeId, 't1'), billId: 'b1', rev: 1, savedAt: 1, ...extra });
const stored = (extra: Document = {}): Document => ({ finalTotalCheckout: 10, products: [{ timestampId: 'a', qt: 1, name: { it: 'a' }, code: 'X', price: { taxed: 10, discount: 0 } }], payments: [], floodCloud: cloud(), ...extra });
const target = (over: Document = {}) => ({ holder: { scope: { kind: 'group', groupId } }, access: { groupId }, placeId, tableId: 't1', billId: null, refOf: () => 'REF', lineRefOf: (_b: string, id: string) => `ref-${id}`, ...over }) as never;
const sessionless = { run: async (_h: unknown, _a: unknown, _p: unknown, _n: unknown, work: (s: never, r: () => Promise<void>) => Promise<unknown>) => ({ decision: await work({} as never, async () => undefined), seq: null }), tell: async () => undefined };
const refsOf = (over: Partial<TablePaymentRefsRepository> = {}): TablePaymentRefsRepository => ({ record: async () => undefined, forget: async () => undefined, find: async () => null, groupsOf: async () => [], groupOfPlace: async () => groupId, claimProvider: async () => 'new', releaseProvider: async () => undefined, ...over });
const repo = (over: Partial<TablePaymentsRepository> = {}): TablePaymentsRepository => ({
  ensureLedger: async () => undefined,
  ensureCap: async () => undefined,
  bumpCap: async () => undefined,
  bumpLedger: async () => undefined,
  ofLedger: async () => [],
  aliveHolds: async () => 0,
  insert: async () => undefined,
  update: async () => undefined,
  findOne: async () => null,
  list: async () => [],
  heldOf: async () => [],
  passGate: async () => true,
  setGate: async () => undefined,
  closeGate: async () => undefined,
  findInPlace: async () => null,
  findManyInPlace: async () => [],
  pending: async () => [],
  staleLedgers: async () => [],
  markDelivered: async () => undefined,
  ...over,
});
const build = (over: Partial<TablePaymentsServiceDeps> = {}) =>
  createTablePaymentsService({
    databases: {} as never,
    resolver: { resolveTarget: async () => target() },
    reader: { read: async () => [stored()] },
    grant: (async () => ({})) as never,
    groups: { findAccess: async (id: ObjectId) => ({ availability: 'available', group: { _id: id, dataCluster: 'cluster0' } }), resolveCluster: () => 'cluster0' } as never,
    integrators: { findById: async () => ({ name: 'Pay Co' }) } as never,
    payments: repo(),
    refs: refsOf({ find: async () => ({ id: new ObjectId(), groupId, placeId, integratorId }) }),
    store: async () => ({ online: true, acceptsTablePayments: true, keyId: new ObjectId() }),
    announcer: { announce: async () => undefined },
    paymentIndexes: { ensure: async () => true },
    eventIndexes: { ensure: async () => true },
    limiter: { consume: async () => ({ allowed: true, remaining: 1, resetSeconds: 1 }) } as never,
    integratorPlaceBudget: { bucket: 'a', limit: 1 },
    placeBudget: { bucket: 'b', limit: 1 },
    maxAmountCents: 100_000,
    logger: memoryLogger().logger,
    now: () => NOW,
    transactions: sessionless as never,
    ...over,
  });
const input = { body: { code: 'c', reference: 'r', amountCents: 100, tipCents: 0 }, idempotencyKey: 'k', precondition: { ref: 'REF', rev: 1 } };
const code = (error: unknown) => (error as AppError).code;

describe('a hold, when the world moves under it', () => {
  it('is 503 when the indexes of the payments or of the events are not there, and saves nothing', async () => {
    await assert.rejects(build({ paymentIndexes: { ensure: async () => false } }).hold(principal, input), (error) => code(error) === 'SERVICE_UNAVAILABLE');
    await assert.rejects(build({ eventIndexes: { ensure: async () => false } }).hold(principal, input), (error) => code(error) === 'SERVICE_UNAVAILABLE');
  });

  it('is billChanged when the bill of the variable code is not the open one, when the bill is gone inside the transaction and when its reference changed', async () => {
    await assert.rejects(build({ resolver: { resolveTarget: async () => target({ billId: 'other' }) } }).hold(principal, input), (error) => code(error) === 'CONFLICT');
    let reads = 0;
    await assert.rejects(build({ reader: { read: async () => (reads += 1) === 1 ? [stored()] : [] } }).hold(principal, input), (error) => code(error) === 'CONFLICT');
    await assert.rejects(build({ reader: { read: async () => [stored()] }, resolver: { resolveTarget: async () => target({ refOf: () => 'NEW' }) } }).hold(principal, input), (error) => code(error) === 'CONFLICT');
  });

  it('holds an amount of a bill whose lines cannot be read', async () => {
    const inserted: StoredPayment[] = [];
    const service = build({ reader: { read: async () => [stored({ products: 'x' })] }, payments: repo({ insert: async (_h, _a, payment) => void inserted.push(payment) }) });
    const view = await service.hold(principal, input);
    assert.deepEqual([view.status, view.lines, inserted.length], ['held', [], 1]);
  });

  it('is 404 when the integrator is gone', async () => {
    await assert.rejects(build({ integrators: { findById: async () => null } as never }).hold(principal, input), (error) => code(error) === 'NOT_FOUND');
  });

  it('rethrows a failure of the insert that is not a duplicate, and forgets the entry of the map', async () => {
    const forgotten: ObjectId[] = [];
    const boom = new Error('boom');
    await assert.rejects(build({ payments: repo({ insert: async () => Promise.reject(boom) }), refs: refsOf({ forget: async (id) => void forgotten.push(id) }) }).hold(principal, input), (error) => error === boom);
    assert.equal(forgotten.length, 0, 'a failure that is not a refusal may have committed: the entry stays');
    await assert.rejects(build({ payments: repo({ insert: async () => Promise.reject(Object.assign(new Error('dup'), { code: 11000, keyPattern: { reference: 1 } })) }), refs: refsOf({ forget: async (id) => void forgotten.push(id) }) }).hold(principal, input), (error) => code(error) === 'CONFLICT');
    assert.equal(forgotten.length, 1);
  });
});

describe('the other operations, when the world moves under them', () => {
  const held = payment();
  const withHeld = (over: Partial<TablePaymentsServiceDeps> = {}, repository: Partial<TablePaymentsRepository> = {}) => build({ payments: repo({ findOne: async () => held, ofLedger: async () => [held], ...repository }), ...over });

  it('is 404 when the payment is not in the group any more, inside the transaction', async () => {
    await assert.rejects(build().confirm(principal, new ObjectId(), { method: 'voucher', providerReference: 'p' }), (error) => code(error) === 'NOT_FOUND');
    await assert.rejects(build().release(principal, new ObjectId()), (error) => code(error) === 'NOT_FOUND');
  });

  it('is 503 for a write when the indexes of the events are not there, and still answers a read', async () => {
    const down = { eventIndexes: { ensure: async () => false } };
    await assert.rejects(withHeld(down).confirm(principal, held.id, { method: 'voucher', providerReference: 'p' }), (error) => code(error) === 'SERVICE_UNAVAILABLE');
    await assert.rejects(withHeld(down).release(principal, held.id), (error) => code(error) === 'SERVICE_UNAVAILABLE');
    const run = payment({ holdExpiresAt: new Date(NOW - 1) });
    const view = await build({ ...down, payments: repo({ findOne: async () => run }) }).get(principal, run.id);
    assert.equal(view.status, 'expired');
    assert.equal((await build({ ...down, payments: repo({ ofLedger: async () => [run] }) }).ledgerFacts(target(), 'b1')).heldCents, 0);
  });

  it('rethrows a failure of the update of a confirmation that is not a duplicate', async () => {
    const boom = new Error('boom');
    await assert.rejects(withHeld({}, { update: async () => Promise.reject(boom) }).confirm(principal, held.id, { method: 'voucher', providerReference: 'p' }), (error) => error === boom);
  });

  it('is 404 when the group of the payment or of the place is not reachable', async () => {
    const lost = { groups: { findAccess: async () => null, resolveCluster: () => 'cluster0' } as never };
    await assert.rejects(withHeld(lost).get(principal, held.id), (error) => code(error) === 'NOT_FOUND');
    await assert.rejects(withHeld(lost).list(principal, { placeId } as never), (error) => code(error) === 'NOT_FOUND');
    await assert.rejects(withHeld({ refs: refsOf({ groupOfPlace: async () => null }) }).list(principal, { placeId } as never), (error) => code(error) === 'NOT_FOUND');
  });

  it('rethrows what the grant fails with when it is not a refusal', async () => {
    const boom = new Error('boom');
    await assert.rejects(withHeld({ grant: (async () => Promise.reject(boom)) as never }).get(principal, held.id), (error) => error === boom);
    await assert.rejects(withHeld({ grant: (async () => Promise.reject(new AppError('FORBIDDEN'))) as never }).get(principal, held.id), (error) => code(error) === 'FORBIDDEN');
  });

  it('checks the grant once, for the permissions it accepts', async () => {
    const asked: unknown[] = [];
    const grant = (async (_p: unknown, request: { permission: unknown }) => void asked.push(request.permission)) as never;
    assert.equal((await withHeld({ grant }).get(principal, held.id)).id, held.id.toHexString());
    assert.deepEqual(asked, [['tablePayments:read', 'tablePayments:write']]);
  });
});

describe('the release of the holds of an integrator that lost its access', () => {
  const groups = { findAccess: async (id: ObjectId) => ({ availability: 'available', group: { _id: id, dataCluster: 'cluster0' } }), resolveCluster: () => 'cluster0' } as never;
  const make = (over: Record<string, unknown> = {}) => createHeldReleaser({ databases: {} as never, groups, payments: repo(), announcer: { announce: async () => undefined }, eventIndexes: { ensure: async () => true }, now: () => NOW, transactions: sessionless as never, ...over } as never);

  it('does nothing for a group that is not reachable, and is 503 when the indexes of the events are not there', async () => {
    await make({ groups: { findAccess: async () => null, resolveCluster: () => 'cluster0' } })(groupId, integratorId);
    await assert.rejects(make({ eventIndexes: { ensure: async () => false } })(groupId, integratorId), (error) => code(error) === 'SERVICE_UNAVAILABLE');
  });

  it('releases what is still held with its event and the bell, and skips what changed under it', async () => {
    const [a, b, c] = [payment(), payment(), payment()];
    const done: string[] = [];
    const heard: number[] = [];
    const queue = [[a, b, c], []];
    const current = new Map<string, StoredPayment | null>([[a.id.toHexString(), a], [b.id.toHexString(), payment({ status: 'confirmed' })], [c.id.toHexString(), null]]);
    const transactions = { run: async (_h: unknown, _a: unknown, _p: unknown, _n: unknown, work: (s: never, r: (type: string, id: ObjectId) => Promise<void>) => Promise<unknown>) => ({ decision: await work({} as never, async (type, id) => void done.push(`${type}:${id.toHexString()}`)), seq: 7 }), tell: async (_a: unknown, _p: unknown, seq: number | null) => void heard.push(seq!) };
    await make({ transactions, payments: repo({ heldOf: async () => queue.shift()!, findOne: async (_h, _a, id) => current.get(id.toHexString())! }) })(groupId, null);
    assert.deepEqual(done, [`tablePayment.released:${a.id.toHexString()}`]);
    assert.deepEqual(heard, [7, 7, 7]);
  });
});

describe('the closing of the payments of a place whose store key ended', () => {
  const groups = { findAccess: async (id: ObjectId) => ({ availability: 'available', group: { _id: id, dataCluster: 'cluster0' } }), resolveCluster: () => 'cluster0' } as never;
  const make = (over: Record<string, unknown> = {}, logged: unknown[][] = []) => createPlaceGateCloser({ groups, payments: { closeGate: async () => undefined }, release: async () => undefined, logger: { error: (...args: unknown[]) => void logged.push(args) } as never, now: () => NOW, ...over } as never);

  it('closes the gate and then releases the holds of the place, and does nothing for a group that is gone', async () => {
    const calls: unknown[][] = [];
    await make({ payments: { closeGate: async (_h: unknown, _a: unknown, p: ObjectId, at: Date) => void calls.push(['close', p, at]) }, release: async (...args: unknown[]) => void calls.push(['release', ...args]) })(groupId, placeId);
    assert.deepEqual(calls, [['close', placeId, new Date(NOW)], ['release', groupId, null, placeId]]);
    const none: unknown[][] = [];
    await make({ groups: { findAccess: async () => null, resolveCluster: () => 'cluster0' }, payments: { closeGate: async () => void none.push([]) } })(groupId, placeId);
    assert.deepEqual(none, []);
  });

  it('never rejects: a failure is logged with the name of the error only', async () => {
    const logged: unknown[][] = [];
    await make({ release: async () => { throw Object.assign(new Error('secret'), { name: 'MongoServerError' }); } }, logged)(groupId, placeId);
    assert.deepEqual(logged.map((entry) => entry[1]), [{ placeId: placeId.toHexString(), errorName: 'MongoServerError' }]);
  });
});
