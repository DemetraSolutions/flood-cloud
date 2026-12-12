import type { RequestHandler } from 'express';
import { AppError } from './errors.ts';

/** A strong entity tag of a version: the quoted 43 characters of a base64url SHA-256. */
const STRONG_TAG = /^"([A-Za-z0-9_-]{43})"$/;

/**
 * The strong `ETag` header value of a version (`doc/API-Guidelines.md` section 6).
 *
 * @param version A version from the write service.
 * @returns The quoted tag.
 */
export function entityTag(version: string): string {
  return `"${version}"`;
}

/** The tag of a resource whose version is the content tag of its representation (`etagOf`): the quoted 43 characters, with or without the `W/` of a weak tag. */
const CONTENT_TAG = /^(?:W\/)?"([A-Za-z0-9_-]{43})"$/;

/** Builds the middleware that reads `If-Match` as one tag of the given shape. */
function ifMatchOf(tag: RegExp): RequestHandler {
  return (req, res, next) => {
    const header = req.get('if-match');
    if (header === undefined) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'If-Match', issue: 'required' }] });
    }
    const match = tag.exec(header.trim());
    if (match === null) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'If-Match', issue: 'format' }] });
    }
    res.locals.ifMatch = match[1] as string;
    next();
  };
}

/**
 * Middleware of the writes that need the version the client read: the `If-Match` header must be there and be one strong tag, as this server
 * sends it. A missing header is a `422` with `field: 'If-Match'` and `issue: 'required'`, a header that is not one tag of ours (a list, a weak tag,
 * `*`, anything else) a `422` with `issue: 'format'`; a well-formed tag that does not match the stored version is the `412` of the service. The version goes in `res.locals.ifMatch`.
 *
 * @throws {AppError} `VALIDATION_ERROR` (through Express).
 */
export const requireIfMatch: RequestHandler = ifMatchOf(STRONG_TAG);

/**
 * Like {@link requireIfMatch}, for the resources whose `ETag` is the content tag of their detail (`W/"..."`, as `sendRevalidated` sends it: the documents): the tag is read as it was sent, weak or not, and the 43 characters go in `res.locals.ifMatch`. A list, `*` or anything
 * else is `422` `format`.
 *
 * @throws {AppError} `VALIDATION_ERROR` (through Express).
 */
export const requireContentIfMatch: RequestHandler = ifMatchOf(CONTENT_TAG);

/**
 * The 43 characters of the version inside a content tag (`W/"..."`, as the documents and the warehouse movements send it): the value `If-Match` carries once the route has parsed it. It is what a bulk operation passes to
 * the single-item operation after it has read the item just now.
 *
 * @param tag A content tag produced by this server (`etagOf`).
 * @returns The version.
 */
export function versionOfContentTag(tag: string): string {
  return tag.replace(/^W\//, '').slice(1, -1);
}
