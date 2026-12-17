import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { aliveHolds, inGrace, isAlive, isOverdue, isStale, ledgerFactsOf } from '../../src/modules/table-payments/table-payments.ledger.ts';
import { checkAmounts, planConfirmation, planHold, planOutcome, planRehold, unitsAmount } from '../../src/modules/table-payments/table-payments.plan.ts';
import { toStorePaymentView, toTablePaymentView } from '../../src/modules/table-payments/table-payments.mapper.ts';
import { GRACE_MS, HOLD_MS, OVERDUE_MS, ledgerIdOf } from '../../src/modules/table-payments/table-payments.types.ts';
import type { StoredPayment } from '../../src/modules/table-payments/table-payments.types.ts';
import { EMPTY_LEDGER } from '../../src/modules/table-bills/table-bills.projection.ts';
import type { BillLine, TableBill } from '../../src/modules/table-bills/table-bills.projection.ts';

const NOW = 1_800_000_000_000;
const placeId = new ObjectId();
const payment = (over: Partial<StoredPayment> = {}): StoredPayment => ({
  id: new ObjectId(),
  ledgerId: ledgerIdOf({ placeId, tableId: 't1', billId: 'b1' }),
  placeId,
  tableId: 't1',
  billId: 'b1',
  billRef: 'REF',
  integratorId: new ObjectId(),
  integratorName: 'Pay Co',
  reference: 'r1',
  idempotencyKey: 'k1',
  status: 'held',
  amountCents: 1000,
  tipCents: 0,
  lines: [],
  holdExpiresAt: new Date(NOW + 1000),
  method: null,
  providerReference: null,
  confirmedAt: null,
  outcome: null,
  createdAt: new Date(NOW - 10),
  updatedAt: new Date(NOW - 5),
  ...over,
});
const line = (id: string, quantity: number, totalCents: number, over: Partial<BillLine> = {}): BillLine => ({ lineId: id, kind: 'product', name: id, quantity, unitPriceCents: Math.round(totalCents / quantity), discountPercent: 0, totalCents, paidQuantity: 0, heldQuantity: 0, selectable: true, children: [], ...over }) as BillLine;
const bill = (over: Partial<TableBill> = {}): TableBill =>
  ({ ref: 'REF', reason: null, acceptingPayments: true, linesAvailable: true, remainingCents: 3000, lines: [line('a', 3, 3000)], ...over }) as unknown as TableBill;

describe('the instants of a payment', () => {
  it('tells stale, alive and the grace of a hold', () => {
    const held = payment();
    assert.deepEqual([isStale(held, NOW), isAlive(held, NOW), isStale(held, NOW + 1000), isAlive(held, NOW + 1000)], [false, true, true, false]);
    assert.deepEqual([isStale(payment({ status: 'confirmed' }), NOW + 9e9), isAlive(payment({ status: 'confirmed' }), NOW)], [false, false]);
    assert.deepEqual([inGrace(held, NOW + 1000 + GRACE_MS), inGrace(held, NOW + 1001 + GRACE_MS)], [true, false]);
  });

  it('is overdue only when confirmed for more than ten minutes', () => {
    const confirmed = payment({ status: 'confirmed', confirmedAt: new Date(NOW - OVERDUE_MS) });
    assert.deepEqual([isOverdue(confirmed, NOW), isOverdue(confirmed, NOW + 1), isOverdue(payment({ status: 'applied', confirmedAt: new Date(0) }), NOW), isOverdue(payment({ status: 'confirmed', confirmedAt: null }), NOW)], [false, true, false, false]);
  });
});

