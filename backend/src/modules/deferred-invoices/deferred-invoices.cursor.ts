import { AppError } from '../../shared/http/errors.ts';

/** Version written in every cursor of the candidates; a cursor of another version is refused. */
const CURSOR_VERSION = 1;

/** Where a page of groups continues from: after the group of this company and this customer, in the order of the groups (company, then customer, both as hexadecimal ids). */
export interface GroupCursor {
  readonly company: string;
  readonly customer: string;
}

const HEX_ID = /^[0-9a-f]{24}$/;

/**
 * Encodes the position a page continues from: base64url of `{ ver, c, u }` (the company and the customer of the last group of the page), nothing else.
 *
 * @param last The last group of the page.
 * @returns The opaque cursor.
 */
export function encodeGroupCursor(last: GroupCursor): string {
  return Buffer.from(JSON.stringify({ ver: CURSOR_VERSION, c: last.company, u: last.customer })).toString('base64url');
}

const malformed = (): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: 'cursor', issue: 'format' }] });

/**
 * Decodes a cursor of the candidates.
 *
 * @param raw The cursor of the request.
 * @returns The position the next page continues after.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for anything this server did not issue: bad alphabet, bad JSON, other keys or version, an id that is not 24 lowercase hexadecimal characters.
 */
export function decodeGroupCursor(raw: string): GroupCursor {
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
  const { ver, c, u } = parsed as Record<string, unknown>;
  if (Object.keys(parsed).sort().join() !== 'c,u,ver' || ver !== CURSOR_VERSION || typeof c !== 'string' || typeof u !== 'string' || !HEX_ID.test(c) || !HEX_ID.test(u)) {
    throw malformed();
  }
  return { company: c, customer: u };
}
