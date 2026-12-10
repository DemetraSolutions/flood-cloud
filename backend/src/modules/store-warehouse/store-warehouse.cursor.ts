/**
 * The cursor of the stock of a store: the id of the last product read, encoded and decoded as every list read in the order of an id (`{ ver, i }`). The decoder throws `VALIDATION_ERROR` on `cursor`/`format` for anything this server did not issue.
 */
export { decodeIdCursor as decodeStockCursor, encodeIdCursor as encodeStockCursor } from '../../shared/http/list.ts';
