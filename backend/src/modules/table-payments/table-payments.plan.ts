import type { BillLine, TableBill } from '../table-bills/table-bills.projection.ts';
import { MAX_HOLDS_PER_INTEGRATOR_PLACE, MAX_HOLDS_PER_TABLE, MAX_PAYMENTS_PER_BILL, MAX_TIP_CENTS } from './table-payments.types.ts';
import type { OutcomeReason, PaymentLine, StoredPayment } from './table-payments.types.ts';
import { inGrace } from './table-payments.ledger.ts';

/** Why a request is refused: the HTTP class (`409` conflict with the state, `422` a value that cannot be right), the field and the issue. */
export interface Refusal {
  readonly status: 409 | 422;
  readonly field: string;
  readonly issue: string;
}

const conflict = (field: string, issue: string): Refusal => ({ status: 409, field, issue });
const invalid = (field: string, issue: string): Refusal => ({ status: 422, field, issue });

/** What a client asks to hold. */
export interface HoldRequest {
  readonly amountCents: number;
  readonly tipCents: number;
  /** The lines to pay and how much of each; absent: the payment is of an amount. */
  readonly lines?: readonly { readonly lineId: string; readonly quantity: number }[];
}

/**
 * The checks of the amounts that need nothing but the request and the configuration, so they are done before anything is read: the amount may not be above the largest payment, the tip not above the amount or {@link MAX_TIP_CENTS}.
 *
 * @param request The amounts of the request (`amountCents` at least 1 and `tipCents` at least 0 were checked by the schema).
 * @param maxAmountCents The largest amount of one payment (`TABLE_PAYMENTS_MAX_AMOUNT_CENTS`).
 * @returns The refusal, or `null`.
 */
export function checkAmounts(request: Pick<HoldRequest, 'amountCents' | 'tipCents'>, maxAmountCents: number): Refusal | null {
  if (request.amountCents > maxAmountCents) {
    return invalid('amountCents', 'maximum');
  }
  if (request.tipCents > request.amountCents || request.tipCents > MAX_TIP_CENTS) {
    return invalid('tipCents', 'maximum');
  }
  return null;
}

/**
 * What a payment of `quantity` units of a line costs: the price of the line (its children included) is split by quantity in whole cents, every unit but the last costs `floor(total / quantity)` and the last one closes the total of the line, so the units of a line always add up to its total. The units already
 * taken (paid or held) are the first ones, so what a new payment costs is what the line costs up to the units taken now, less what it cost up to the units taken before.
 *
 * @param totalCents The total of the line.
 * @param quantity The quantity of the line (a whole number).
 * @param taken The units paid or held already.
 * @param take The units this payment takes.
 */
export function unitsAmount(totalCents: number, quantity: number, taken: number, take: number): number {
  const base = Math.floor(totalCents / quantity);
  const upTo = (units: number): number => (units >= quantity ? totalCents : units * base);
  return upTo(taken + take) - upTo(taken);
}

/** A line the plan pays: what the payment stores of it, with the id the line has in the bill the plan was made on. */
export type PlannedLine = Omit<PaymentLine, 'timestampId'>;

/** What the plan of a hold decides. */
export type HoldPlan = { readonly ok: true; readonly amountCents: number; readonly lines: readonly PlannedLine[] } | { readonly ok: false; readonly refusal: Refusal };

/** What a plan counts against the limits of the ledger. */
export interface HoldLimits {
  /** Payments the bill has (held, confirmed, applied or rejected). */
  readonly billPayments: number;
  /** Holds alive on the table. */
  readonly tableHolds: number;
  /** Holds alive of the integrator in the point of sale. */
  readonly integratorPlaceHolds: number;
}

/** The input of {@link planHold}. */
export interface HoldInput {
  /** The bill as projected **in the transaction**, with what the other payments of the ledger say. */
  readonly bill: TableBill;
  readonly request: HoldRequest;
  /** The limits of the ledger to apply, or `null` when they do not (the confirmation of a hold that ran out). */
  readonly limits: HoldLimits | null;
  /** Whether the presence of the server of the point of sale and its capability count (`placeOffline`, `notAccepting`): they do not for a payment that was collected already. */
  readonly checkChannel: boolean;
}

/** How a line of the bill is told apart: by the id it has in the bill the plan was made on. */
const lineOf = (bill: TableBill, lineId: string): BillLine | undefined => bill.lines.find((line) => line.lineId === lineId);

