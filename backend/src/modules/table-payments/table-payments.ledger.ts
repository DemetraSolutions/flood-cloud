import { EMPTY_LEDGER } from '../table-bills/table-bills.projection.ts';
import type { LedgerFacts, LineQuantities } from '../table-bills/table-bills.projection.ts';
import { GRACE_MS, OVERDUE_MS } from './table-payments.types.ts';
import type { StoredPayment } from './table-payments.types.ts';

/**
 * Whether a hold ran out: it is still `held` in the database and its time is up. Nothing is written when time passes (no job): the first transaction that touches the ledger turns it into `expired`.
 *
 * @param payment The payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export const isStale = (payment: Pick<StoredPayment, 'status' | 'holdExpiresAt'>, nowMs: number): boolean => payment.status === 'held' && payment.holdExpiresAt.getTime() <= nowMs;

/**
 * Whether a hold is alive: `held` and not yet run out.
 *
 * @param payment The payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export const isAlive = (payment: Pick<StoredPayment, 'status' | 'holdExpiresAt'>, nowMs: number): boolean => payment.status === 'held' && payment.holdExpiresAt.getTime() > nowMs;

/**
 * Whether an `expired` payment can still be confirmed (if the bill takes it again): its hold ran out less than {@link GRACE_MS} ago.
 *
 * @param payment The payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export const inGrace = (payment: Pick<StoredPayment, 'holdExpiresAt'>, nowMs: number): boolean => nowMs <= payment.holdExpiresAt.getTime() + GRACE_MS;

/**
 * Whether a confirmed payment has waited for the outcome of the till for too long.
 *
 * @param payment The payment.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export const isOverdue = (payment: Pick<StoredPayment, 'status' | 'confirmedAt'>, nowMs: number): boolean => payment.status === 'confirmed' && payment.confirmedAt !== null && nowMs - payment.confirmedAt.getTime() > OVERDUE_MS;

/**
 * What a bill's payments of the cloud say, for the projection of the bill and for the decisions of the ledger. It reads only what counts at this instant:
 * - a **hold that is alive** reserves its amount and its lines; one that ran out reserves nothing (it is `expired` as soon as a transaction touches it);
 * - a **confirmed** payment paid its amount and its lines; an **applied** one (the till registered it) the amount and the tip, because the till makes the tip a line of the bill, which the total then contains;
 * - a **rejected** payment paid nothing, but the till may still name it, so its id is among the ones left out of the payments of the till;
 * - `released` and `expired` payments count for nothing.
 *
 * @param payments The payments of the bill (the ones that are `held`, `confirmed`, `applied` or `rejected`; the others are ignored).
 * @param nowMs The current instant, in epoch milliseconds.
 */
export function ledgerFactsOf(payments: readonly StoredPayment[], nowMs: number): LedgerFacts {
  if (payments.length === 0) {
    return EMPTY_LEDGER;
  }
  const cloudPaymentIds = new Set<string>();
  const quantities = new Map<string, { paid: number; held: number }>();
  let paidCents = 0;
  let heldCents = 0;
  for (const payment of payments) {
    let kind: 'paid' | 'held' | null = null;
    if (payment.status === 'confirmed' || payment.status === 'applied') {
      kind = 'paid';
      paidCents += payment.amountCents + (payment.status === 'applied' ? payment.tipCents : 0);
    } else if (isAlive(payment, nowMs)) {
      kind = 'held';
      heldCents += payment.amountCents;
    }
    if (payment.status === 'confirmed' || payment.status === 'applied' || payment.status === 'rejected') {
      cloudPaymentIds.add(payment.id.toHexString());
    }
    if (kind !== null) {
      for (const line of payment.lines) {
        const current = quantities.get(line.timestampId) ?? { paid: 0, held: 0 };
        current[kind] += line.quantity;
        quantities.set(line.timestampId, current);
      }
    }
  }
  return { cloudPaymentIds, paidCents, heldCents, quantities: quantities as ReadonlyMap<string, LineQuantities> };
}

/**
 * How many holds are alive among some payments.
 *
 * @param payments The payments.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export const aliveHolds = (payments: readonly StoredPayment[], nowMs: number): number => payments.filter((payment) => isAlive(payment, nowMs)).length;
