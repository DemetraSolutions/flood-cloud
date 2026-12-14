import type { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PublicOrderType } from './public-orders.states.ts';

/** The provider written on an order of the public API: the legacy's name for Flood's own orders. */
export const PUBLIC_ORDER_PROVIDER = 'flood';

/** The kinds of change a line may have: an extra, a removal and an information, as the public API names them. */
export type ModifierKind = 'add' | 'remove' | 'info';

/** How the legacy writes the kind of a modifier (`variants[].type`): `p` an extra, `m` a removal, `i` an information. */
const LEGACY_KIND: Readonly<Record<ModifierKind, 'p' | 'm' | 'i'>> = Object.freeze({ add: 'p', remove: 'm', info: 'i' });

/** A modifier of a line, as the integrator sent it: its quantity is **per unit of the line**. */
export interface PublicOrderModifier {
  readonly productId: ObjectId;
  readonly type: ModifierKind;
  readonly quantity: number;
  /** The price of one modifier, in cents, tax included (`0` for a removal and an information). */
  readonly grossCents: number;
}

/** A line of an order, as the integrator sent it. */
export interface PublicOrderLine {
  readonly productId: ObjectId;
  readonly quantity: number;
  /** The price of one unit, in cents, tax included. */
  readonly grossCents: number;
  readonly note: string | null;
  readonly modifiers: readonly PublicOrderModifier[];
}

/** The address of a delivery, structured; every part may be missing. */
export interface PublicOrderAddress {
  readonly street: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly country: string | null;
  readonly notes: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
}

/** The customer of an order: the name and the contact data, and the address of a delivery. */
export interface PublicOrderCustomer {
  readonly name: string | null;
  readonly telephone: string | null;
  readonly email: string | null;
  readonly address: PublicOrderAddress | null;
}

/** A payment the integrator reports as already made. */
export interface PublicOrderPayment {
  readonly id: string;
  readonly method: string;
  readonly amountCents: number;
  readonly paidAt: Date | null;
}

/**
 * An order the public API creates, as the service validated and completed it: everything the document needs, nothing of the request that was not checked. The group, the key and the point of sale come from the authentication and the perimeter of the key, never
 * from the body.
 */
export interface PublicOrderDraft {
  readonly placeId: ObjectId;
  readonly apiKeyId: ObjectId;
  readonly reference: string;
  readonly type: PublicOrderType;
  /** The table, only for an order of a table. */
  readonly tableId: string | null;
  /** The seats, only for an order of a table. */
  readonly seats: number | null;
  readonly priceListId: string | null;
  /** When the order is wanted; `null` for as soon as possible. */
  readonly deliveryDate: Date | null;
  readonly customer: PublicOrderCustomer | null;
  readonly note: string | null;
  readonly lines: readonly PublicOrderLine[];
  readonly shippingCents: number;
  readonly discountCents: number;
  readonly totalCents: number;
  readonly currency: string;
  readonly payments: readonly PublicOrderPayment[];
  /** Whether a price differs from the one of the price list: the order is accepted all the same. */
  readonly priceMismatch: boolean;
}

/**
 * The unique key of an order of the public API: the key that created it, the point of sale and the reference the integrator chose. The same reference of the same key and place is the same order; it is a text, never a path.
 *
 * @param apiKeyId The key that creates the order.
 * @param placeId The point of sale.
 * @param reference The reference of the integrator.
 */
export const publicKeyOf = (apiKeyId: ObjectId, placeId: ObjectId, reference: string): string => `${apiKeyId.toHexString()}|${placeId.toHexString()}|${reference}`;

/** An amount in cents as the legacy keeps it: decimal units. The division of two integers is exact to the nearest double, so the decimal the integrator sent reads back unchanged. */
export const decimalOf = (cents: number): number => cents / 100;

