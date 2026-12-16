import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import { either } from '../sales/sales.filters.ts';
import { PAYMENTS_SLICE, PRODUCTS_SLICE } from '../integration-orders/integration-orders.projection.ts';
import { NOT_PUBLIC_ORIGIN, PUBLIC_ORIGIN } from '../public-orders/public-orders.origin.ts';
import type { PutOrderBody } from './store-integration-orders.schemas.ts';

/** The provider of an order the store writes when it names none. */
export const DEFAULT_PROVIDER = 'flood';

/** The owned fields a write may remove when the body leaves them out (a replacement replaces: an optional that is absent is taken away). */
const REMOVABLE = Object.freeze(['reference', 'deliveryProviderReference', 'tableId', 'priceListId', 'deliveryDate', 'deliveryType', 'deliveryProvider', 'providedProvider', 'customer', 'note', 'payments'] as const);

/**
 * The key of an order: the point of sale and the id the store chose, the unique key that makes the write of an order a replacement.
 *
 * @param placeId The point of sale of the store key.
 * @param orderId The id of the order in the path.
 */
export const orderKey = (placeId: ObjectId, orderId: string): string => `${placeId.toHexString()}|${orderId}`;

/** The `ObjectId` an id of the path stands for when it is 24 hexadecimal characters (an order a provider wrote is addressed by its `_id`), else `null`. */
export const providerIdOf = (orderId: string): ObjectId | null => (/^[0-9a-fA-F]{24}$/.test(orderId) ? ObjectId.createFromHexString(orderId) : null);

/** Refuses a point of sale that is not an `ObjectId`: a filter without it could reach the orders of every point of sale. */
function assertPlace(placeId: ObjectId): void {
  if (!(placeId instanceof ObjectId)) {
    throw new Error('A filter of the orders of the integrations needs the id of one point of sale');
  }
}

/**
 * The filter of the order the store created: the key of the point of sale and the id, bound to the point of sale (as an `ObjectId` or as text). With {@link providerFilter} the only filters of a write, a read and a deletion by id.
 *
 * @throws {Error} If the point of sale is not an `ObjectId`.
 */
export function keyFilter(placeId: ObjectId, orderId: string): Filter<Document> {
  assertPlace(placeId);
  return { placeId: either(placeId), 'floodCloud.key': indexedText(orderKey(placeId, orderId)) };
}

/**
 * The filter of an order a provider wrote, by its `_id`: it must be of the point of sale and have no key of ours.
 *
 * @throws {Error} If the point of sale is not an `ObjectId`.
 */
export function providerFilter(placeId: ObjectId, id: ObjectId): Filter<Document> {
  assertPlace(placeId);
  return { _id: id, placeId: either(placeId), 'floodCloud.key': { $not: { $type: 'string' } } };
}

/**
 * The filter of an order a provider wrote that **a write may change**: the one of {@link providerFilter} that did not come from the public API. The orders of the public API change state through their own write, never through the replacement of the till, so the filter of a
 * write (and of a deletion) never matches one: the guarantee is in the filter of the write itself, not in a read made before it.
 *
 * @throws {Error} If the point of sale is not an `ObjectId`.
 */
export function providerWriteFilter(placeId: ObjectId, id: ObjectId): Filter<Document> {
  return { $and: [providerFilter(placeId, id), NOT_PUBLIC_ORIGIN] };
}

/**
 * The filter of an order of the public API of the point of sale by its `_id`: the one of {@link providerFilter} (the orders of the public API have no key of ours) that came from the public API.
 *
 * @throws {Error} If the point of sale is not an `ObjectId`.
 */
export function publicOrderFilter(placeId: ObjectId, id: ObjectId): Filter<Document> {
  return { $and: [providerFilter(placeId, id), PUBLIC_ORIGIN] };
}

/** The changes of a write: what is set, what is taken away. */
export interface OrderChanges {
  readonly set: Document;
  readonly unset: readonly string[];
}

/**
 * The fields of an order built one by one from the validated body, never from the body itself. A replacement sets what the body carries and takes away what it leaves out; `received` and `canceled` are written as `true` or left out (the legacy's way); `received` is `true`
 * unless the body says `false`; the provider is set only when the body names it (an existing order keeps its own, a new one gets {@link DEFAULT_PROVIDER}).
 *
 * @param body The validated body.
 * @param now The instant of the write.
 */
