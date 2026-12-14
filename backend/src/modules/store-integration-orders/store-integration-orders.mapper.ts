import type { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { ORDER_MAX_PAYMENTS, ORDER_MAX_PRODUCTS, ORDER_MAX_VARIANTS, ORDER_NOTE_MAX, isoValue, listValue, momentValue, numberValue, textValue, variantTypeValue } from '../integration-orders/integration-orders.values.ts';
import type { VariantType } from '../integration-orders/integration-orders.values.ts';
import { isPublicOrder, isReceived } from '../public-orders/public-orders.origin.ts';
import { publicAddressOf, publicCloudOf, publicLinesOf } from '../public-orders/public-orders.read.ts';
import type { PublicOrderAddressItem, PublicOrderLineItem } from '../public-orders/public-orders.read.ts';
import { idOf, objectOf } from '../sales/sales.mapper.ts';

/** A variant of a line, as the store reads it. */
export interface StoreOrderVariant {
  readonly productId: string | null;
  readonly price: number | null;
  readonly type: VariantType | null;
  readonly qt: number | null;
}

/** A line of an order, as the store reads it. */
export interface StoreOrderLine {
  readonly productId: string | null;
  readonly price: number | null;
  readonly qt: number | null;
  readonly variants: readonly StoreOrderVariant[];
}

/** A payment of an order, as the store reads it (the keys of the allowlist; a value that is missing or has another type is `null`). */
export interface StoreOrderPayment {
  readonly id: string | null;
  readonly date: string | number | null;
  readonly channel: string | null;
  readonly type: string | null;
  readonly amount: number | null;
  readonly products: ReadonlyArray<{ readonly qt: number | null; readonly name: string | null; readonly price: number | null }>;
  readonly metadata: { readonly tip: number | null; readonly tipAmount: number | null };
}

/** An order of the point of sale of the store key. `requestRaw` is never in it. */
export interface StoreOrderItem {
  readonly id: string;
  readonly storeOrderId: string | null;
  readonly provider: string | null;
  readonly reference: string | null;
  readonly deliveryProviderReference: string | null;
  readonly tableId: string | null;
  readonly priceListId: string | null;
  readonly deliveryDate: string | null;
  readonly deliveryType: string | null;
  readonly deliveryProvider: string | null;
  readonly providedProvider: string | null;
  readonly customer: {
    readonly id: string | null;
    readonly fidelityCode: string | null;
    readonly name: string | null;
    readonly telephone: string | null;
    readonly email: string | null;
    readonly address: string | null;
  } | null;
  readonly note: string | null;
  readonly prepaid: boolean;
  readonly discountValue: number;
  readonly products: readonly StoreOrderLine[];
  readonly payments: readonly StoreOrderPayment[];
  readonly received: boolean;
  readonly canceled: boolean;
  readonly receivedAt: string | null;
  readonly outcome: string | null;
  readonly reason: string | null;
  readonly insertDate: string | null;
  readonly updateDate: string | null;
  /** Where the order comes from: `public` (the public API of Flood) or `integration` (a provider or the till). */
  readonly origin: 'public' | 'integration';
  /** The fields below are `null` for an order that did not come from the public API. The kind of order: `delivery`, `pickup` or `table`. */
  readonly type: string | null;
  /** The state of the order, changed by the store (`PUT .../status`) or by the integrator. */
  readonly status: string | null;
  /** The number of writes of the order, from 1. */
  readonly version: number | null;
  readonly seats: number | null;
  /** The address in parts, with the coordinates when the integrator sent them. */
  readonly addressDetails: PublicOrderAddressItem | null;
  /** The lines in cents, with their notes and the modifiers per unit of the line. */
  readonly lines: readonly PublicOrderLineItem[] | null;
  readonly shippingCents: number | null;
  readonly discountCents: number | null;
  readonly totalCents: number | null;
  readonly currency: string | null;
  readonly priceMismatch: boolean | null;
  /** The estimate of the store, in ISO 8601. */
  readonly eta: string | null;
}

/**
 * An order as the store reads it, from an allowlist of fields. Every field is read tolerantly (the provider wrote the document): one that is missing or has the wrong type is `null` (a flag `false`, the discount `0`, a list empty) and never an error. An order of the
 * public API is `received` when the store took it in charge (`floodCloud.receivedAt`), never by the legacy flag, which such an order never has; the fields only it has are `null` in the others.
 *
 * @param document The order, read with `STORE_PROJECTION`.
 */
export function storeOrderItem(document: Document): StoreOrderItem {
  const cloud = objectOf(document['floodCloud']);
  const customer = objectOf(document['customer']);
  const isPublic = isPublicOrder(document);
  const fromPublic = isPublic ? publicCloudOf(document) : null;
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    storeOrderId: textValue(cloud?.['storeOrderId'], 64),
    provider: textValue(document['provider'], 40),
    reference: textValue(document['reference'], 200),
    deliveryProviderReference: textValue(document['deliveryProviderReference'], 200),
    tableId: textValue(document['tableId'], 40),
    priceListId: textValue(document['priceListId'], 64),
    deliveryDate: isoValue(document['deliveryDate']),
    deliveryType: textValue(document['deliveryType'], 40),
    deliveryProvider: textValue(document['deliveryProvider'], 80),
    providedProvider: textValue(document['providedProvider'], 80),
    customer:
      customer === null
        ? null
        : {
            id: textValue(customer['_id'], 64),
            fidelityCode: textValue(objectOf(customer['fidelity'])?.['code'], 64),
            name: textValue(customer['name'], 200),
            telephone: textValue(customer['telephone'], 40),
            email: textValue(customer['email'], 254),
            address: textValue(customer['address'], 500),
          },
    note: textValue(document['note'], ORDER_NOTE_MAX),
    prepaid: document['prepaid'] === true,
    discountValue: numberValue(document['discountValue']) ?? 0,
    products: listValue(document['products'], ORDER_MAX_PRODUCTS).map((entry): StoreOrderLine => {
      const row = objectOf(entry);
      return {
        productId: idOf(row?.['_id']),
        price: numberValue(row?.['price']),
        qt: numberValue(row?.['qt']),
        variants: listValue(row?.['variants'], ORDER_MAX_VARIANTS).map((variantEntry): StoreOrderVariant => {
          const variant = objectOf(variantEntry);
          return { productId: idOf(variant?.['_id']), price: numberValue(variant?.['price']), type: variantTypeValue(variant?.['type']), qt: numberValue(variant?.['qt']) };
        }),
      };
    }),
    payments: listValue(document['payments'], ORDER_MAX_PAYMENTS).map((entry): StoreOrderPayment => {
      const payment = objectOf(entry);
      const metadata = objectOf(payment?.['metadata']);
      return {
        id: textValue(payment?.['id'], 100),
        date: momentValue(payment?.['date']),
        channel: textValue(payment?.['channel'], 80),
        type: textValue(payment?.['type'], 40),
        amount: numberValue(payment?.['amount']),
        products: listValue(payment?.['products'], ORDER_MAX_PRODUCTS).map((productEntry) => {
          const product = objectOf(productEntry);
          return { qt: numberValue(product?.['qt']), name: textValue(product?.['name'], 200), price: numberValue(product?.['price']) };
        }),
        metadata: { tip: numberValue(metadata?.['tip']), tipAmount: numberValue(metadata?.['tipAmount']) },
      };
    }),
    received: isReceived(document),
    canceled: document['canceled'] === true,
    receivedAt: isoValue(cloud?.['receivedAt']),
    outcome: textValue(cloud?.['outcome'], 20),
    reason: textValue(cloud?.['reason'], 200),
    insertDate: isoValue(document['insertDate']),
    updateDate: isoValue(document['updateDate']),
    origin: isPublic ? 'public' : 'integration',
    type: fromPublic?.type ?? null,
    status: fromPublic?.status ?? null,
    version: fromPublic?.version ?? null,
    seats: fromPublic?.seats ?? null,
    addressDetails: isPublic ? publicAddressOf(cloud?.['address']) : null,
    lines: isPublic ? publicLinesOf(cloud?.['lines']) : null,
    shippingCents: fromPublic?.shippingCents ?? null,
    discountCents: fromPublic?.discountCents ?? null,
    totalCents: fromPublic?.totalCents ?? null,
    currency: fromPublic?.currency ?? null,
    priceMismatch: fromPublic?.priceMismatch ?? null,
    eta: fromPublic?.eta ?? null,
  };
}
