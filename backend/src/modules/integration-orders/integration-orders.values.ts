import { isReceived } from '../public-orders/public-orders.origin.ts';

/** The orders are the legacy's, written by the providers and the till: every value is read tolerantly, a missing or mistyped one is `null`, never an error. */

/** Longest note shown or stored. */
export const ORDER_NOTE_MAX = 2000;

/** Most product rows an order shows or accepts. */
export const ORDER_MAX_PRODUCTS = 200;

/** Most variants of a product row an order shows or accepts. */
export const ORDER_MAX_VARIANTS = 50;

/** Most payments an order shows or accepts. */
export const ORDER_MAX_PAYMENTS = 20;

/** The kinds of variant: an extra, a removal and an information. */
export const VARIANT_TYPES = Object.freeze(['p', 'm', 'i'] as const);

/** A kind of variant. */
export type VariantType = (typeof VARIANT_TYPES)[number];

/** The largest epoch a `Date` can hold, in milliseconds. */
const MAX_EPOCH = 8.64e15;

/**
 * A text, cut to `max` characters; `null` when the value is missing, empty or not a text. The text is not trimmed: what the provider sent is what is shown.
 *
 * @param raw A stored value.
 * @param max Longest text kept.
 */
export function textValue(raw: unknown, max: number): string | null {
  return typeof raw === 'string' && raw !== '' ? raw.slice(0, max) : null;
}

/** A finite number; `null` for anything else. */
export function numberValue(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/** A date in ISO 8601; `null` when the value is not a valid `Date`. */
export function isoValue(raw: unknown): string | null {
  return raw instanceof Date && Math.abs(raw.getTime()) <= MAX_EPOCH ? raw.toISOString() : null;
}

/** A list of the stored values, cut to `max` elements; none when the value is not a list. */
export function listValue(raw: unknown, max: number): unknown[] {
  return Array.isArray(raw) ? (raw as unknown[]).slice(0, max) : [];
}

/** The kind of a variant; `null` for anything else. */
export function variantTypeValue(raw: unknown): VariantType | null {
  return VARIANT_TYPES.find((type) => type === raw) ?? null;
}

/** A moment of a payment: a text (cut), a number or a date in ISO 8601; `null` otherwise. */
export function momentValue(raw: unknown): string | number | null {
  return textValue(raw, 64) ?? numberValue(raw) ?? isoValue(raw);
}

/** Whether the order is of a table (it has a `tableId` that is a text) and not a delivery or take-away. */
export const isTableOrder = (document: Readonly<Record<string, unknown>>): boolean => typeof document['tableId'] === 'string' && document['tableId'] !== '';

/** The state of an order, derived from its flags: `canceled` when `canceled` is `true`, else `received` when the store took it in charge (`received` is `true`, or `floodCloud.receivedAt` is there for an order of the public API, which never has the flag), else `new`. */
export function statusValue(document: Readonly<Record<string, unknown>>): 'new' | 'received' | 'canceled' {
  if (document['canceled'] === true) {
    return 'canceled';
  }
  return isReceived(document) ? 'received' : 'new';
}
