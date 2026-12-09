import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { isWithdrawable } from '../../db/queue-record-rules.ts';
import type { QueueRecordState } from '../../db/queue-record-rules.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { isFiscalType } from './documents.filters.ts';
import { logistaLinesOf, stockLinesOf } from './documents.order.lines.ts';

/** No product ratios: whether an order has a line to export depends on the codes of its lines alone. */
const NO_RATIOS: ReadonlyMap<string, unknown> = new Map();

/**
 * When a fiscal document may be sent again or be handled by hand (`doc/Tasks.md` step DOC4c). The state of sending of a document is written by the e-invoicing worker (`sendStatus`, with the status the provider reports) and by this backend (`notQueued`, `queued`, `manually`); the
 * record of the send queue says whether the worker is working on it. Both are read here, and the rules are pure.
 *
 * | `sendStatus`                                   | the file                               | resend | by hand |
 * |------------------------------------------------|----------------------------------------|--------|---------|
 * | none, `notQueued`                              | never went out                         | yes    | yes     |
 * | `validationError`                              | the worker refused it: never sent      | yes    | yes     |
 * | `rejected`                                     | the SdI discarded it: not accepted     | yes    | yes     |
 * | `processingError`                              | the provider failed or refused the file: the worker releases its duplicate key for it | yes | yes |
 * | `queued`                                       | waits for the worker                   | no     | yes, if the worker does not hold it |
 * | `takingCharge`, `sent`, `delivered`, `notDelivered` | at the provider or the SdI        | no     | only when the worker has finished with it |
 * | `accepted`, `effectiveDate`, `deliveryImpossible`, `refused` | final               | no     | yes (the worker has finished) |
 * | `manually`                                     | handled by hand                        | no     | idempotent |
 *
 * Whatever the status, the record of the queue decides the rest (`queue-record-rules.ts`): while the worker holds the record or the file may be at the provider, nothing is taken out.
 *
 * @module
 */

/** The states of sending a document may be sent again from: it never went out, or it was refused before it was accepted (and the worker has nothing more to do with it). */
export const RESENDABLE_STATUSES: readonly string[] = Object.freeze(['notQueued', 'validationError', 'rejected', 'processingError']);

/** What a user may do with a fiscal document as it is now. */
export interface DocumentActions {
  /** The document can be sent again (`POST .../resend`). */
  readonly resend: boolean;
  /** The invoice can be changed and sent again (`PUT`): the same state rules as the resend, which it also does when the company has a hub. */
  readonly edit: boolean;
  /** The document can be marked as handled by hand (`POST .../manual`); `false` when it already is. */
  readonly manual: boolean;
  /** The supplier order can be exported for the supplier (`POST .../logista-export`, step DOC8a): it is an order and one of its lines has a code. `false` for every other type. */
  readonly logistaExport: boolean;
  /** The supplier order can be loaded into the warehouse (`POST .../stock-load`, step DOC8a): the group has the warehouse module, the goods were not loaded yet and the order has a product line. `false` for every other type. */
  readonly stockLoad: boolean;
}

/** The state of sending of a stored document: its text, `null` when it has none. */
export const sendStatusOf = (document: Document): string | null => (typeof document['sendStatus'] === 'string' && document['sendStatus'] !== '' ? document['sendStatus'] : null);

/** A stored number as the whole number it stands for; `null` for a number the legacy kept as a text or that is not a number of the series. */
export const wholeNumberOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? raw : null);

/** An id as the legacy stores it: an `ObjectId`, or its 24 hexadecimal characters as text; `null` for anything else. */
export function idObjectOf(raw: unknown): ObjectId | null {
  if (raw instanceof ObjectId) {
    return raw;
  }
  return typeof raw === 'string' && /^[0-9a-f]{24}$/.test(raw) ? ObjectId.createFromHexString(raw) : null;
}

/**
 * Why a document cannot be sent again (as the first detail of a `409`), `null` when its own state allows it. Only the invoice and the credit note (step DOC5) are sent again, only from a state of {@link RESENDABLE_STATUSES} and only an invoice that has its sale (the send queue
 * carries the fields of the sale the electronic invoice is built with).
 *
 * @param document The stored document.
 */
export function resendConflictOf(document: Document): ErrorDetail | null {
  if (document['type'] !== 'invoice' && document['type'] !== 'credit-note') {
    return { field: 'type', issue: 'notAllowed' };
  }
  const status = sendStatusOf(document);
  if (status === 'manually') {
    return { field: 'sendStatus', issue: 'manually' };
  }
  if (status !== null && !RESENDABLE_STATUSES.includes(status)) {
    return { field: 'sendStatus', issue: 'notResendable' };
  }
  // The invoice carries the fields of its sale; the credit note is a document only and has no sale to read.
  return document['type'] === 'invoice' && idObjectOf(document['saleId']) === null ? { field: 'saleId', issue: 'missing' } : null;
}

/**
 * The actions the detail of a document offers. They follow the same rules the operations check, so the screen does not have to know the state machine; they are a hint (the operations decide again, atomically).
 *
 * @param document The stored document.
 * @param record The state of its record in the send queue, `null` when it has none.
 * @param now The instant the lease of the record is compared with.
 * @param warehouse Whether the group has the warehouse module on.
 * @returns The actions: for a fiscal document the ones of the send queue, for a supplier order the two of step DOC8a, `null` for any other type.
 */
export function documentActionsOf(document: Document, record: QueueRecordState | null, now: Date, warehouse: boolean): DocumentActions | null {
  if (document['type'] === 'order') {
    return {
      resend: false,
      edit: false,
      manual: false,
      logistaExport: logistaLinesOf(document, NO_RATIOS).rows.length > 0,
      stockLoad: warehouse && document['movementCreated'] !== true && stockLinesOf(document).length > 0,
    };
  }
  if (!isFiscalType(document['type'])) {
    return null;
  }
  const sendable = resendConflictOf(document) === null && isWithdrawable(record, 'resend', now);
  return {
    resend: sendable,
    edit: sendable,
    manual: sendStatusOf(document) !== 'manually' && isWithdrawable(record, 'manual', now),
    logistaExport: false,
    stockLoad: false,
  };
}
