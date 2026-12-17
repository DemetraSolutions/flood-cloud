import { array, boolean, integer, nullable, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { MAX_DOCUMENT_LINES } from './documents.limits.ts';

import { trackedLinesBody } from './documents.tracking.ts';
/**
 * The bodies of the passive invoices (`doc/Tasks.md` step DOC6). The file itself is not JSON: the creation is a `multipart/form-data` with the file in the field `file` and these data, as JSON, in the field `data`; the edit is plain JSON.
 *
 * @module
 */

/** The type of the documents the platform registers from the files of the suppliers. */
export const PASSIVE_DOCUMENT_TYPE = 'passive-invoice';

/** The name of the field of the file, and of the field of the data, of the creation. */
export const PASSIVE_FILE_FIELD = 'file';
export const PASSIVE_DATA_FIELD = 'data';

/** Largest file: 5 MB. */
export const PASSIVE_MAX_BYTES = 5 * 1024 * 1024;

/** Largest field of data: a match for each of the 500 lines fits with a wide margin. */
export const PASSIVE_DATA_BYTES = 64 * 1024;

/** Largest body of the edit. */
export const PASSIVE_BODY_LIMIT = '64kb';

const identifier = (): Schema<string, false> => string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false });

/** The product a line is matched to: the line (its position in the file, from 0) and the product, `null` to keep the line free. */
const matchSchema = object({ line: integer({ min: 0, max: MAX_DOCUMENT_LINES - 1 }), productId: nullable(objectId()) });

/** The matches: a line is named at most once. */
const matches = () =>
  refine(
    array(matchSchema, { max: MAX_DOCUMENT_LINES }),
    (value) => value.flatMap((item, index) => (value.findIndex((other) => other.line === item.line) === index ? [] : [`${String(index)}.line`])),
    'incorrect',
  );

/** What the creation and the edit have in common: the matches, whether the goods are loaded and where. */
const choices = {
  matches: optional(matches()),
  loadStock: optional(boolean()),
  storageId: optional(objectId()),
  warehouseRuleId: optional(identifier()),
  // The lots and serial numbers of the goods of the matched lines that are tracked (step LT3), by position of the line in the file.
  lines: optional(trackedLinesBody()),
};

/** The data of the creation (the field `data` of the form). */
export const passiveCreateData = object({ placeId: objectId(), ...choices });

/** The body the creation is validated as: the data and the SHA-256 of the file (the middleware of the upload sets it: the idempotency of the request covers the file). */
export const passiveCreateBody = object({ data: passiveCreateData, fileSha256: string({ min: 64, max: 64, pattern: /^[0-9a-f]{64}$/, normalize: false }) });

/** Validated body of the creation. */
export type PassiveCreateBody = Infer<typeof passiveCreateBody>;

/** Body of `PUT /v1/groups/{groupId}/documents/passive/{documentId}`: the matches (every line not named is free), whether the goods are loaded and where. Nothing of the invoice itself can be changed. */
export const passiveUpdateBody = object({ ...choices });

/** Validated body of the edit. */
export type PassiveUpdateBody = Infer<typeof passiveUpdateBody>;

/** Path of the routes of one passive invoice; the group was already verified by the route. */
export const passiveParams = object({ documentId: objectId() }, { allowUnknown: true });

/** Validated path. */
export type PassiveParams = Infer<typeof passiveParams>;
