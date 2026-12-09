import { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { enumOf, integerString, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import { storageNeedsPlace } from './warehouse.schemas.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** The URL segment of the resets of a storage under `/groups/{groupId}`. */
export const WAREHOUSE_RESETS_SEGMENT = 'warehouse/storage-resets';

/** Largest page of the resets. */
export const RESETS_MAX_LIMIT = 100;

/** Default page of the resets. */
export const RESETS_DEFAULT_LIMIT = 20;

/** The states a reset job has. */
export const RESET_STATES = ['queued', 'running', 'completed', 'failed'] as const;

/** The body of `POST /v1/groups/{groupId}/warehouse/storage-resets`: the storage and its name, typed again as the strong confirmation that is checked by the server against the name it reads from the database. Unknown keys are refused. */
export const createResetBody = object({
  placeId: objectId(),
  storageId: objectId(),
  storageName: string({ min: 1, max: 200, trim: true }),
});

/** A validated body of a reset. */
export type CreateResetBody = Infer<typeof createResetBody>;

/** Query of `GET .../storage-resets`: the newest first, filtered by state, point of sale and storage. */
export const resetsQuery = refine(
  object({
  limit: optional(integerString({ min: 1, max: RESETS_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 100, normalize: false })),
  state: optional(enumOf(RESET_STATES)),
  placeId: optional(objectId()),
  storageId: optional(objectId()),
  }),
  storageNeedsPlace,
  'incorrect',
);

/** The validated query of the resets. */
export type ResetsQuery = Infer<typeof resetsQuery>;

/** Path of a reset; the group was already verified by the route. */
export const resetParams = object({ resetId: objectId() }, { allowUnknown: true });

/** Validated path of one reset. */
export type ResetParams = Infer<typeof resetParams>;

/** Version written in every cursor of a list of this module; a cursor of another version is refused. */
const CURSOR_VERSION = 1;

/**
 * Encodes the position a list of this module continues from: base64url of `{ ver, i }` (the id of the last document of the page), nothing else.
 *
 * @param id The `_id` of the last document of the page.
 */
export function encodeIdCursor(id: ObjectId): string {
  return Buffer.from(JSON.stringify({ ver: CURSOR_VERSION, i: id.toHexString() })).toString('base64url');
}

const malformed = (): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: 'cursor', issue: 'format' }] });

/**
 * Decodes a cursor of {@link encodeIdCursor}.
 *
 * @param raw The cursor of the request.
 * @returns The id the next page continues after.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for anything this server did not issue.
 */
export function decodeIdCursor(raw: string): ObjectId {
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