describe('the facts of a ledger', () => {
  it('is the empty ledger for no payments', () => {
    assert.equal(ledgerFactsOf([], NOW), EMPTY_LEDGER);
  });

  it('counts confirmed by the amount, applied with the tip, alive holds as held, and nothing for released or expired', () => {
    const confirmed = payment({ status: 'confirmed', amountCents: 500, tipCents: 50, lines: [{ lineId: 'x', timestampId: 'a', name: 'a', quantity: 1, amountCents: 500 }] });
    const applied = payment({ status: 'applied', amountCents: 400, tipCents: 40, lines: [{ lineId: 'x', timestampId: 'a', name: 'a', quantity: 1, amountCents: 400 }] });
    const rejected = payment({ status: 'rejected' });
    const alive = payment({ amountCents: 300, lines: [{ lineId: 'y', timestampId: 'b', name: 'b', quantity: 2, amountCents: 300 }] });
    const run = payment({ holdExpiresAt: new Date(NOW) });
    const facts = ledgerFactsOf([confirmed, applied, rejected, alive, run, payment({ status: 'released' }), payment({ status: 'expired' })], NOW);
    assert.deepEqual([facts.paidCents, facts.heldCents, [...facts.cloudPaymentIds].sort()], [500 + 440, 300, [confirmed.id, applied.id, rejected.id].map((id) => id.toHexString()).sort()]);
    assert.deepEqual([...facts.quantities], [['a', { paid: 2, held: 0 }], ['b', { paid: 0, held: 2 }]]);
    assert.equal(aliveHolds([alive, run, confirmed], NOW), 1);
  });
});

describe('the amounts of a payment', () => {
  it('refuses an amount over the maximum and a tip over the amount or the cap', () => {
    assert.equal(checkAmounts({ amountCents: 100, tipCents: 0 }, 100), null);
    assert.deepEqual(checkAmounts({ amountCents: 101, tipCents: 0 }, 100), { status: 422, field: 'amountCents', issue: 'maximum' });
    assert.deepEqual(checkAmounts({ amountCents: 100, tipCents: 101 }, 1000), { status: 422, field: 'tipCents', issue: 'maximum' });
    assert.deepEqual(checkAmounts({ amountCents: 90_000, tipCents: 10_001 }, 100_000), { status: 422, field: 'tipCents', issue: 'maximum' });
    assert.equal(checkAmounts({ amountCents: 90_000, tipCents: 10_000 }, 100_000), null);
  });

  it('splits a line in units, the last one closing the total', () => {
    assert.deepEqual([unitsAmount(1000, 3, 0, 1), unitsAmount(1000, 3, 1, 1), unitsAmount(1000, 3, 2, 1), unitsAmount(1000, 3, 0, 3), unitsAmount(1000, 3, 1, 2)], [333, 333, 334, 1000, 667]);
    assert.equal(unitsAmount(1000, 3, 0, 1) + unitsAmount(1000, 3, 1, 1) + unitsAmount(1000, 3, 2, 1), 1000);
  });
});

