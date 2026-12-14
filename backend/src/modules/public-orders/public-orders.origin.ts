import type { Filter } from 'mongodb';
import type { Document } from 'mongodb';

/**
 * What tells an order that came from the public API from the orders of the providers and of the till: the origin in `floodCloud`. Such an order is never marked `received` (the cleaning of the legacy deletes the documents with that flag): the moment the
 * store took it in charge is `floodCloud.receivedAt`, and every read, filter and list of the backend goes by it.
 */

/** The filter of the orders that came from the public API. */
export const PUBLIC_ORIGIN: Filter<Document> = Object.freeze({ 'floodCloud.origin': 'public' });

/** The filter of the orders that did not come from the public API (the ones of the providers and of the till). */
export const NOT_PUBLIC_ORIGIN: Filter<Document> = Object.freeze({ 'floodCloud.origin': { $ne: 'public' } });

/**
 * Whether a stored order came from the public API.
 *
 * @param document The order, read with a projection that has `floodCloud.origin`.
 */
export function isPublicOrder(document: Readonly<Record<string, unknown>>): boolean {
  const cloud = document['floodCloud'];
  return typeof cloud === 'object' && cloud !== null && (cloud as Readonly<Record<string, unknown>>)['origin'] === 'public';
}

/**
 * Whether the store took an order in charge: an order of the public API by `floodCloud.receivedAt`, the others by the legacy flag `received`.
 *
 * @param document The order, read with a projection that has `floodCloud.origin`, `floodCloud.receivedAt` and `received`.
 */
export function isReceived(document: Readonly<Record<string, unknown>>): boolean {
  return isPublicOrder(document) ? (document['floodCloud'] as Readonly<Record<string, unknown>>)['receivedAt'] instanceof Date : document['received'] === true;
}

/**
 * The condition of the orders the store took in charge, or did not: the public ones by `floodCloud.receivedAt` (a date), the others by `received`. It is the same rule as {@link isReceived}, written for a query.
 *
 * @param received `true` for the orders taken in charge, `false` for the others.
 */
export function receivedCondition(received: boolean): Filter<Document> {
  return received
    ? { $or: [{ ...NOT_PUBLIC_ORIGIN, received: true }, { ...PUBLIC_ORIGIN, 'floodCloud.receivedAt': { $type: 'date' } }] }
    : { $or: [{ ...NOT_PUBLIC_ORIGIN, received: { $ne: true } }, { ...PUBLIC_ORIGIN, 'floodCloud.receivedAt': { $not: { $type: 'date' } } }] };
}