export function buildOrderChanges(body: PutOrderBody, now: Date): OrderChanges {
  const present = (value: unknown): boolean => value !== undefined && value !== null;
  const set: Document = {
    updateDate: now,
    prepaid: body.prepaid === true,
    discountValue: body.discountValue ?? 0,
    products: body.products.map((row) => ({
      _id: row.productId,
      price: row.price,
      qt: row.qt,
      variants: (row.variants ?? []).map((variant) => ({ _id: variant.productId, price: variant.price, type: variant.type, qt: variant.qt })),
    })),
  };
  const optional: Record<(typeof REMOVABLE)[number] | 'provider', unknown> = {
    provider: body.provider,
    reference: body.reference,
    deliveryProviderReference: body.deliveryProviderReference,
    tableId: body.tableId,
    priceListId: body.priceListId,
    deliveryDate: body.deliveryDate,
    deliveryType: body.deliveryType,
    deliveryProvider: body.deliveryProvider,
    providedProvider: body.providedProvider,
    customer: body.customer === undefined || body.customer === null ? undefined : customerOf(body.customer),
    note: body.note,
    payments: body.payments === undefined || body.payments === null ? undefined : body.payments.map(paymentOf),
  };
  const unset: string[] = [];
  for (const [name, value] of Object.entries(optional)) {
    if (present(value)) {
      set[name] = value;
    } else if (name !== 'provider') {
      unset.push(name);
    }
  }
  // `received` defaults to `true` (an order the store wrote is already in its hands); both flags are `true` or absent.
  if (body.received !== false) {
    set['received'] = true;
  } else {
    unset.push('received');
  }
  if (body.canceled === true) {
    set['canceled'] = true;
  } else {
    unset.push('canceled');
  }
  return { set, unset };
}

/** The customer of the stored order, with only the fields that were sent. */
function customerOf(customer: NonNullable<PutOrderBody['customer']>): Document {
  const out: Document = {};
  const assign = (name: string, value: unknown): void => {
    if (value !== undefined && value !== null) {
      out[name] = value;
    }
  };
  assign('_id', customer.id);
  assign('name', customer.name);
  assign('telephone', customer.telephone);
  assign('email', customer.email);
  assign('address', customer.address);
  if (customer.fidelityCode !== undefined && customer.fidelityCode !== null) {
    out['fidelity'] = { code: customer.fidelityCode };
  }
  return out;
}

/** A payment of the stored order, with only the fields that were sent. */
function paymentOf(payment: NonNullable<PutOrderBody['payments']>[number]): Document {
  const out: Document = {};
  for (const name of ['id', 'date', 'channel', 'type', 'amount'] as const) {
    if (payment[name] !== undefined && payment[name] !== null) {
      out[name] = payment[name];
    }
  }
  if (payment.products !== undefined && payment.products !== null) {
    out['products'] = payment.products.map((product) => Object.fromEntries(Object.entries(product).filter(([, value]) => value !== null)));
  }
  if (payment.metadata !== undefined && payment.metadata !== null) {
    out['metadata'] = Object.fromEntries(Object.entries(payment.metadata).filter(([, value]) => value !== null));
  }
  return out;
}

/** What a read of an order of a point of sale asks the database for: the fields of the contract and never `requestRaw` nor the key. */
export const STORE_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  products: PRODUCTS_SLICE,
  payments: PAYMENTS_SLICE,
  provider: 1,
  reference: 1,
  deliveryProviderReference: 1,
  tableId: 1,
  priceListId: 1,
  deliveryDate: 1,
  deliveryType: 1,
  deliveryProvider: 1,
  providedProvider: 1,
  'customer._id': 1,
  'customer.fidelity.code': 1,
  'customer.name': 1,
  'customer.telephone': 1,
  'customer.email': 1,
  'customer.address': 1,
  note: 1,
  prepaid: 1,
  discountValue: 1,
  received: 1,
  canceled: 1,
  insertDate: 1,
  updateDate: 1,
  'floodCloud.storeOrderId': 1,
  'floodCloud.receivedAt': 1,
  'floodCloud.outcome': 1,
  'floodCloud.reason': 1,
  'floodCloud.origin': 1,
  'floodCloud.type': 1,
  'floodCloud.status': 1,
  'floodCloud.version': 1,
  'floodCloud.seats': 1,
  'floodCloud.address': 1,
  'floodCloud.lines': 1,
  'floodCloud.shippingCents': 1,
  'floodCloud.discountCents': 1,
  'floodCloud.totalCents': 1,
  'floodCloud.currency': 1,
  'floodCloud.priceMismatch': 1,
  'floodCloud.eta': 1,
});
