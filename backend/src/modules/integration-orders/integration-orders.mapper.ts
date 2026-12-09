import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { idOf, listOf, localizedOf, numberOf, objectOf } from '../sales/sales.mapper.ts';
import { declaredTotal, paidOf } from './integration-orders.total.ts';
import { ORDER_MAX_PAYMENTS, ORDER_MAX_PRODUCTS, ORDER_MAX_VARIANTS, ORDER_NOTE_MAX, isTableOrder, isoValue, listValue, momentValue, numberValue, statusValue, textValue, variantTypeValue } from './integration-orders.values.ts';
import type { VariantType } from './integration-orders.values.ts';
import type { OrderStatus, OrderType } from './integration-orders.schemas.ts';

/** The row of the list of the orders of the integrations: one order, with the name of its place and the total it declares. */
export interface IntegrationOrderRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly placeName: string | null;
  readonly provider: string | null;
  readonly reference: string | null;
  /** `table` for an order that has a table, `delivery` for the others (delivery and take-away). */
  readonly type: OrderType;
  readonly tableId: string | null;
  /** Derived from the flags of the order: `canceled`, else `received` (the till took it in charge), else `new`. */
  readonly status: OrderStatus;
  /** When the order was inserted, in ISO 8601; `null` when missing or not a date. */
  readonly insertedAt: string | null;
  readonly deliveryDate: string | null;
  /** The name of the customer; nothing else of him is in the list. */
  readonly customerName: string | null;
  readonly prepaid: boolean;
  /** The product rows of the order, the variants not counted. */
  readonly itemsCount: number;
  /** The total the order declares (see `declaredTotal`); `null` when a line that counts cannot be read. */
  readonly total: number | null;
}

/** A variant of a line of an order. */
export interface IntegrationOrderVariant {
  readonly productId: string | null;
  /** The name in the catalog of the group; `null` when the product is not found. */
  readonly name: string | null;
  readonly price: number | null;
  readonly quantity: number | null;
  readonly type: VariantType | null;
}

/** A line of an order. */
export interface IntegrationOrderLine {
  readonly productId: string | null;
  readonly name: string | null;
  /** The unit price, tax included. */
  readonly price: number | null;
  readonly quantity: number | null;
  readonly variants: readonly IntegrationOrderVariant[];
}

/** The customer of an order. */
export interface IntegrationOrderCustomer {
  readonly id: string | null;
  readonly name: string | null;
  readonly telephone: string | null;
  readonly email: string | null;
  /** Only when the stored address is a text. */
  readonly address: string | null;
  readonly fidelityCode: string | null;
}

/** A payment of an order. */
export interface IntegrationOrderPayment {
  readonly amount: number | null;
  readonly type: string | null;
  readonly channel: string | null;
  readonly date: string | number | null;
}

/** One order as the detail shows it. */
export interface IntegrationOrderDetail extends IntegrationOrderRow {
  /** The id the store chose for the order, when it created it through this backend. */
  readonly storeOrderId: string | null;
  readonly deliveryProviderReference: string | null;
  readonly deliveryType: string | null;
  readonly deliveryProvider: string | null;
  readonly providedProvider: string | null;
  readonly priceListId: string | null;
  readonly note: string | null;
  readonly discountValue: number;
  /** The sum of the lines, before the discount. */
  readonly gross: number | null;
  readonly customer: IntegrationOrderCustomer | null;
  readonly products: readonly IntegrationOrderLine[];
  readonly payments: readonly IntegrationOrderPayment[];
  /** What the payments add up to; `null` when the sum is not a finite number. */
  readonly paid: number | null;
  /** When the store took the order in charge through this backend, in ISO 8601. */
  readonly receivedAt: string | null;
  readonly outcome: string | null;
  readonly reason: string | null;
  readonly updatedAt: string | null;
}

/** The ids of the places of some orders, as `ObjectId`s and without repeats. */
export function placeIdsOf(documents: readonly Document[]): ObjectId[] {
  return [...new Set(documents.flatMap((document) => idOf(document['placeId']) ?? []))].map((id) => ObjectId.createFromHexString(id));
}

/**
 * The names of the products a detail shows are looked up by the ids of its lines: those of the products and of their variants, as shown (the caps of the detail applied), without repeats.
 *
 * @param document The order, read with the projection of the detail.
 */
export function productIdsOf(document: Document): ObjectId[] {
  const ids = listValue(document['products'], ORDER_MAX_PRODUCTS).flatMap((entry) => {
    const row = objectOf(entry);
    return [idOf(row?.['_id']), ...listValue(row?.['variants'], ORDER_MAX_VARIANTS).map((variant) => idOf(objectOf(variant)?.['_id']))];
  });
  return [...new Set(ids.filter((id): id is string => id !== null))].map((id) => ObjectId.createFromHexString(id));
}