/** Plans the lines of a payment: each one must be a selectable line of the bill, with whole units (or the whole of a line whose quantity is not a whole number) not taken yet. Returns the lines with their amounts, or the first refusal. */
function planLines(bill: TableBill, requested: readonly { readonly lineId: string; readonly quantity: number }[]): { readonly lines: PlannedLine[] } | { readonly refusal: Refusal } {
  const lines: PlannedLine[] = [];
  for (const [index, wanted] of requested.entries()) {
    const line = lineOf(bill, wanted.lineId);
    if (line === undefined) {
      return { refusal: invalid(`lines.${String(index)}.lineId`, 'unknown') };
    }
    if (!line.selectable) {
      return { refusal: conflict(`lines.${String(index)}.lineId`, 'linesUnavailable') };
    }
    const whole = Number.isInteger(line.quantity);
    if (whole ? !Number.isInteger(wanted.quantity) : wanted.quantity !== line.quantity) {
      return { refusal: invalid(`lines.${String(index)}.quantity`, 'incorrect') };
    }
    if (wanted.quantity > line.quantity - line.paidQuantity - line.heldQuantity) {
      return { refusal: conflict(`lines.${String(index)}.quantity`, 'exceedsRemaining') };
    }
    // A line that costs less than a cent a unit cannot be split: it is paid whole or not at all.
    if (whole && line.totalCents < line.quantity && wanted.quantity !== line.quantity) {
      return { refusal: invalid(`lines.${String(index)}.quantity`, 'incorrect') };
    }
    const amountCents = whole ? unitsAmount(line.totalCents, line.quantity, line.paidQuantity + line.heldQuantity, wanted.quantity) : line.totalCents;
    lines.push({ lineId: line.lineId, name: line.name, quantity: wanted.quantity, amountCents });
  }
  return { lines };
}

/**
 * Decides whether a hold can be made on a bill, and what it holds. Pure: everything it needs is in its input. The order is the contract:
 * 1. what the bill itself says (`reason`: `notSynced`, `billSplit`, `paid`, and, when the channel counts, `placeOffline` and `notAccepting`) is a `409`;
 * 2. a payment of lines needs the lines of the bill to be reliable (`linesUnavailable`), every line to be one of the bill (`422`) that can be chosen (`409 linesUnavailable`) with whole units not taken yet (`422` for a quantity that is not allowed, `409 exceedsRemaining` for one that is too much), and the amount to be exactly what the lines cost (`422`);
 * 3. the limits of the ledger (`409`);
 * 4. the amount may not be above what is left to pay once the other holds are taken out (`409 exceedsRemaining`).
 *
 * @param input The bill, the request, the limits and whether the channel counts.
 */
export function planHold(input: HoldInput): HoldPlan {
  const { bill, request, limits } = input;
  const channelReason = bill.reason === 'placeOffline' || bill.reason === 'notAccepting';
  if (bill.reason !== null && (input.checkChannel || !channelReason)) {
    return { ok: false, refusal: conflict('bill', bill.reason) };
  }
  let lines: PlannedLine[] = [];
  if (request.lines !== undefined) {
    if (!bill.linesAvailable) {
      return { ok: false, refusal: conflict('lines', 'linesUnavailable') };
    }
    const planned = planLines(bill, request.lines);
    if ('refusal' in planned) {
      return { ok: false, refusal: planned.refusal };
    }
    lines = planned.lines;
    if (lines.reduce((sum, line) => sum + line.amountCents, 0) !== request.amountCents) {
      return { ok: false, refusal: invalid('amountCents', 'incorrect') };
    }
  }
  if (limits !== null) {
    if (limits.billPayments >= MAX_PAYMENTS_PER_BILL) {
      return { ok: false, refusal: conflict('payment', 'billLimit') };
    }
    if (limits.tableHolds >= MAX_HOLDS_PER_TABLE) {
      return { ok: false, refusal: conflict('payment', 'tableHoldLimit') };
    }
    if (limits.integratorPlaceHolds >= MAX_HOLDS_PER_INTEGRATOR_PLACE) {
      return { ok: false, refusal: conflict('payment', 'integratorHoldLimit') };
    }
  }
  if (request.amountCents > bill.remainingCents) {
    return { ok: false, refusal: conflict('amountCents', 'exceedsRemaining') };
  }
  return { ok: true, amountCents: request.amountCents, lines };
}

/** What the confirmation of a payment does. */
export type ConfirmPlan =
  /** The hold is alive: it becomes `confirmed`. */
  | { readonly kind: 'confirm' }
  /** The hold ran out less than {@link GRACE_MS} ago: it is held again in the same transaction, and becomes `confirmed` only if the bill takes it. */
  | { readonly kind: 'rehold' }
  /** The payment was confirmed already with the same collection: nothing changes, the answer is the same. */
  | { readonly kind: 'repeat' }
  | { readonly kind: 'refused'; readonly refusal: Refusal };

/** What the confirmation asks. */
export interface ConfirmRequest {
  readonly method: 'electronic' | 'voucher';
  readonly providerReference: string;
}