describe('the plan of a hold', () => {
  const limits = { billPayments: 0, tableHolds: 0, integratorPlaceHolds: 0 };
  const plan = (b: TableBill, request: { amountCents: number; tipCents?: number; lines?: { lineId: string; quantity: number }[] }, over: { limits?: typeof limits | null; checkChannel?: boolean } = {}) =>
    planHold({ bill: b, request: { tipCents: 0, ...request }, limits: over.limits === undefined ? limits : over.limits, checkChannel: over.checkChannel ?? true });
  const refusal = (p: ReturnType<typeof plan>) => (p.ok ? null : [p.refusal.status, p.refusal.field, p.refusal.issue]);

  it('takes an amount within what is left and refuses the one above', () => {
    assert.deepEqual(plan(bill(), { amountCents: 3000 }), { ok: true, amountCents: 3000, lines: [] });
    assert.deepEqual(refusal(plan(bill(), { amountCents: 3001 })), [409, 'amountCents', 'exceedsRemaining']);
  });

  it('refuses for the reason of the bill, skipping the reasons of the channel when the check is off', () => {
    assert.deepEqual(refusal(plan(bill({ reason: 'paid' }), { amountCents: 1 })), [409, 'bill', 'paid']);
    assert.deepEqual(refusal(plan(bill({ reason: 'placeOffline' }), { amountCents: 1 })), [409, 'bill', 'placeOffline']);
    assert.equal(plan(bill({ reason: 'notAccepting' }), { amountCents: 1 }, { checkChannel: false }).ok, true);
    assert.deepEqual(refusal(plan(bill({ reason: 'billSplit' }), { amountCents: 1 }, { checkChannel: false })), [409, 'bill', 'billSplit']);
  });

  it('applies the limits unless they are off', () => {
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1 }, { limits: { ...limits, billPayments: 100 } })), [409, 'payment', 'billLimit']);
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1 }, { limits: { ...limits, tableHolds: 3 } })), [409, 'payment', 'tableHoldLimit']);
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1 }, { limits: { ...limits, integratorPlaceHolds: 10 } })), [409, 'payment', 'integratorHoldLimit']);
    assert.equal(plan(bill(), { amountCents: 1 }, { limits: null }).ok, true);
  });

  it('plans lines with their share of the total and checks the sum', () => {
    const planned = plan(bill(), { amountCents: 2000, lines: [{ lineId: 'a', quantity: 2 }] });
    assert.deepEqual(planned, { ok: true, amountCents: 2000, lines: [{ lineId: 'a', name: 'a', quantity: 2, amountCents: 2000 }] });
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1999, lines: [{ lineId: 'a', quantity: 2 }] })), [422, 'amountCents', 'incorrect']);
    const partly = bill({ lines: [line('a', 3, 1000, { paidQuantity: 1, heldQuantity: 1 })] });
    assert.deepEqual(plan(partly, { amountCents: 334, lines: [{ lineId: 'a', quantity: 1 }] }), { ok: true, amountCents: 334, lines: [{ lineId: 'a', name: 'a', quantity: 1, amountCents: 334 }] });
  });

  it('refuses the lines that cannot be paid', () => {
    assert.deepEqual(refusal(plan(bill({ linesAvailable: false }), { amountCents: 1, lines: [{ lineId: 'a', quantity: 1 }] })), [409, 'lines', 'linesUnavailable']);
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1, lines: [{ lineId: 'z', quantity: 1 }] })), [422, 'lines.0.lineId', 'unknown']);
    assert.deepEqual(refusal(plan(bill({ lines: [line('a', 1, 100, { selectable: false })] }), { amountCents: 1, lines: [{ lineId: 'a', quantity: 1 }] })), [409, 'lines.0.lineId', 'linesUnavailable']);
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1, lines: [{ lineId: 'a', quantity: 1.5 }] })), [422, 'lines.0.quantity', 'incorrect']);
    assert.deepEqual(refusal(plan(bill(), { amountCents: 1, lines: [{ lineId: 'a', quantity: 4 }] })), [409, 'lines.0.quantity', 'exceedsRemaining']);
  });

  it('takes a line that costs less than a cent a unit only whole', () => {
    const cheap = bill({ lines: [line('c', 3, 2)], remainingCents: 2 });
    assert.deepEqual(refusal(plan(cheap, { amountCents: 1, lines: [{ lineId: 'c', quantity: 1 }] })), [422, 'lines.0.quantity', 'incorrect']);
    assert.deepEqual(plan(cheap, { amountCents: 2, lines: [{ lineId: 'c', quantity: 3 }] }), { ok: true, amountCents: 2, lines: [{ lineId: 'c', name: 'c', quantity: 3, amountCents: 2 }] });
    assert.deepEqual(refusal(plan(bill({ lines: [line('c', 3, 2, { heldQuantity: 1 })], remainingCents: 2 }), { amountCents: 2, lines: [{ lineId: 'c', quantity: 3 }] })), [409, 'lines.0.quantity', 'exceedsRemaining']);
  });

  it('takes a line of a fractional quantity only whole', () => {
    const weighed = bill({ lines: [line('w', 0.35, 450)] });
    assert.deepEqual(refusal(plan(weighed, { amountCents: 100, lines: [{ lineId: 'w', quantity: 0.2 }] })), [422, 'lines.0.quantity', 'incorrect']);
    assert.deepEqual(plan(weighed, { amountCents: 450, lines: [{ lineId: 'w', quantity: 0.35 }] }), { ok: true, amountCents: 450, lines: [{ lineId: 'w', name: 'w', quantity: 0.35, amountCents: 450 }] });
  });
});