/**
 * An order of the list. Every field is read tolerantly (the documents are the legacy's): a field that is missing or has the wrong type is `null` (a flag `false`, a count `0`) and never an error.
 *
 * @param document The order, read with the projection of the rows.
 * @param places The names of the places of the page, by hexadecimal id of the place.
 */
export function integrationOrderRow(document: Document, places: ReadonlyMap<string, string>): IntegrationOrderRow {
  const placeId = idOf(document['placeId']);
  const { itemsCount, total } = declaredTotal(document['products'], document['discountValue']);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    placeId,
    placeName: placeId === null ? null : (places.get(placeId) ?? null),
    provider: textValue(document['provider'], 40),
    reference: textValue(document['reference'], 200),
    type: isTableOrder(document) ? 'table' : 'delivery',
    tableId: textValue(document['tableId'], 40),
    status: statusValue(document),
    insertedAt: isoValue(document['insertDate']),
    deliveryDate: isoValue(document['deliveryDate']),
    customerName: textValue(objectOf(document['customer'])?.['name'], 200),
    prepaid: document['prepaid'] === true,
    itemsCount,
    total,
  };
}

/** The customer of an order, or `null` when it has none. */
function customerOf(raw: unknown): IntegrationOrderCustomer | null {
  const customer = objectOf(raw);
  return customer === null
    ? null
    : {
        id: textValue(customer['_id'], 64),
        name: textValue(customer['name'], 200),
        telephone: textValue(customer['telephone'], 40),
        email: textValue(customer['email'], 254),
        address: textValue(customer['address'], 500),
        fidelityCode: textValue(objectOf(customer['fidelity'])?.['code'], 64),
      };
}

/**
 * The detail of an order, from an allowlist of fields. Never the request as the provider sent it, which the projection does not even read.
 *
 * @param document The order, read with the projection of the detail.
 * @param places The names of the place of the order, by hexadecimal id.
 * @param names The `name` of the products of the lines in the catalog of the group (a language by language object), by hexadecimal id.
 * @param language The language the names are shown in; the first one the product has when it has none in it.
 */
export function integrationOrderDetail(document: Document, places: ReadonlyMap<string, string>, names: ReadonlyMap<string, unknown>, language: string | null): IntegrationOrderDetail {
  const cloud = objectOf(document['floodCloud']);
  const nameOf = (id: string | null): string | null => (id === null ? null : localizedOf(names.get(id), language));
  const lines = listValue(document['products'], ORDER_MAX_PRODUCTS).map((entry): IntegrationOrderLine => {
    const row = objectOf(entry);
    const productId = idOf(row?.['_id']);
    return {
      productId,
      name: nameOf(productId),
      price: numberValue(row?.['price']),
      quantity: numberValue(row?.['qt']),
      variants: listValue(row?.['variants'], ORDER_MAX_VARIANTS).map((variantEntry): IntegrationOrderVariant => {
        const variant = objectOf(variantEntry);
        const variantId = idOf(variant?.['_id']);
        return { productId: variantId, name: nameOf(variantId), price: numberValue(variant?.['price']), quantity: numberValue(variant?.['qt']), type: variantTypeValue(variant?.['type']) };
      }),
    };
  });
  const { gross } = declaredTotal(document['products'], document['discountValue']);
  return {
    ...integrationOrderRow(document, places),
    storeOrderId: textValue(cloud?.['storeOrderId'], 64),
    deliveryProviderReference: textValue(document['deliveryProviderReference'], 200),
    deliveryType: textValue(document['deliveryType'], 40),
    deliveryProvider: textValue(document['deliveryProvider'], 80),
    providedProvider: textValue(document['providedProvider'], 80),
    priceListId: textValue(document['priceListId'], 64),
    note: textValue(document['note'], ORDER_NOTE_MAX),
    discountValue: numberOf(document['discountValue']) ?? 0,
    gross,
    customer: customerOf(document['customer']),
    products: lines,
    payments: listValue(document['payments'], ORDER_MAX_PAYMENTS).map((entry): IntegrationOrderPayment => {
      const payment = objectOf(entry);
      return { amount: numberValue(payment?.['amount']), type: textValue(payment?.['type'], 40), channel: textValue(payment?.['channel'], 80), date: momentValue(payment?.['date']) };
    }),
    paid: paidOf(listOf(document['payments']).slice(0, ORDER_MAX_PAYMENTS)),
    receivedAt: isoValue(cloud?.['receivedAt']),
    outcome: textValue(cloud?.['outcome'], 20),
    reason: textValue(cloud?.['reason'], 200),
    updatedAt: isoValue(document['updateDate']),
  };
}
