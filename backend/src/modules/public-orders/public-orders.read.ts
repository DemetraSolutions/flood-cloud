import type { Document } from 'mongodb';
import { ORDER_MAX_PRODUCTS, ORDER_MAX_VARIANTS, isoValue, listValue, numberValue, textValue } from '../integration-orders/integration-orders.values.ts';
import { idOf, objectOf } from '../sales/sales.mapper.ts';
import type { ModifierKind } from './public-orders.document.ts';

/** A modifier of a line as it is read: the kind, the quantity per unit of the line and the price of one, in cents. */
export interface PublicOrderModifierItem {
  readonly productId: string | null;
  readonly type: ModifierKind | null;
  readonly quantity: number | null;
  readonly grossCents: number | null;
}

/** A line of an order as it is read: in cents, with the note and the modifiers per unit, as the integrator sent them. */
export interface PublicOrderLineItem {
  readonly productId: string | null;
  readonly quantity: number | null;
  readonly grossCents: number | null;
  readonly note: string | null;
  readonly modifiers: readonly PublicOrderModifierItem[];
}

/** The structured address of an order as it is read. */
export interface PublicOrderAddressItem {
  readonly street: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly country: string | null;
  readonly notes: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
}

/** The kinds of modifier, as the public API names them. */
const MODIFIER_KINDS: readonly ModifierKind[] = Object.freeze(['add', 'remove', 'info'] as const);

/** The longest note of a line. */
export const LINE_NOTE_MAX = 2000;

/** The longest text of each part of the structured address (the schema of the creation refuses more, and the reader never shows more). */
export const ADDRESS_LIMITS = Object.freeze({ street: 200, postcode: 20, city: 100, province: 100, notes: 500 });

/**
 * The lines of an order of the public API as `floodCloud.lines` keeps them, read tolerantly (a value that is missing or has the wrong type is `null`, a list that is not one is empty) and never past the limits of the contract.
 *
 * @param raw `floodCloud.lines` of the stored order.
 */
export function publicLinesOf(raw: unknown): PublicOrderLineItem[] {
  return listValue(raw, ORDER_MAX_PRODUCTS).map((entry): PublicOrderLineItem => {
    const line = objectOf(entry);
    return {
      productId: idOf(line?.['productId']),
      quantity: numberValue(line?.['quantity']),
      grossCents: numberValue(line?.['grossCents']),
      note: textValue(line?.['note'], LINE_NOTE_MAX),
      modifiers: listValue(line?.['modifiers'], ORDER_MAX_VARIANTS).map((modifierEntry): PublicOrderModifierItem => {
        const modifier = objectOf(modifierEntry);
        return {
          productId: idOf(modifier?.['productId']),
          type: MODIFIER_KINDS.find((kind) => kind === modifier?.['type']) ?? null,
          quantity: numberValue(modifier?.['quantity']),
          grossCents: numberValue(modifier?.['grossCents']),
        };
      }),
    };
  });
}

/**
 * The structured address of an order of the public API as `floodCloud.address` keeps it; `null` when the order has none.
 *
 * @param raw `floodCloud.address` of the stored order.
 */
export function publicAddressOf(raw: unknown): PublicOrderAddressItem | null {
  const address = objectOf(raw);
  return address === null
    ? null
    : {
        street: textValue(address['street'], ADDRESS_LIMITS.street),
        postcode: textValue(address['postcode'], ADDRESS_LIMITS.postcode),
        city: textValue(address['city'], ADDRESS_LIMITS.city),
        province: textValue(address['province'], ADDRESS_LIMITS.province),
        country: textValue(address['country'], 2),
        notes: textValue(address['notes'], ADDRESS_LIMITS.notes),
        latitude: numberValue(address['latitude']),
        longitude: numberValue(address['longitude']),
      };
}

/** The fields of `floodCloud` an order of the public API shows besides the lines and the address, read tolerantly. */
export interface PublicOrderCloudItem {
  readonly status: string | null;
  readonly type: string | null;
  readonly version: number | null;
  readonly eventSeq: number | null;
  readonly seats: number | null;
  readonly shippingCents: number | null;
  readonly discountCents: number | null;
  readonly totalCents: number | null;
  readonly currency: string | null;
  readonly priceMismatch: boolean;
  readonly eta: string | null;
  readonly reason: string | null;
  readonly canceledBy: string | null;
  readonly receivedAt: string | null;
}

/**
 * The scalar fields of the `floodCloud` of an order of the public API, read tolerantly.
 *
 * @param document The order, read with a projection that has the fields of `floodCloud`.
 */
export function publicCloudOf(document: Document): PublicOrderCloudItem {
  const cloud = objectOf(document['floodCloud']);
  return {
    status: textValue(cloud?.['status'], 20),
    type: textValue(cloud?.['type'], 20),
    version: numberValue(cloud?.['version']),
    eventSeq: numberValue(cloud?.['eventSeq']),
    seats: numberValue(cloud?.['seats']),
    shippingCents: numberValue(cloud?.['shippingCents']),
    discountCents: numberValue(cloud?.['discountCents']),
    totalCents: numberValue(cloud?.['totalCents']),
    currency: textValue(cloud?.['currency'], 3),
    priceMismatch: cloud?.['priceMismatch'] === true,
    eta: isoValue(cloud?.['eta']),
    reason: textValue(cloud?.['reason'], 200),
    canceledBy: textValue(cloud?.['canceledBy'], 20),
    receivedAt: isoValue(cloud?.['receivedAt']),
  };
}
