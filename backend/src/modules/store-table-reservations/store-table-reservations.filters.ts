import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { either } from '../sales/sales.filters.ts';

/**
 * The key of a reservation: the point of sale and the `timestampId`, the unique key that makes the write of a reservation a replacement.
 *
 * @param placeId The point of sale of the store key.
 * @param timestampId The `timestampId` of the path.
 */
export const tableReservationKey = (placeId: ObjectId, timestampId: string): string => `${placeId.toHexString()}|${timestampId}`;

/** The condition on the point of sale of every read and write of this module: the point of sale as an `ObjectId` or as text (the legacy has both). */
export function placeCondition(placeId: ObjectId): Filter<Document> {
  if (!(placeId instanceof ObjectId)) {
    throw new Error('The table reservations of a store need the id of one point of sale');
  }
  return { placeId: either(placeId) };
}

/**
 * The filter of the deletion of a reservation: every reservation of the point of sale that has the `timestampId`, written by this backend (with the key) or by the legacy, and nothing else. It is the only filter the repository passes to a deletion by `timestampId`, so it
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
  return { $and: [placeCondition(placeId), { $or: [{ timestampId }, { 'floodCloud.key': tableReservationKey(placeId, timestampId) }] }] };
}

/**
 * The filter of the deletion of the duplicates of a reservation (the other documents of the legacy of the same point of sale and `timestampId`): the listed ids inside the point of sale.
 *
 * @param placeId The point of sale of the store key.
 * @param ids The documents to delete, at least one.
 * @throws {Error} If the point of sale is not an `ObjectId`, or the list is empty or holds anything but `ObjectId`s.
 */
export function duplicatesFilter(placeId: ObjectId, ids: readonly ObjectId[]): Filter<Document> {
  if (ids.length === 0 || !ids.every((id) => id instanceof ObjectId)) {
    throw new Error('The deletion of the duplicates of a table reservation needs their ids');
  }
  return { $and: [placeCondition(placeId), { _id: { $in: [...ids] } }] };
}
