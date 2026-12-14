import type { Document } from 'mongodb';
import { isoValue, listValue, numberValue, textValue, ORDER_MAX_PAYMENTS } from '../integration-orders/integration-orders.values.ts';
import { idOf, objectOf } from '../sales/sales.mapper.ts';
import { publicAddressOf, publicCloudOf, publicLinesOf } from './public-orders.read.ts';
import type { PublicOrderAddressItem, PublicOrderLineItem } from './public-orders.read.ts';

/** How long an order may be `pending` before it is `overdue`: 2 minutes. */
export const OVERDUE_AFTER_MS = 2 * 60_000;

/** An order scheduled more than this ahead of its insertion counts its delay from this long before its date: 60 minutes. */
export const SCHEDULED_AHEAD_MS = 60 * 60_000;

/** A payment of an order as the public API shows it. */
export interface PublicPaymentItem {
  readonly id: string | null;
  readonly method: string | null;
  readonly amountCents: number | null;
  readonly paidAt: string | null;
}

/** An order as the public API shows it: the data of the integrator in cents, the state, and what the server of the place did with it. Never the key that made it, the events or the version. */
export interface PublicOrder {
  readonly id: string | null;
  readonly placeId: string | null;
  readonly reference: string | null;
  readonly type: string | null;
  readonly status: string | null;
  /** The server of the place saved the order (the number of its last event is at or below the position the server confirmed). It is not the state of the order. */
  readonly delivered: boolean;
  /** The order is still `pending` after 2 minutes (counted from 60 minutes before an order scheduled further ahead). */
  readonly overdue: boolean;
  readonly priceMismatch: boolean;
  readonly tableId: string | null;
  readonly seats: number | null;
  readonly deliveryDate: string | null;
  readonly priceListId: string | null;
  readonly customer: { readonly name: string | null; readonly telephone: string | null; readonly email: string | null; readonly address: PublicOrderAddressItem | null } | null;
  readonly note: string | null;
  readonly products: readonly PublicOrderLineItem[];
  readonly currency: string | null;
  readonly shippingCents: number | null;
  readonly discountCents: number | null;
  readonly totalCents: number | null;
  readonly payments: readonly PublicPaymentItem[];
  readonly eta: string | null;
  readonly reason: string | null;
  readonly canceledBy: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** The payments of the legacy document in cents (`Math.round`: `1.15` is 115, never 114). */
function paymentsOf(raw: unknown): PublicPaymentItem[] {
  return listValue(raw, ORDER_MAX_PAYMENTS).map((entry): PublicPaymentItem => {
    const payment = objectOf(entry);
    const amount = numberValue(payment?.['amount']);
    return { id: textValue(payment?.['id'], 64), method: textValue(payment?.['type'], 30), amountCents: amount === null ? null : Math.round(amount * 100), paidAt: isoValue(payment?.['date']) };
  });
}

/**
 * Whether a pending order is late: 2 minutes after it was made, or after 60 minutes before its date when that is more than 60 minutes after it was made. The one rule the public API and the backoffice share.
 *
 * @param status The state of the order.
 * @param insertedMs When the order was made, `null` when unknown (never late then).
 * @param deliveryMs The date of the order, `null` when it has none.
 * @param nowMs The current instant.
 */
export function isOverdue(status: string | null, insertedMs: number | null, deliveryMs: number | null, nowMs: number): boolean {
  if (status !== 'pending' || insertedMs === null) {
    return false;
  }
  const since = deliveryMs !== null && deliveryMs - insertedMs > SCHEDULED_AHEAD_MS ? deliveryMs - SCHEDULED_AHEAD_MS : insertedMs;
  return nowMs - since > OVERDUE_AFTER_MS;
}

/**
 * The public representation of an order read with the projection of the public orders. The amounts are the cents of `floodCloud`; only the payments, which the legacy keeps as decimal units, are converted back.
 *
 * @param document The stored order.
 * @param ackedSeq The position of the events the server of the place confirmed, `null` when it never did.
 * @param nowMs The current instant.
 */
export function toPublicOrder(document: Document, ackedSeq: number | null, nowMs: number): PublicOrder {
  const cloud = publicCloudOf(document);
  const customer = objectOf(document['customer']);
  const address = publicAddressOf(objectOf(document['floodCloud'])?.['address']);
  const name = textValue(customer?.['name'], 100);
  const telephone = textValue(customer?.['telephone'], 32);
  const email = textValue(customer?.['email'], 254);
  const deliveryDate = document['deliveryDate'] instanceof Date ? document['deliveryDate'] : null;
  const inserted = document['insertDate'] instanceof Date ? document['insertDate'] : null;
  return {
    id: idOf(document['_id']),
    placeId: idOf(document['placeId']),
    reference: textValue(document['reference'], 100),
    type: cloud.type,
    status: cloud.status,
    delivered: cloud.eventSeq !== null && ackedSeq !== null && cloud.eventSeq <= ackedSeq,
    overdue: isOverdue(cloud.status, inserted?.getTime() ?? null, deliveryDate?.getTime() ?? null, nowMs),
    priceMismatch: cloud.priceMismatch,
    tableId: textValue(document['tableId'], 64),
    seats: cloud.seats,
    deliveryDate: isoValue(document['deliveryDate']),
    priceListId: textValue(document['priceListId'], 64),
    customer: name === null && telephone === null && email === null && address === null ? null : { name, telephone, email, address },
    note: textValue(document['note'], 2000),
    products: publicLinesOf(objectOf(document['floodCloud'])?.['lines']),
    currency: cloud.currency,
    shippingCents: cloud.shippingCents,
    discountCents: cloud.discountCents,
    totalCents: cloud.totalCents,
    payments: paymentsOf(document['payments']),
    eta: cloud.eta,
    reason: cloud.reason,
    canceledBy: cloud.canceledBy,
    createdAt: isoValue(document['insertDate']),
    updatedAt: isoValue(document['updateDate']),
  };
}
