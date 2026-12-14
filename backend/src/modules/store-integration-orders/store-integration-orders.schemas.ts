import type { RequestHandler } from 'express';
import { HIDDEN_CHARACTERS, array, boolean, enumOf, integerString, isoDate, nullable, number, object, objectId, optional, refine, string, validate } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import { ORDER_MAX_PAYMENTS, ORDER_MAX_PRODUCTS, ORDER_MAX_VARIANTS, ORDER_NOTE_MAX, VARIANT_TYPES } from '../integration-orders/integration-orders.values.ts';
import { STORE_TARGET_STATUSES } from '../public-orders/public-orders.states.ts';
import { PROVIDER_PATTERN } from '../integration-orders/integration-orders.schemas.ts';

/** Largest body the write of an order may have (`413` above it). */
export const ORDER_BODY_LIMIT = '256kb';

/** Largest body the receipt may have (`413` above it): a short outcome and a short reason. */
export const RECEIPT_BODY_LIMIT = '4kb';

/** Largest page of the list of the orders of a point of sale, and the default one. */
export const STORE_ORDERS_MAX_LIMIT = 100;

/** Largest body the change of the state of an order may have (`413` above it): a state, a short reason and an instant. */
export const STATUS_BODY_LIMIT = '4kb';

/** The shape of the id of an order the store chooses (or of a provider's order: the hexadecimal `_id`). */
export const ORDER_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

/** The id of an order in the path. */
export const orderIdSchema = string({ min: 1, max: 64, pattern: ORDER_ID_PATTERN, normalize: false });

/** The path parameters of the routes of one order. */
export const orderIdParams = object({ orderId: orderIdSchema });

/** The validated path of one order. */
export type OrderIdParams = Infer<typeof orderIdParams>;

/** The ways the store ended with an order. */
export const RECEIPT_OUTCOMES = Object.freeze(['applied', 'discarded', 'error'] as const);

/** How the store ended with an order. */
export type ReceiptOutcome = (typeof RECEIPT_OUTCOMES)[number];

/** The query of the list: the page size and where the previous page ended, the two flags, the origin, the open orders of the public API and the period of the insertion. */
export const storeOrdersQuery = object({
  limit: optional(integerString({ min: 1, max: STORE_ORDERS_MAX_LIMIT })),
  cursor: optional(objectId()),
  received: optional(enumOf(['true', 'false'] as const)),
  canceled: optional(enumOf(['true', 'false'] as const)),
  origin: optional(enumOf(['public'] as const)),
  open: optional(enumOf(['true'] as const)),
  from: optional(isoDate()),
  to: optional(isoDate()),
});

/** The validated query of the list. */
export type StoreOrdersQuery = Infer<typeof storeOrdersQuery>;

/** A field the client may leave out or send as `null` (both mean absent). */
const maybe = <T>(inner: Schema<T, false>) => optional(nullable(inner));