describe('the plan of a confirmation', () => {
  const request = { method: 'electronic' as const, providerReference: 'P-1' };
  it('confirms a hold, holds again an expired one inside the grace and refuses it after', () => {
    assert.deepEqual(planConfirmation(payment(), request, NOW), { kind: 'confirm' });
    const expired = payment({ status: 'expired', holdExpiresAt: new Date(NOW - 1000) });
    assert.deepEqual(planConfirmation(expired, request, NOW), { kind: 'rehold' });
    assert.deepEqual(planConfirmation(expired, request, NOW + GRACE_MS), { kind: 'refused', refusal: { status: 409, field: 'payment', issue: 'holdExpired' } });
  });

  it('refuses a released payment, repeats the same collection and refuses another one', () => {
    assert.deepEqual(planConfirmation(payment({ status: 'released' }), request, NOW), { kind: 'refused', refusal: { status: 409, field: 'payment', issue: 'released' } });
    for (const status of ['confirmed', 'applied', 'rejected'] as const) {
      const done = payment({ status, method: 'electronic', providerReference: 'P-1' });
      assert.deepEqual(planConfirmation(done, request, NOW), { kind: 'repeat' });
      assert.equal(planConfirmation(done, { ...request, providerReference: 'P-2' }, NOW).kind, 'refused');
      assert.equal(planConfirmation(done, { ...request, method: 'voucher' }, NOW).kind, 'refused');
    }
  });
});

describe('the views of a payment', () => {
  const stored = payment({ status: 'confirmed', method: 'voucher', providerReference: 'P', confirmedAt: new Date(NOW - 1), outcome: { status: 'applied', reason: null, at: new Date(NOW) }, lines: [{ lineId: 'opaque', timestampId: 'ts', name: 'Pizza', quantity: 1, amountCents: 1000 }] });

  it('shows the integrator its payment without the timestamp or the key', () => {
    const view = toTablePaymentView(stored, NOW);
    assert.deepEqual([view.id, view.status, view.lines, view.outcome, view.confirmedAt, view.overdue, view.holdExpiresAt], [stored.id.toHexString(), 'confirmed', [{ lineId: 'opaque', quantity: 1, amountCents: 1000 }], { status: 'applied', reason: null, at: new Date(NOW).toISOString() }, new Date(NOW - 1).toISOString(), false, stored.holdExpiresAt.toISOString()]);
    assert.equal('idempotencyKey' in view, false);
  });

  it('shows a hold that ran out as expired and the empty outcome as null', () => {
    const run = toTablePaymentView(payment({ holdExpiresAt: new Date(NOW - HOLD_MS) }), NOW);
    assert.deepEqual([run.status, run.outcome, run.confirmedAt], ['expired', null, null]);
  });

  it('shows the store the line by its timestamp, the integrator by name and no key of the integrator', () => {
    const view = toStorePaymentView(stored, NOW);
    assert.deepEqual([view.lines, view.integratorName, view.tableId, view.billId, 'integratorId' in view, 'idempotencyKey' in view], [[{ timestampId: 'ts', name: 'Pizza', quantity: 1, amountCents: 1000 }], 'Pay Co', 't1', 'b1', false, false]);
    assert.equal(toStorePaymentView(payment(), NOW).outcome, null);
  });
});

