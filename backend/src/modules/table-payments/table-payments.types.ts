import type { ObjectId } from 'mongodb';

/** The states of a payment of a table: `held` (the amount is reserved, nothing was collected yet), `confirmed` (the integrator collected it), `applied` or `rejected` (the outcome of the till), `released` (the integrator gave the hold up, or the platform did) and `expired` (the hold ran out). */
export const PAYMENT_STATUSES = Object.freeze(['held', 'confirmed', 'applied', 'rejected', 'released', 'expired'] as const);

/** A state of a payment. */
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** How a payment was collected: `electronic` (a card or a wallet) or `voucher`. */
export const PAYMENT_METHODS = Object.freeze(['electronic', 'voucher'] as const);

/** A method of collection. */
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** How long a hold lives: 5 minutes. */
export const HOLD_MS = 5 * 60_000;

/** How long after its expiry a hold may still be confirmed (if the bill can take it again): 10 minutes. */
export const GRACE_MS = 10 * 60_000;

/** How long a confirmed payment may wait for the outcome of the till before it is shown as `overdue`: 10 minutes. */
export const OVERDUE_MS = 10 * 60_000;

/** The holds that may be alive on one table at once. */
export const MAX_HOLDS_PER_TABLE = 3;

/** The holds that may be alive for one integrator in one point of sale at once. */
export const MAX_HOLDS_PER_INTEGRATOR_PLACE = 10;

/** The payments (held, confirmed, applied or rejected) one bill takes from the cloud: a bill that has them all stops taking more. */
export const MAX_PAYMENTS_PER_BILL = 100;

/** Largest tip, in cents: 100 EUR. */
export const MAX_TIP_CENTS = 10_000;

/** Most lines one payment may name. */
export const MAX_PAYMENT_LINES = 100;

/** The shape of the `reference` of an integrator, and of the `providerReference` of a collection: printable, without spaces. */
export const REFERENCE = /^[A-Za-z0-9._:-]{1,64}$/;

/** The shape of the `providerReference`: 1 to 128 printable characters (no control characters, no line breaks), as the provider writes it. */
export const PROVIDER_REFERENCE = /^[\x21-\x7E]{1,128}$/;

/** A line of a payment as stored: what is paid of a line of the bill, fixed when the hold was made. */
export interface PaymentLine {
  /** The opaque id the integrator read (`lineRef`), as it was then. */
  readonly lineId: string;
  /** The `timestampId` the till gave the line: what the till maps the payment to. Never shown to an integrator. */
  readonly timestampId: string;
  /** The name of the line (clean text), for the till. */
  readonly name: string;
  /** How much of the line this payment pays, in the unit of its quantity (whole units, or the whole of a line with a quantity that is not an integer). */
  readonly quantity: number;
  /** What this payment pays of the line, in cents. */
  readonly amountCents: number;
}

/** The reasons the till may give to refuse a payment it cannot apply: the bill was closed meanwhile (`billClosed`), it was split (`billSplit`), the lines are no longer there (`linesChanged`) or any other reason that stops it (`notApplicable`). An excess over the rest is never one of them. */
export const OUTCOME_REASONS = Object.freeze(['billClosed', 'billSplit', 'linesChanged', 'notApplicable'] as const);

/** A reason of a rejection. */
export type OutcomeReason = (typeof OUTCOME_REASONS)[number];

/** The outcome the till reports (step PG5). */
export interface PaymentOutcome {
  readonly status: 'applied' | 'rejected';
  /** The reason of a rejection, `null` for an applied payment. */
  readonly reason: OutcomeReason | null;
  readonly at: Date;
}

/** A payment of a table as stored in `table_payments`. No personal data of the payer is ever stored. */
export interface StoredPayment {
  readonly id: ObjectId;
  /** The ledger of the bill: `<placeId>|<tableId>|<billId>`. */
  readonly ledgerId: string;
  readonly placeId: ObjectId;
  readonly tableId: string;
  /** The `timestampId` of the bill. Never shown to an integrator. */
  readonly billId: string;
  /** The opaque reference of the bill, as the integrator read it (`billRef`). */
  readonly billRef: string;
  readonly integratorId: ObjectId;
  /** The name of the integrator when the hold was made, for the till. */
  readonly integratorName: string;
  readonly reference: string;
  readonly idempotencyKey: string;
  readonly status: PaymentStatus;
  readonly amountCents: number;
  readonly tipCents: number;
  readonly lines: readonly PaymentLine[];
  readonly holdExpiresAt: Date;
  readonly method: PaymentMethod | null;
  readonly providerReference: string | null;
  readonly confirmedAt: Date | null;
  readonly outcome: PaymentOutcome | null;
  /** When the server of the point of sale first read the payment once confirmed (`null` until then; absent in a payment stored before step PG5). */
  readonly deliveredAt?: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a transaction of a ledger knows of a bill: where it is and what it is. */
export interface LedgerKey {
  readonly placeId: ObjectId;
  readonly tableId: string;
  readonly billId: string;
}

/**
 * The id of the ledger of a bill: `<placeId>|<tableId>|<billId>`.
 *
 * @param key The place, the table and the bill.
 */
export const ledgerIdOf = (key: LedgerKey): string => `${key.placeId.toHexString()}|${key.tableId}|${key.billId}`;

/** Most ledgers whose runs-out holds one read of the list turns into `expired` (the others are shown as expired by the view all the same). */
export const MAX_LEDGERS_EXPIRED_PER_READ = 10;
