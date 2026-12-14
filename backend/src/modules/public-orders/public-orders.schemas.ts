import type { RequestHandler } from 'express';
import { HIDDEN_CHARACTERS, array, enumOf, integer, integerString, isoDate, nullable, number, object, objectId, optional, personName, phone, email, refine, string, validate } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { isoInstant } from '../groups/catalogs/kit.ts';
import { ORDER_MAX_PAYMENTS, ORDER_MAX_PRODUCTS, ORDER_MAX_VARIANTS } from '../integration-orders/integration-orders.values.ts';
import { PUBLIC_ORDER_STATUSES, PUBLIC_ORDER_TYPES } from './public-orders.states.ts';
import { ADDRESS_LIMITS, LINE_NOTE_MAX } from './public-orders.read.ts';

/** Largest body the creation of an order may have (`413` above it). */
export const PUBLIC_ORDER_BODY_LIMIT = '128kb';

/** Largest body the cancellation of an order may have (`413` above it): a short reason. */
export const PUBLIC_CANCEL_BODY_LIMIT = '4kb';

/** Page of the orders a key reads when it asks for none, and the largest it may ask for (each order carries its lines). */
export const PUBLIC_ORDERS_DEFAULT_PAGE = 20;
export const PUBLIC_ORDERS_MAX_PAGE = 50;

/** The longest reference, note of the order and reason of a cancellation, and the longest line of a note. */
export const PUBLIC_ORDER_LIMITS = Object.freeze({ reference: 100, note: 2000, noteLine: 300, reason: 200, seats: 99, quantity: 999, modifierQuantity: 99, cents: 100_000_000, paymentId: 64, paymentMethod: 30 });

/** A field the client may leave out or send as `null` (both mean absent). */
export const maybe = <T>(inner: Schema<T, false>) => optional(nullable(inner));

/** A single-line text of `min` to `max` characters, without control characters, line separators or invisible and bidirectional formatting characters (`format`). */
export const line = (max: number, min = 1) => refine(string({ min, max, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'format');

/** A free text of at most `max` characters over several lines (of the control characters only the line feed, and the carriage return before it, are accepted; a line of at most `maxLine`). */
export const multiline = (max: number, maxLine: number) =>
  refine(
    refine(string({ min: 1, max, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value.replace(/\r?\n/g, '')) ? [''] : []), 'format'),
    (value) => (value.split(/\r?\n/).some((row) => row.length > maxLine) ? [''] : []),
    'maxLength',
  );

/** An amount in cents. */
const dates = isoDate();

/** An instant with its time (`2026-12-14T19:30:00.000Z`): a date alone is refused, because it would silently mean midnight UTC. */
export const instant = (): Schema<Date, false> => ({ optional: false, parse: (value, path, context, depth) => dates.parse(typeof value === 'string' && !value.includes('T') ? '' : value, path, context, depth) });

const cents = () => integer({ min: 0, max: PUBLIC_ORDER_LIMITS.cents });

/** A kind of id the settings make up (the table, the price list, a payment): letters, digits, `_` and `-`. */
const textId = () => string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false });

const modifier = object({ productId: objectId(), type: enumOf(['add', 'remove', 'info'] as const), quantity: integer({ min: 1, max: PUBLIC_ORDER_LIMITS.modifierQuantity }), grossCents: cents() });

const orderLine = object({
  productId: objectId(),
  quantity: integer({ min: 1, max: PUBLIC_ORDER_LIMITS.quantity }),
  grossCents: cents(),
  note: maybe(multiline(LINE_NOTE_MAX, PUBLIC_ORDER_LIMITS.noteLine)),
  modifiers: maybe(array(modifier, { max: ORDER_MAX_VARIANTS })),
});

const address = object({
  street: maybe(line(ADDRESS_LIMITS.street)),
  postcode: maybe(line(ADDRESS_LIMITS.postcode)),
  city: maybe(line(ADDRESS_LIMITS.city)),
  province: maybe(line(ADDRESS_LIMITS.province)),
  country: maybe(string({ min: 2, max: 2, pattern: /^[A-Z]{2}$/, normalize: false })),
  notes: maybe(line(ADDRESS_LIMITS.notes)),
  latitude: maybe(number({ min: -90, max: 90 })),
  longitude: maybe(number({ min: -180, max: 180 })),
});

const customer = object({ name: maybe(personName(100)), telephone: maybe(phone()), email: maybe(email()), address: maybe(address) });

const payment = object({ id: line(PUBLIC_ORDER_LIMITS.paymentId), method: line(PUBLIC_ORDER_LIMITS.paymentMethod), amountCents: cents(), paidAt: maybe(instant()) });

/**
 * The body of the creation of an order, a closed allowlist (any other key is `unknown`; a field sent as `null` is a field left out). What needs the place, the products or the other fields (the discriminant, the total, the availability) is checked by the service, which
 * reports all it finds together.
 */
export const publicOrderBody = object({
  placeId: objectId(),
  reference: line(PUBLIC_ORDER_LIMITS.reference),
  tableId: maybe(textId()),
  deliveryType: maybe(enumOf(['delivery', 'pickup'] as const)),
  deliveryDate: maybe(instant()),
  priceListId: maybe(textId()),
  customer: maybe(customer),
  note: maybe(multiline(PUBLIC_ORDER_LIMITS.note, PUBLIC_ORDER_LIMITS.noteLine)),
  seats: maybe(integer({ min: 1, max: PUBLIC_ORDER_LIMITS.seats })),
  products: array(orderLine, { min: 1, max: ORDER_MAX_PRODUCTS }),
  shippingCents: maybe(cents()),
  discountCents: maybe(cents()),
  totalCents: cents(),
  payments: maybe(array(payment, { max: ORDER_MAX_PAYMENTS })),
});

/** Most different products and modifiers one order may name: each is read with all its prices. */
export const ORDER_MAX_DISTINCT_PRODUCTS = 500;

/** The validated body of the creation of an order. */
export type PublicOrderBody = Infer<typeof publicOrderBody>;

/** The body of the cancellation: a reason on one line, optional. */
export const cancellationBody = object({ reason: maybe(line(PUBLIC_ORDER_LIMITS.reason)) });

/** The validated body of the cancellation. */
export type CancellationBody = Infer<typeof cancellationBody>;

const cancellationValidator = validateBody(cancellationBody);

/** Validates the body of the cancellation, which may be left out altogether (an empty body is `{}`). */
export const optionalCancellationBody: RequestHandler = (req, res, next) => {
  if (req.body === undefined) {
    res.locals.input = { ...res.locals.input, body: validate(cancellationBody, {}, '(body)') };
    next();
    return;
  }
  cancellationValidator(req, res, next);
};

/** Path parameter of the routes on one order. */
export const publicOrderParams = object({ orderId: objectId() });

/** Path parameter of the description of the ordering of a place. */
export const publicOrderingParams = object({ placeId: objectId() });

/** Query of `GET /public/v1/orders`: the page, the filters (place, kind, state, the reference of the integrator) and `updatedSince` (an ISO 8601 instant). Nothing else. */
export const publicOrdersQuery = object({
  limit: optional(integerString({ min: 1, max: PUBLIC_ORDERS_MAX_PAGE })),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  placeId: optional(objectId()),
  type: optional(enumOf(PUBLIC_ORDER_TYPES)),
  status: optional(enumOf(PUBLIC_ORDER_STATUSES)),
  reference: optional(line(PUBLIC_ORDER_LIMITS.reference)),
  updatedSince: optional(isoInstant()),
});

/** The validated query of the list of the orders. */
export type PublicOrdersQuery = Infer<typeof publicOrdersQuery>;