/** A single-line text of at most `max` characters: control characters, line separators and invisible or bidirectional formatting characters are refused (`format`). */
const text = (max: number) => refine(string({ min: 1, max, normalize: false }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'format');

/** A free text of at most `max` characters that may span lines: of the control characters only the line feed and the tab are accepted (`format` otherwise). */
const multiline = (max: number) => refine(string({ min: 1, max, normalize: false }), (value) => (HIDDEN_CHARACTERS.test(value.replace(/[\n\t]/g, '')) ? [''] : []), 'format');

/** An amount of money or a quantity of a payment, bounded so that a sum of them stays exact. */
const money = number({ min: -1e9, max: 1e9 });

/** A field only the server writes: sending it is refused (`notAllowed`), whatever its value. */
const serverOnly: Schema<never, true> = Object.freeze({ optional: true as const, parse: ((_value, path, context) => context.report(path, 'notAllowed')) as Schema<never, true>['parse'] });

/** The line of a payment (`products` of a payment). */
const paymentProduct = object({ qt: maybe(number({ min: 0, max: 1e6 })), name: maybe(text(200)), price: maybe(money) });

/** One payment of an order. */
const payment = object({
  id: maybe(text(100)),
  date: maybe(isoDate()),
  channel: maybe(text(80)),
  type: maybe(text(40)),
  amount: maybe(money),
  products: maybe(array(paymentProduct, { max: ORDER_MAX_PRODUCTS })),
  metadata: maybe(object({ tip: maybe(money), tipAmount: maybe(money) })),
});

/** One variant of a line of an order. */
const variant = object({ productId: objectId(), price: number({ min: -1e9, max: 1e9 }), type: enumOf(VARIANT_TYPES), qt: number({ min: 0, max: 1e6 }) });

/** One line of an order. */
const line = object({ productId: objectId(), price: number({ min: -1e9, max: 1e9 }), qt: number({ min: Number.MIN_VALUE, max: 1e6 }), variants: maybe(array(variant, { max: ORDER_MAX_VARIANTS })) });

/** The customer of an order. */
const customer = object({ id: maybe(text(64)), fidelityCode: maybe(text(64)), name: maybe(text(200)), telephone: maybe(text(40)), email: maybe(text(254)), address: maybe(text(500)) });

/**
 * The body of the write of an order, a strict allowlist: any other key is refused (`unknown`), and the ones only the server decides (`_id`, `id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `requestRaw`, `insertDate`, `updateDate`, `storeOrderId`)
 * are refused with `notAllowed`. A field sent as `null` is a field left out.
 */
export const putOrderBody = object({
  products: array(line, { min: 1, max: ORDER_MAX_PRODUCTS }),
  provider: maybe(string({ min: 1, max: 40, pattern: PROVIDER_PATTERN, normalize: false })),
  reference: maybe(text(200)),
  deliveryProviderReference: maybe(text(200)),
  tableId: maybe(string({ min: 1, max: 40, pattern: /^[A-Za-z0-9_-]{1,40}$/, normalize: false })),
  priceListId: maybe(text(64)),
  deliveryDate: maybe(isoDate()),
  deliveryType: maybe(string({ min: 1, max: 40, pattern: PROVIDER_PATTERN, normalize: false })),
  deliveryProvider: maybe(text(80)),
  providedProvider: maybe(text(80)),
  customer: maybe(customer),
  note: maybe(multiline(ORDER_NOTE_MAX)),
  prepaid: maybe(boolean()),
  discountValue: maybe(number({ min: 0, max: 1e9 })),
  payments: maybe(array(payment, { max: ORDER_MAX_PAYMENTS })),
  received: maybe(boolean()),
  canceled: maybe(boolean()),
  _id: serverOnly,
  id: serverOnly,
  placeId: serverOnly,
  companyId: serverOnly,
  groupId: serverOnly,
  floodCloud: serverOnly,
  requestRaw: serverOnly,
  insertDate: serverOnly,
  updateDate: serverOnly,
  storeOrderId: serverOnly,
});

/** The validated body of the write of an order. */
export type PutOrderBody = Infer<typeof putOrderBody>;

/** The body of the receipt: how the store ended with the order and why, both optional. */
export const receiptBody = object({ outcome: optional(enumOf(RECEIPT_OUTCOMES)), reason: optional(text(200)) });

/** The validated body of the receipt. */
export type ReceiptBody = Infer<typeof receiptBody>;

const receiptValidator = validateBody(receiptBody);

/** Validates the body of the receipt, which may be left out altogether (an empty body is `{}`). */
export const optionalReceiptBody: RequestHandler = (req, res, next) => {
  if (req.body === undefined) {
    res.locals.input = { ...res.locals.input, body: validate(receiptBody, {}, '(body)') };
    next();
    return;
  }
  receiptValidator(req, res, next);
};


/**
 * The body of the change of the state of an order of the public API: the state (never `pending`, where an order starts), a reason on one line (mandatory to reject) and the instant the store expects the order to be ready or delivered, optional. The instant must be in the future:
 * the service judges it against its clock.
 */
export const statusBody = refine(
  object({ status: enumOf(STORE_TARGET_STATUSES), reason: optional(text(200)), eta: optional(isoDate()) }),
  (value) => (value.status === 'rejected' && value.reason === undefined ? ['reason'] : []),
  'required',
);

/** The validated body of the change of the state. */
export type StatusBody = Infer<typeof statusBody>;
