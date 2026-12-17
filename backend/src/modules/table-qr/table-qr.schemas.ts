import { integerString, object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { passwordBody } from '../integrators/integrators.schemas.ts';
import { TABLE_QR_MAX_PAGE } from './table-qr.service.ts';
import { TABLE_QR_ID } from './table-qr.places.ts';

/** Path of the routes on the QR codes of one place; the group was already verified by the route. */
export const placeParams = object({ placeId: objectId() }, { allowUnknown: true });

/** Validated path of the routes on one place. */
export type PlaceParams = Infer<typeof placeParams>;

/** Path of the regeneration of one table; the group was already verified by the route. */
export const tableParams = object({ placeId: objectId(), tableId: string({ min: 1, max: 64, pattern: TABLE_QR_ID, normalize: false }) }, { allowUnknown: true });

/** Validated path of the regeneration of a table. */
export type TableParams = Infer<typeof tableParams>;

/** Query of a page of the fixed codes (backoffice and till): a room, the size of the page and the position the previous page ended at. Any other parameter is refused. */
export const tablesQuery = object({
  roomId: optional(string({ min: 1, max: 64, pattern: TABLE_QR_ID, normalize: false })),
  limit: optional(integerString({ min: 1, max: TABLE_QR_MAX_PAGE })),
  cursor: optional(integerString({ min: 1, max: 100_000 })),
});

/** Validated query of a page of the fixed codes. */
export type TablesQuery = Infer<typeof tablesQuery>;

/** Body of the rotation of the key: the password asked again. */
export const rotationBody = passwordBody;

/** Validated body of the rotation. */
export type RotationBody = Infer<typeof rotationBody>;

/** Body of the resolution of a code on `/partner/v1`: the code, a text of any shape up to 256 characters (a length or a version that is not the rule's is a `404` of the lookup, never a `422`: the answer does not tell a malformed code from an unknown one). */
export const resolutionBody = object({ code: string({ min: 1, max: 256, normalize: false }) });

/** Validated body of the resolution. */
export type ResolutionBody = Infer<typeof resolutionBody>;
