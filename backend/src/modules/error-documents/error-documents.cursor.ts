/**
 * The cursor of the error documents table: the id of the last document of the page, encoded and decoded as every list read in the order of an id (`{ ver, i }`). The decoder throws `VALIDATION_ERROR` on `cursor`/`format` for anything this server did
 * not issue.
 */
export { decodeIdCursor as decodeErrorDocumentCursor, encodeIdCursor as encodeErrorDocumentCursor } from '../../shared/http/list.ts';
