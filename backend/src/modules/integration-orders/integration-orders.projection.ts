import type { Document } from 'mongodb';
import { ORDER_MAX_PAYMENTS, ORDER_MAX_PRODUCTS } from './integration-orders.values.ts';

/**
 * Reads at most `max` elements of an array field, so that a huge document of the legacy is never loaded whole; a value that is not an array is read as it is (the mappers are tolerant). It replaces the inclusion of the sub-fields of the array, which
 * a projection cannot combine with a slice: the mappers pick the fields they show.
 *
 * @param field Name of the top-level field.
 * @param max Most elements read.
 */
export const sliceOf = (field: string, max: number): Document => ({ $cond: [{ $isArray: `$${field}` }, { $slice: [`$${field}`, max] }, `$${field}`] });

/** The lines of an order, at most {@link ORDER_MAX_PRODUCTS}. */
export const PRODUCTS_SLICE: Document = Object.freeze(sliceOf('products', ORDER_MAX_PRODUCTS));

/** The payments of an order, at most {@link ORDER_MAX_PAYMENTS}. */
export const PAYMENTS_SLICE: Document = Object.freeze(sliceOf('payments', ORDER_MAX_PAYMENTS));

/** What the rows of the list read of an order, and nothing else: the place, the provider, the references, the dates, the name of the customer, the flags, the origin and the moment the store took the order in charge (an order of the public API has no `received` flag), for an order of the public API its kind, state, total and the number of its last event, and what the total needs of the lines (never the request as the provider sent it, the contact data of the customer or the payments). */
export const ROW_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  products: PRODUCTS_SLICE,
  placeId: 1,
  provider: 1,
  reference: 1,
  tableId: 1,
  insertDate: 1,
  deliveryDate: 1,
  'customer.name': 1,
  prepaid: 1,
  discountValue: 1,
  received: 1,
  canceled: 1,
  'floodCloud.origin': 1,
  'floodCloud.receivedAt': 1,
  'floodCloud.type': 1,
  'floodCloud.status': 1,
  'floodCloud.eventSeq': 1,
  'floodCloud.totalCents': 1,
});

/**
 * What the detail of an order reads besides the rows: the references, the delivery, the note, the contact data of the customer, the ids of the lines (to look their names up in the catalog), the payments (amount, type, channel and date) and what this backend wrote about the
 * order (`floodCloud`: the id the store chose, when it took the order in charge, how it ended and why) and, for an order of the public API, who canceled it, the estimate, the price warning, the seats, the shipping and the structured address. Never `requestRaw`, the request as the provider sent it, nor the key that made the order, its events or its version.
 */
export const DETAIL_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  payments: PAYMENTS_SLICE,
  ...ROW_PROJECTION,
  deliveryProviderReference: 1,
  deliveryType: 1,
  deliveryProvider: 1,
  providedProvider: 1,
  priceListId: 1,
  note: 1,
  updateDate: 1,
  'customer._id': 1,
  'customer.telephone': 1,
  'customer.email': 1,
  'customer.address': 1,
  'customer.fidelity.code': 1,
  'floodCloud.storeOrderId': 1,
  'floodCloud.outcome': 1,
  'floodCloud.reason': 1,
  'floodCloud.canceledBy': 1,
  'floodCloud.eta': 1,
  'floodCloud.priceMismatch': 1,
  'floodCloud.seats': 1,
  'floodCloud.shippingCents': 1,
  'floodCloud.address.street': 1,
  'floodCloud.address.postcode': 1,
  'floodCloud.address.city': 1,
  'floodCloud.address.province': 1,
  'floodCloud.address.country': 1,
  'floodCloud.address.notes': 1,
  'floodCloud.address.latitude': 1,
  'floodCloud.address.longitude': 1,
});