describe('the plan of a hold again', () => {
  const request = (over: Record<string, unknown> = {}) => ({ amountCents: 1000, lines: [] as { lineId: string; quantity: number }[], billPayments: 0, ...over });
  const refused = (b: TableBill, r = request()) => { const out = planRehold(b, r); return out === null ? null : [out.status, out.field, out.issue]; };

  it('takes the fixed amount while the bill has it, whoever is online, and never recomputes it', () => {
    assert.equal(planRehold(bill(), request()), null);
    assert.equal(planRehold(bill({ reason: 'placeOffline' }), request()), null);
    assert.equal(planRehold(bill({ reason: 'notAccepting' }), request()), null);
    assert.deepEqual(refused(bill({ reason: 'paid' })), [409, 'bill', 'paid']);
    assert.deepEqual(refused(bill({ remainingCents: 999 })), [409, 'amountCents', 'exceedsRemaining']);
    assert.deepEqual(refused(bill(), request({ billPayments: 100 })), [409, 'payment', 'billLimit']);
  });

  it('keeps the fixed quantities of its lines and does not care for the share each unit would cost now', () => {
    const lines = [{ lineId: 'a', quantity: 2 }];
    assert.equal(planRehold(bill({ lines: [line('a', 3, 3000, { paidQuantity: 1 })] }), request({ lines, amountCents: 1 })), null);
    assert.deepEqual(refused(bill({ linesAvailable: false }), request({ lines })), [409, 'lines', 'linesUnavailable']);
    assert.deepEqual(refused(bill(), request({ lines: [{ lineId: 'z', quantity: 1 }] })), [409, 'lines.0.lineId', 'linesUnavailable']);
    assert.deepEqual(refused(bill({ lines: [line('a', 1, 100, { selectable: false })] }), request({ lines: [{ lineId: 'a', quantity: 1 }] })), [409, 'lines.0.lineId', 'linesUnavailable']);
    assert.deepEqual(refused(bill({ lines: [line('a', 3, 3000, { heldQuantity: 2 })] }), request({ lines })), [409, 'lines.0.lineId', 'linesUnavailable']);
  });
});

describe('the plan of an outcome', () => {
  const applied = { status: 'applied' as const, reason: null, at: new Date(NOW) };
  const rejected = { status: 'rejected' as const, reason: 'billClosed' as const, at: new Date(NOW) };

  it('sets the outcome of a confirmed payment', () => {
    assert.deepEqual(planOutcome({ status: 'confirmed', outcome: null }, { status: 'applied', reason: null }), { kind: 'set' });
    assert.deepEqual(planOutcome({ status: 'confirmed', outcome: null }, { status: 'rejected', reason: 'billSplit' }), { kind: 'set' });
  });

  it('repeats the same outcome with the same reason and refuses any other', () => {
    assert.deepEqual(planOutcome({ status: 'applied', outcome: applied }, { status: 'applied', reason: null }), { kind: 'repeat' });
    assert.deepEqual(planOutcome({ status: 'rejected', outcome: rejected }, { status: 'rejected', reason: 'billClosed' }), { kind: 'repeat' });
    const refused = { kind: 'refused', refusal: { status: 409, field: 'status', issue: 'outcomeAlreadySet' } };
    assert.deepEqual(planOutcome({ status: 'rejected', outcome: rejected }, { status: 'rejected', reason: 'billSplit' }), refused);
    assert.deepEqual(planOutcome({ status: 'rejected', outcome: rejected }, { status: 'applied', reason: null }), refused);
    assert.deepEqual(planOutcome({ status: 'applied', outcome: applied }, { status: 'rejected', reason: 'billClosed' }), refused);
  });

  it('refuses a payment that was never collected', () => {
    for (const status of ['held', 'released', 'expired'] as const) {
      assert.deepEqual(planOutcome({ status, outcome: null }, { status: 'applied', reason: null }), { kind: 'refused', refusal: { status: 409, field: 'status', issue: 'notConfirmed' } });
    }
  });

  it('shows a delivered payment as delivered to the integrator, and a payment stored before delivery existed as not', () => {
    assert.equal(toTablePaymentView(payment({ status: 'confirmed', deliveredAt: new Date(NOW) }), NOW).delivered, true);
    assert.equal(toTablePaymentView(payment({ status: 'confirmed', deliveredAt: null }), NOW).delivered, false);
    assert.equal(toTablePaymentView(payment({ status: 'confirmed' }), NOW).delivered, false);
    assert.equal('delivered' in toStorePaymentView(payment(), NOW), false);
  });
});
