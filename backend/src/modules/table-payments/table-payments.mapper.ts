import { isOverdue } from './table-payments.ledger.ts';
import type { PaymentMethod, PaymentStatus, StoredPayment } from './table-payments.types.ts';

/** A line of a payment as an integrator reads it: the opaque id it read in the bill, how much, what. */
export interface PaymentLineView {
  readonly lineId: string;
  readonly quantity: number;
  readonly amountCents: number;
}

/** A payment of a table as the integrator that made it reads it. No table, no bill id and no operator: only what the integrator sent and what became of it. */
export interface TablePaymentView {
  readonly id: string;
  readonly placeId: string;
  readonly reference: string;
  /** The opaque reference of the bill the payment is on (the one the `ETag` of the read carried). */
  readonly billRef: string;
  readonly status: PaymentStatus;
  readonly amountCents: number;
  readonly tipCents: number;
  readonly lines: readonly PaymentLineView[];
  readonly holdExpiresAt: string;
  readonly method: PaymentMethod | null;
  readonly providerReference: string | null;
  readonly confirmedAt: string | null;
  /** `true` when the payment was confirmed more than 10 minutes ago and the till has not reported the outcome: the integrator should look into it (and refund if the till never takes it). */
  readonly overdue: boolean;
  /** The outcome the till reported (`applied` or `rejected`, with the reason of a refusal), `null` while it did not. */
  readonly outcome: { readonly status: 'applied' | 'rejected'; readonly reason: string | null; readonly at: string } | null;
  /** `true` once the server of the point of sale read the confirmed payment (the first read of it, by its id, in the list of the pending ones or in the current state of an event). */
  readonly delivered: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The representation of a payment for the integrator that made it. The status is the stored one, except that a hold whose time is up is shown as `expired` even when no transaction turned it into one yet (the reads turn it into one before they answer, so this is a net).
 *
 * @param payment The stored payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export function toTablePaymentView(payment: StoredPayment, nowMs: number): TablePaymentView {
  return {
    id: payment.id.toHexString(),
    placeId: payment.placeId.toHexString(),
    reference: payment.reference,
    billRef: payment.billRef,
    status: payment.status === 'held' && payment.holdExpiresAt.getTime() <= nowMs ? 'expired' : payment.status,
    amountCents: payment.amountCents,
    tipCents: payment.tipCents,
    lines: payment.lines.map((line) => ({ lineId: line.lineId, quantity: line.quantity, amountCents: line.amountCents })),
    holdExpiresAt: payment.holdExpiresAt.toISOString(),
    method: payment.method,
    providerReference: payment.providerReference,
    confirmedAt: payment.confirmedAt === null ? null : payment.confirmedAt.toISOString(),
    overdue: isOverdue(payment, nowMs),
    outcome: payment.outcome === null ? null : { status: payment.outcome.status, reason: payment.outcome.reason, at: payment.outcome.at.toISOString() },
    delivered: payment.deliveredAt instanceof Date,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}

/** A line of a payment as the till reads it: the `timestampId` the till gave the line, so it can map the payment to the line of its bill. */
export interface StorePaymentLine {
  readonly timestampId: string;
  readonly name: string;
  readonly quantity: number;
  readonly amountCents: number;
}

/**
 * A payment of a table as the server of the point of sale reads it (step PG5 serves it; the events `tablePayment.held`, `tablePayment.released` and `tablePayment.confirmed` are about it). Everything the till needs to show the hold, to apply the payment to the right bill and to map its lines;
 * nothing that belongs to the integrator (no key, no idempotency key, no secret) and nothing of the payer.
 */
export interface StorePaymentView {
  readonly id: string;
  readonly status: PaymentStatus;
  readonly integratorName: string;
  readonly reference: string;
  readonly tableId: string;
  /** The `timestampId` of the bill the payment is on: the payment is applied to that bill only. */
  readonly billId: string;
  readonly amountCents: number;
  readonly tipCents: number;
  readonly lines: readonly StorePaymentLine[];
  readonly holdExpiresAt: string;
  readonly method: PaymentMethod | null;
  readonly providerReference: string | null;
  readonly confirmedAt: string | null;
  readonly overdue: boolean;
  readonly outcome: TablePaymentView['outcome'];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The representation of a payment for the server of the point of sale.
 *
 * @param payment The stored payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export function toStorePaymentView(payment: StoredPayment, nowMs: number): StorePaymentView {
  const view = toTablePaymentView(payment, nowMs);
  return {
    id: view.id,
    status: view.status,
    integratorName: payment.integratorName,
    reference: payment.reference,
    tableId: payment.tableId,
    billId: payment.billId,
    amountCents: payment.amountCents,
    tipCents: payment.tipCents,
    lines: payment.lines.map((line) => ({ timestampId: line.timestampId, name: line.name, quantity: line.quantity, amountCents: line.amountCents })),
    holdExpiresAt: view.holdExpiresAt,
    method: view.method,
    providerReference: view.providerReference,
    confirmedAt: view.confirmedAt,
    overdue: view.overdue,
    outcome: view.outcome,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}
