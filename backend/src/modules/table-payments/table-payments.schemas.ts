import type { Request } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { array, enumOf, integer, integerString, isoDate, number, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { MAX_PAYMENT_LINES, PAYMENT_METHODS, PROVIDER_REFERENCE, REFERENCE } from './table-payments.types.ts';

/** Largest body of a hold: the code, the references and up to {@link MAX_PAYMENT_LINES} lines. */
export const TABLE_PAYMENT_HOLD_BODY_LIMIT = '16kb';

/** Largest body of a confirmation. */
export const TABLE_PAYMENT_CONFIRMATION_BODY_LIMIT = '2kb';

/** Page of the payments a read returns when it asks for none, and the largest it may ask for. */
export const TABLE_PAYMENTS_DEFAULT_PAGE = 20;
export const TABLE_PAYMENTS_MAX_PAGE = 100;

/** Greatest amount the schema accepts (the configured maximum is checked after: a larger number is not an amount at all). */
const MAX_CENTS = 100_000_000;

const line = object({
  lineId: string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false }),
  quantity: number({ min: 0.001, max: 1_000_000 }),
});

/** Body of a hold: the code of the table, the reference of the integrator, the amount and the tip in cents and, to pay lines of the bill, the lines (each at most once). Any other field is refused. */
export const holdBody = object({
  code: string({ min: 1, max: 256, normalize: false }),
  reference: string({ min: 1, max: 64, pattern: REFERENCE, normalize: false }),
  amountCents: integer({ min: 1, max: MAX_CENTS }),
  tipCents: integer({ min: 0, max: MAX_CENTS }),
  lines: optional(refine(array(line, { min: 1, max: MAX_PAYMENT_LINES }), (lines) => (new Set(lines.map((candidate) => candidate.lineId)).size === lines.length ? [] : ['']), 'incorrect')),
});

/** Validated body of a hold. */
export type HoldBody = Infer<typeof holdBody>;

/** Body of a confirmation: how the amount was collected and the reference of the collection at the provider. */
export const confirmationBody = object({
  method: enumOf(PAYMENT_METHODS),
  providerReference: string({ min: 1, max: 128, pattern: PROVIDER_REFERENCE, normalize: false }),
});

/** Validated body of a confirmation. */
export type ConfirmationBody = Infer<typeof confirmationBody>;

/** Path of the routes on one payment. */
export const paymentParams = object({ id: objectId() });

/** Validated path of the routes on one payment. */
export type PaymentParams = Infer<typeof paymentParams>;

/** Query of the list of the payments: the place (always), the reference or the instant the changes are read from, the page. */
export const paymentsQuery = object({
  placeId: objectId(),
  reference: optional(string({ min: 1, max: 64, pattern: REFERENCE, normalize: false })),
  updatedSince: optional(isoDate()),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  limit: optional(integerString({ min: 1, max: TABLE_PAYMENTS_MAX_PAGE })),
});

/** Validated query of the list of the payments. */
export type PaymentsQuery = Infer<typeof paymentsQuery>;

/** The precondition of a hold: the tag of the bill the payer read, `"<reference>.<revision>"`. */
export interface BillPrecondition {
  /** The 22 characters of the opaque reference of the bill. */
  readonly ref: string;
  /** The revision of the bill. */
  readonly rev: number;
}

/** The shape of the `ETag` the read of a bill sends: the quoted reference (22 characters of base64url), a dot and the revision. */
const BILL_TAG = /^"([A-Za-z0-9_-]{22})\.(\d{1,15})"$/;

/**
 * Reads the `If-Match` of a hold: it must be there and be exactly one tag as the read of the bill sends it.
 *
 * @param req The request.
 * @throws {AppError} `VALIDATION_ERROR` on `If-Match`: `required` when the header is missing, `format` when it is anything but one tag of the shape of the read (a list, a weak tag, `*`).
 */
export function billPreconditionOf(req: Request): BillPrecondition {
  const header = req.get('if-match');
  if (header === undefined) {
    throw new AppError('VALIDATION_ERROR', { details: [{ field: 'If-Match', issue: 'required' }] });
  }
  const match = BILL_TAG.exec(header.trim());
  if (match === null) {
    throw new AppError('VALIDATION_ERROR', { details: [{ field: 'If-Match', issue: 'format' }] });
  }
  return { ref: match[1]!, rev: Number(match[2]) };
}