/** The text of the address a document of the legacy has: the parts that exist, in the order of an envelope, joined by commas. */
export function addressTextOf(address: PublicOrderAddress): string | null {
  const parts = [address.street, address.postcode, address.city, address.province, address.country, address.notes].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

/** The customer of the legacy document: only the parts that were sent, the address as one text. `null` when there is nothing to write. */
function legacyCustomerOf(customer: PublicOrderCustomer | null): Document | null {
  if (customer === null) {
    return null;
  }
  const out: Document = {};
  for (const name of ['name', 'telephone', 'email'] as const) {
    if (customer[name] !== null) {
      out[name] = customer[name];
    }
  }
  const address = customer.address === null ? null : addressTextOf(customer.address);
  if (address !== null) {
    out['address'] = address;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** The structured address of `floodCloud`, only with the parts that exist. */
function structuredAddressOf(address: PublicOrderAddress): Document {
  return Object.fromEntries(Object.entries(address).filter(([, value]) => value !== null));
}

/**
 * The line of the legacy document. The quantity of a modifier of the public contract is per unit of the line, and in the legacy it is the **absolute** quantity of the line (`variants[].qt`, which the total never multiplies): it is stored as the quantity of the line
 * times the one of the modifier, so the total the document declares is the one the integrator sent.
 */
function legacyLineOf(line: PublicOrderLine): Document {
  return {
    _id: line.productId,
    price: decimalOf(line.grossCents),
    qt: line.quantity,
    variants: line.modifiers.map((modifier) => ({ _id: modifier.productId, price: decimalOf(modifier.grossCents), type: LEGACY_KIND[modifier.type], qt: line.quantity * modifier.quantity })),
  };
}

/** The line as `floodCloud` keeps it: in cents, with the note and the modifiers per unit, as the integrator sent them. */
function cloudLineOf(line: PublicOrderLine): Document {
  return {
    productId: line.productId,
    quantity: line.quantity,
    grossCents: line.grossCents,
    ...(line.note === null ? {} : { note: line.note }),
    modifiers: line.modifiers.map((modifier) => ({ productId: modifier.productId, type: modifier.type, quantity: modifier.quantity, grossCents: modifier.grossCents })),
  };
}

/** The sum of what the payments say they paid, in cents. */
const paidCents = (payments: readonly PublicOrderPayment[]): number => payments.reduce((sum, payment) => sum + payment.amountCents, 0);

/**
 * The document of a new order in `integration_orders`: the shape the legacy and the till read (`placeId`, `provider: 'flood'`, `reference`, the table or the delivery, the customer with one text for the address, the lines with their variants, the payments, the dates, the
 * discount in decimal units) and `floodCloud`, where the rest of the contract lives in cents (`origin: 'public'`, the key, the unique `publicKey`, the type, the state and its history, the version, the number of the event, the address in parts, the lines, shipping,
 * discount, total, currency, `priceMismatch`, `seats`, `receivedAt` absent until the store takes the order). **`received` is never written** on such an order: the legacy deletes the documents with that flag after some days, and the moment the store took the order in
 * charge is `floodCloud.receivedAt`.
 *
 * @param draft The validated order.
 * @param id The `_id` of the new document (generated before the event is recorded, which is about it).
 * @param eventSeq The number of the event `order.created` of the point of sale, recorded in the same transaction.
 * @param now The instant of the creation: the insertion and update date, and the first entry of the history.
 * @returns The document to insert.
 */
export function buildPublicOrderDocument(draft: PublicOrderDraft, id: ObjectId, eventSeq: number, now: Date): Document {
  const customer = legacyCustomerOf(draft.customer);
  const address = draft.customer?.address ?? null;
  return {
    _id: id,
    placeId: draft.placeId,
    provider: PUBLIC_ORDER_PROVIDER,
    reference: draft.reference,
    ...(draft.tableId === null ? {} : { tableId: draft.tableId }),
    ...(draft.priceListId === null ? {} : { priceListId: draft.priceListId }),
    deliveryDate: draft.deliveryDate,
    ...(draft.type === 'table' ? {} : { deliveryType: draft.type }),
    ...(customer === null ? {} : { customer }),
    ...(draft.note === null ? {} : { note: draft.note }),
    discountValue: decimalOf(draft.discountCents),
    prepaid: paidCents(draft.payments) > 0 && paidCents(draft.payments) >= draft.totalCents,
    products: draft.lines.map(legacyLineOf),
    payments: draft.payments.map((payment) => ({ id: payment.id, date: payment.paidAt ?? now, type: payment.method, amount: decimalOf(payment.amountCents) })),
    insertDate: now,
    updateDate: now,
    floodCloud: {
      origin: 'public',
      apiKeyId: draft.apiKeyId,
      publicKey: publicKeyOf(draft.apiKeyId, draft.placeId, draft.reference),
      type: draft.type,
      status: 'pending',
      statusHistory: [{ status: 'pending', at: now, by: 'integrator' }],
      version: 1,
      eventSeq,
      ...(draft.seats === null ? {} : { seats: draft.seats }),
      ...(address === null ? {} : { address: structuredAddressOf(address) }),
      lines: draft.lines.map(cloudLineOf),
      shippingCents: draft.shippingCents,
      discountCents: draft.discountCents,
      totalCents: draft.totalCents,
      currency: draft.currency,
      priceMismatch: draft.priceMismatch,
    },
  };
}
