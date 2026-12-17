import { boolean, enumOf, integerString, object, objectId, optional, refine } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { OUTCOME_REASONS } from '../table-payments/table-payments.types.ts';

/** Largest page of the list of the pending payments of a point of sale, and the default one (the same as the other lists of the till). */
export const STORE_TABLE_PAYMENTS_MAX_LIMIT = 100;

/** Largest body of the declaration of the capability: one flag. */
export const CAPABILITY_BODY_LIMIT = '1kb';

/** Largest body of an outcome: a state and a reason. */
export const OUTCOME_BODY_LIMIT = '2kb';

/** The path parameter of the routes on one payment (the builder has checked it is the text of an id; this one turns it into an `ObjectId`). */
export const storePaymentParams = object({ paymentId: objectId() });

/** The validated path of the routes on one payment. */
export type StorePaymentParams = Infer<typeof storePaymentParams>;

/** The body of the declaration of the capability: `{ enabled }`, nothing else. */
export const capabilityBody = object({ enabled: boolean() });

/** The validated body of the declaration of the capability. */
export type CapabilityBody = Infer<typeof capabilityBody>;

/** The query of the list: `pending=true` is the only list there is (the payments the till has to deal with), plus the page size and where the previous page ended. */
export const pendingPaymentsQuery = object({
  pending: enumOf(['true'] as const),
  limit: optional(integerString({ min: 1, max: STORE_TABLE_PAYMENTS_MAX_LIMIT })),
  cursor: optional(objectId()),
});

/** The validated query of the list. */
export type PendingPaymentsQuery = Infer<typeof pendingPaymentsQuery>;

/**
 * The body of an outcome: `applied` or `rejected`; a rejection needs its `reason` (`required`), an applied payment has none (`notAllowed`).
 */
export const outcomeBody = refine(
  refine(object({ status: enumOf(['applied', 'rejected'] as const), reason: optional(enumOf(OUTCOME_REASONS)) }), (value) => (value.status === 'rejected' && value.reason === undefined ? ['reason'] : []), 'required'),
  (value) => (value.status === 'applied' && value.reason !== undefined ? ['reason'] : []),
  'notAllowed',
);

/** The validated body of an outcome. */
export type OutcomeBody = Infer<typeof outcomeBody>;
