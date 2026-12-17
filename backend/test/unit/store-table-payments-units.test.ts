import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { createStoreTablePaymentsService } from '../../src/modules/store-table-payments/store-table-payments.service.ts';
import type { StoreTablePaymentsServiceDeps } from '../../src/modules/store-table-payments/store-table-payments.service.ts';
import { outcomeBody, pendingPaymentsQuery } from '../../src/modules/store-table-payments/store-table-payments.schemas.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import type { StoredPayment } from '../../src/modules/table-payments/table-payments.types.ts';

const NOW = 1_800_000_000_000;
const groupId = new ObjectId();
const placeId = new ObjectId();
const ctx = { store: { keyId: new ObjectId(), groupId, placeId, scope: { kind: 'store', groupId, companyId: new ObjectId(), placeId } }, access: { groupId } } as never;
const payment = (over: Partial<StoredPayment> = {}): StoredPayment => ({
  id: new ObjectId(), ledgerId: 'led', placeId, tableId: 't1', billId: 'b1', billRef: 'REF', integratorId: new ObjectId(), integratorName: 'Pay Co', reference: 'r1', idempotencyKey: 'k', status: 'confirmed', amountCents: 100, tipCents: 0, lines: [], holdExpiresAt: new Date(NOW + 60_000), method: 'electronic', providerReference: 'P', confirmedAt: new Date(NOW - 1), outcome: null, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over,
});
const build = (over: Partial<StoreTablePaymentsServiceDeps> = {}) =>
  createStoreTablePaymentsService({
    payments: { setGate: async () => undefined, findInPlace: async () => null, pending: async () => [], staleLedgers: async () => [], markDelivered: async () => undefined } as never,
    events: { presences: async () => [], setCapability: async () => undefined },
    settler: { settle: async () => [], ledgerOf: async () => [], expireLedger: async () => undefined },
    transactions: { run: async () => ({ decision: {} as never, seq: null }), tell: async () => undefined },
    release: async () => undefined,
    eventIndexes: { ensure: async () => true },
    paymentIndexes: { ensure: async () => true },
    logger: { error: () => undefined } as never,
    now: () => NOW,
    ...over,
  });