/**
 * Decides what the confirmation of a payment does, from its state **after** the stale holds of the ledger were expired. A payment that is `held` is confirmed; one that `expired` less than the grace ago is held again; one that expired before that is `409 holdExpired`; `released` is `409 released`;
 * one that is confirmed, applied or rejected is the same answer to the same collection (`repeat`), and `409 alreadyConfirmed` to another.
 *
 * @param payment The payment, with its state at this instant.
 * @param request The collection the integrator reports.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export function planConfirmation(payment: Pick<StoredPayment, 'status' | 'holdExpiresAt' | 'method' | 'providerReference'>, request: ConfirmRequest, nowMs: number): ConfirmPlan {
  switch (payment.status) {
    case 'held':
      return { kind: 'confirm' };
    case 'expired':
      return inGrace(payment, nowMs) ? { kind: 'rehold' } : { kind: 'refused', refusal: conflict('payment', 'holdExpired') };
    case 'released':
      return { kind: 'refused', refusal: conflict('payment', 'released') };
    default:
      return payment.method === request.method && payment.providerReference === request.providerReference ? { kind: 'repeat' } : { kind: 'refused', refusal: conflict('providerReference', 'alreadyConfirmed') };
  }
}

/** What a payment that is held again needs: the amount and the lines it fixed when it was made, and how many payments of the bill count. */
export interface ReholdRequest {
  readonly amountCents: number;
  /** The lines as the bill names them now: the id of the line (the `timestampId` of the till) and the quantity. */
  readonly lines: readonly { readonly lineId: string; readonly quantity: number }[];
  readonly billPayments: number;
}

/**
 * Decides whether a payment whose hold ran out can be held again (the confirmation inside the grace): the bill must still take payments (the state of the channel does not matter: the money is collected), the bill must have as many payments as the limit allows, the **fixed** quantities of its lines must still be free
 * and the **fixed** amount must still be left. Nothing is recomputed: the amount and the shares of the lines are the ones the payer already paid, so a change of the other payments of the bill can never turn the confirmation into a validation error.
 *
 * @param bill The bill as it is now, projected without the payment itself.
 * @param request The fixed amount and lines of the payment.
 * @returns `null` when it can be held again, the refusal otherwise.
 */
export function planRehold(bill: TableBill, request: ReholdRequest): Refusal | null {
  if (bill.reason !== null && bill.reason !== 'placeOffline' && bill.reason !== 'notAccepting') {
    return conflict('bill', bill.reason);
  }
  if (request.billPayments >= MAX_PAYMENTS_PER_BILL) {
    return conflict('payment', 'billLimit');
  }
  if (request.lines.length > 0 && !bill.linesAvailable) {
    return conflict('lines', 'linesUnavailable');
  }
  for (const [index, wanted] of request.lines.entries()) {
    const line = lineOf(bill, wanted.lineId);
    if (line === undefined || !line.selectable || wanted.quantity > line.quantity - line.paidQuantity - line.heldQuantity) {
      return conflict(`lines.${String(index)}.lineId`, 'linesUnavailable');
    }
  }
  return request.amountCents > bill.remainingCents ? conflict('amountCents', 'exceedsRemaining') : null;
}

/** What the till reports of a payment. */
export interface OutcomeRequest {
  readonly status: 'applied' | 'rejected';
  /** The reason of a rejection; `null` for an applied payment. */
  readonly reason: OutcomeReason | null;
}

/** What the plan of an outcome decides: set it, nothing to do (the same outcome was set already), or a refusal. */
export type OutcomePlan = { readonly kind: 'set' } | { readonly kind: 'repeat' } | { readonly kind: 'refused'; readonly refusal: Refusal };

/**
 * Decides what the outcome of the till does to a payment, on the payment as it is in the transaction of its ledger. Only a `confirmed` payment takes an outcome; the same outcome (the same status and the same reason) again is a repeat that changes nothing; a different one is refused (`outcomeAlreadySet`);
 * a payment that was never collected (`held`, `released`, `expired`) is refused (`notConfirmed`).
 *
 * @param payment The payment as the transaction read it (with the holds that ran out already turned into `expired`).
 * @param request The outcome the till reports.
 */
export function planOutcome(payment: Pick<StoredPayment, 'status' | 'outcome'>, request: OutcomeRequest): OutcomePlan {
  if (payment.status === 'applied' || payment.status === 'rejected') {
    return payment.status === request.status && payment.outcome!.reason === request.reason ? { kind: 'repeat' } : { kind: 'refused', refusal: conflict('status', 'outcomeAlreadySet') };
  }
  return payment.status === 'confirmed' ? { kind: 'set' } : { kind: 'refused', refusal: conflict('status', 'notConfirmed') };
}
