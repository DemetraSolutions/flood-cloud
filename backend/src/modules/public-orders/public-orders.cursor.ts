import { ObjectId } from 'mongodb';
import { decodeCursorObject, malformedCursor } from '../../shared/http/list.ts';
import type { PublicOrderListPosition } from './public-orders.repository.ts';

/** Version written in every cursor of the list of the orders; a cursor of another version is refused. */
const CURSOR_VERSION = 1;

/**
 * Encodes the position a page of orders continues from: base64url of `{ ver, d, i }` (the update date as epoch milliseconds and the id of the last order of the page), nothing else.
 *
 * @param last The last order of the page.
 * @returns The opaque cursor.
 */
export function encodeOrdersCursor(last: PublicOrderListPosition): string {
  return Buffer.from(JSON.stringify({ ver: CURSOR_VERSION, d: last.updateDate.getTime(), i: last.id.toHexString() })).toString('base64url');
}

/**
 * Decodes a cursor of the list of the orders.
 *
 * @param raw The cursor of the request.
 * @returns The position the next page continues after.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for anything this server did not issue: bad alphabet, bad JSON, other keys or version, a date that is not a safe epoch, an id that is not 24 lowercase hexadecimal characters.
 */
export function decodeOrdersCursor(raw: string): PublicOrderListPosition {
  const cursor = decodeCursorObject(raw);
  const { ver, d, i } = cursor;
  if (Object.keys(cursor).sort().join() !== 'd,i,ver' || ver !== CURSOR_VERSION || typeof d !== 'number' || !Number.isSafeInteger(d) || Number.isNaN(new Date(d).getTime()) || typeof i !== 'string' || !/^[0-9a-f]{24}$/.test(i)) {
    throw malformedCursor();
  }
  return { updateDate: new Date(d), id: ObjectId.createFromHexString(i) };
}