describe('the service of the payments of the tables for the store, with the collaborators replaced', () => {
  it('reads the capability from the channel, false when there is none, another one, none of this key or of another key', async () => {
    const keyId = (ctx as { store: { keyId: ObjectId } }).store.keyId;
    const channel = (capabilities: string[], capabilityKeyId: ObjectId | null) => ({ events: { presences: async () => [{ placeId, ackedSeq: null, seenAt: null, capabilities, capabilityKeyId }], setCapability: async () => undefined } });
    assert.deepEqual(await build().capability(ctx), { enabled: false });
    assert.deepEqual(await build(channel(['other'], keyId)).capability(ctx), { enabled: false });
    assert.deepEqual(await build(channel(['tablePayments'], null)).capability(ctx), { enabled: false });
    assert.deepEqual(await build(channel(['tablePayments'], new ObjectId())).capability(ctx), { enabled: false });
    assert.deepEqual(await build(channel(['tablePayments'], keyId)).capability(ctx), { enabled: true });
  });

  it('writes the gate of the group and then the channel, bound to the key, and on a withdrawal releases the holds of the place only', async () => {
    const calls: unknown[][] = [];
    const keyId = (ctx as { store: { keyId: ObjectId } }).store.keyId;
    const service = build({
      payments: { setGate: async (_h: unknown, _a: unknown, p: ObjectId, gate: unknown) => void calls.push(['gate', p, gate]) } as never,
      events: { presences: async () => [], setCapability: async (...args) => void calls.push(['set', ...args.slice(2)]) },
      release: async (...args) => void calls.push(['release', ...args]),
    });
    assert.deepEqual(await service.setCapability(ctx, true), { enabled: true });
    assert.deepEqual(calls, [['gate', placeId, { accepting: true, keyId }], ['set', 'tablePayments', true, keyId]]);
    assert.deepEqual(await service.setCapability(ctx, false), { enabled: false });
    assert.deepEqual(calls.slice(2), [['gate', placeId, { accepting: false, keyId }], ['set', 'tablePayments', false, keyId], ['release', groupId, null, placeId]]);
  });

  it('keeps the capability withdrawn when the release fails, and says so', async () => {
    const calls: string[] = [];
    const service = build({ events: { presences: async () => [], setCapability: async () => void calls.push('set') }, release: async () => { throw new AppError('SERVICE_UNAVAILABLE'); } });
    await assert.rejects(() => service.setCapability(ctx, false), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    assert.deepEqual(calls, ['set']);
  });

  it('answers 503 for an outcome while the indexes of the events are not there, before any transaction', async () => {
    let ran = false;
    const service = build({ eventIndexes: { ensure: async () => false }, transactions: { run: async () => { ran = true; return { decision: {} as never, seq: null }; }, tell: async () => undefined } });
    await assert.rejects(() => service.setOutcome(ctx, new ObjectId(), { status: 'applied' }), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    assert.equal(ran, false);
  });

  it('turns an outcome on a payment that is not in the ledger (released) into the refusal of the plan, with the event tell after the commit', async () => {
    const released = payment({ status: 'released' });
    const told: unknown[] = [];
    const service = build({
      payments: { findInPlace: async () => released, bumpLedger: async () => undefined } as never,
      transactions: { run: async (_h, _a, _p, _n, work) => ({ decision: await work({} as never, async () => undefined), seq: 7 }), tell: async (_a, _p, seq) => void told.push(seq) },
    });
    await assert.rejects(() => service.setOutcome(ctx, released.id, { status: 'applied' }), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'status', issue: 'notConfirmed' }]));
    assert.deepEqual(told, [7]);
  });

  it('is 404 inside the transaction when the payment vanished', async () => {
    const service = build({ transactions: { run: async (_h, _a, _p, _n, work) => ({ decision: await work({} as never, async () => undefined), seq: null }), tell: async () => undefined } });
    await assert.rejects(() => service.setOutcome(ctx, new ObjectId(), { status: 'applied' }), (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND');
  });

  it('delivers nothing when the page has no confirmed payment, and never a payment already delivered', async () => {
    const marked: unknown[] = [];
    const items = [payment({ status: 'held' }), payment({ deliveredAt: new Date(NOW - 5) })];
    const service = build({ payments: { staleLedgers: async () => [], pending: async () => items, markDelivered: async (...args: unknown[]) => void marked.push(args) } as never });
    const page = await service.listPending(ctx, { pending: 'true' });
    assert.deepEqual([page.items.length, page.next, marked], [2, null, []]);
  });
});

describe('the schemas of the payments of the store', () => {
  it('reads the query and the body as the contract says', () => {
    assert.deepEqual(validate(pendingPaymentsQuery, { pending: 'true', limit: '5' }, 'query'), { pending: 'true', limit: 5 });
    assert.deepEqual(validate(outcomeBody, { status: 'rejected', reason: 'billSplit' }, 'body'), { status: 'rejected', reason: 'billSplit' });
    assert.deepEqual(validate(outcomeBody, { status: 'applied' }, 'body'), { status: 'applied' });
    assert.throws(() => validate(outcomeBody, { status: 'applied', reason: 'billSplit' }, 'body'));
    assert.throws(() => validate(outcomeBody, { status: 'rejected' }, 'body'));
  });
});

describe('the delivery that cannot be recorded', () => {
  it('never fails a read: the payment is given, the failure is logged with the name of the error only', async () => {
    const logged: unknown[] = [];
    const confirmed = payment();
    const boom = Object.assign(new Error('secret detail of the database'), { name: 'MongoServerError' });
    let ensured = 0;
    const service = build({
      paymentIndexes: { ensure: async () => { ensured += 1; return false; } },
      payments: { findInPlace: async () => confirmed, pending: async () => [confirmed], staleLedgers: async () => [], markDelivered: async () => { throw boom; } } as never,
      logger: { error: (...args: unknown[]) => void logged.push(args) } as never,
    });
    assert.equal((await service.get(ctx, confirmed.id)).id, confirmed.id.toHexString());
    assert.equal((await service.listPending(ctx, { pending: 'true' })).items.length, 1);
    assert.equal(ensured, 2, 'the reads ask for the indexes of the payments, whatever the answer');
    assert.deepEqual(logged.map((entry) => (entry as [string, unknown])[1]), [{ errorName: 'MongoServerError' }, { errorName: 'MongoServerError' }]);
    assert.equal(JSON.stringify(logged).includes('secret detail'), false);
  });
});
