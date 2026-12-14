import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import { either } from '../sales/sales.filters.ts';
import { NOT_PUBLIC_ORIGIN, PUBLIC_ORIGIN } from '../public-orders/public-orders.origin.ts';

/**
 * The key of a reservation: the point of sale and the `timestampId`, the unique key that makes the write of a reservation a replacement.
 *
 * @param placeId The point of sale of the store key.
 * @param timestampId The `timestampId` of the path.
 */
export const tableReservationKey = (placeId: ObjectId, timestampId: string): string => `${placeId.toHexString()}|${timestampId}`;

/**
 * The condition on the key of a reservation. The unique index of the key is partial (only the documents whose key is a text), and the server uses a partial index only when the filter states its condition: without the `$type` every lookup would read all the reservations
 * of the point of sale.
 *
 * @param key The key of {@link tableReservationKey}.
 */
export const keyCondition = (key: string): Filter<Document> => ({ 'floodCloud.key': indexedText(key) });

/** The condition on the point of sale of every read and write of this module: the point of sale as an `ObjectId` or as text (the legacy has both). */
export function placeCondition(placeId: ObjectId): Filter<Document> {
  if (!(placeId instanceof ObjectId)) {
    throw new Error('The table reservations of a store need the id of one point of sale');
  }
  return { placeId: either(placeId) };
}

/**
 * The filter of the reservation of the public API of a point of sale that has the key of a `timestampId` (the one a store linked with its `cloudId`): the only one the deletion of the store ends instead of deleting.
 *
 * @param placeId The point of sale of the store key.
 * @param timestampId The `timestampId` of the path.
 */
export function publicKeyedFilter(placeId: ObjectId, timestampId: string): Filter<Document> {
  return { $and: [placeCondition(placeId), PUBLIC_ORIGIN, keyCondition(tableReservationKey(placeId, timestampId))] };
}

/**
 * The filter of the deletion of a reservation: every reservation of the point of sale that has the `timestampId`, written by this backend (with the key) or by the legacy, and nothing else. **Never a reservation of the public API**: the integrator must still read it, so
 * the store's deletion ends it (`publicKeyedFilter`) and the filter of the deletion excludes it. It is the only filter the repository passes to a deletion by `timestampId`, so it
 * can never be empty and never lack the point of sale.
 *
 * @param placeId The point of sale of the store key.
 * @param timestampId The `timestampId` of the path.
 * @throws {Error} If the point of sale is not an `ObjectId` or the `timestampId` is not a non-empty text (a deletion without them would empty the collection).
 */
export function removeFilter(placeId: ObjectId, timestampId: string): Filter<Document> {
  if (typeof timestampId !== 'string' || timestampId === '') {
    throw new Error('The deletion of a table reservation needs its timestampId');
  }
  return { $and: [placeCondition(placeId), NOT_PUBLIC_ORIGIN, { $or: [{ timestampId }, keyCondition(tableReservationKey(placeId, timestampId))] }] };
}

/**
 * The filter of the deletion of the duplicates of a reservation (the other documents of the legacy of the same point of sale and `timestampId`): the listed ids inside the point of sale, never one of the public API.
 *
 * @param placeId The point of sale of the store key.
 * @param ids The documents to delete, at least one.
 * @throws {Error} If the point of sale is not an `ObjectId`, or the list is empty or holds anything but `ObjectId`s.
 */
export function duplicatesFilter(placeId: ObjectId, ids: readonly ObjectId[]): Filter<Document> {
  if (ids.length === 0 || !ids.every((id) => id instanceof ObjectId)) {
    throw new Error('The deletion of the duplicates of a table reservation needs their ids');
  }
  return { $and: [placeCondition(placeId), NOT_PUBLIC_ORIGIN, { _id: { $in: [...ids] } }] };
}
