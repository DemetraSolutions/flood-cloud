import { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';

/** Version written in every cursor of the stock of a store; a cursor of another version is refused. */
const CURSOR_VERSION = 1;

/**
 * Encodes the position a page of the stock continues from: base64url of `{ ver, i }` (the id of the last product read), nothing else.
 *
 * @param last The last product read.
 * @returns The opaque cursor.
 */
export function encodeStockCursor(last: ObjectId): string {
  return Buffer.from(JSON.stringify({ ver: CURSOR_VERSION, i: last.toHexString() })).toString('base64url');
}

const malformed = (): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: 'cursor', issue: 'format' }] });

/**
 * Decodes a cursor of the stock of a store.
 *
 * @param raw The cursor of the request.
 * @returns The id of the last product of the previous page.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for anything this server did not issue: bad alphabet, bad JSON, other keys or version, an id that is not 24 lowercase hexadecimal characters.
 */
export function decodeStockCursor(raw: string): ObjectId {
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) {
    throw malformed();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw malformed();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw malformed();
  }
  const { ver, i } = parsed as Record<string, unknown>;
  if (Object.keys(parsed).sort().join() !== 'i,ver' || ver !== CURSOR_VERSION || typeof i !== 'string' || !/^[0-9a-f]{24}$/.test(i)) {
    throw malformed();
  }
  return ObjectId.createFromHexString(i);
}
