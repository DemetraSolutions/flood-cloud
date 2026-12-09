import { array, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { MAX_DOCUMENT_LINES, MAX_LINE_QUANTITY, MAX_NOTE_LENGTH, QUANTITY_DECIMALS } from '../documents/documents.limits.ts';
import { MIN_LINE_QUANTITY, WAREHOUSE_MAX_LIMIT, datesInRange, decimalNumber, lineRules, lineText } from './warehouse.schemas.ts';

/**
 * The supply side of the warehouse (`doc/Tasks.md` step MG7): the load prefilled from a supplier invoice and the proposal of what to reorder. The schemas of the query and of the body of the order.
 *
 * @module
 */

/** The URL segment of the load previews under `/groups/{groupId}`. */
export const WAREHOUSE_LOAD_PREVIEWS_SEGMENT = 'warehouse/load-previews';

/** The URL segment of the reorder proposals under `/groups/{groupId}`. */
export const WAREHOUSE_REORDER_SEGMENT = 'warehouse/reorder-proposals';

/** Default page of the reorder proposals. */
export const REORDER_DEFAULT_LIMIT = 50;

/** Largest page of the reorder proposals. */
export const REORDER_MAX_LIMIT = WAREHOUSE_MAX_LIMIT;

/** Largest body of the order of a reorder: 500 lines of a few dozen bytes. */
export const REORDER_ORDER_BODY_LIMIT = '128kb';

/** Query of `GET /v1/groups/{groupId}/warehouse/reorder-proposals`: the point of sale and the storage (both required) and the filters that narrow the products. Unknown parameters are refused. */
export const reorderQuery = object({
  limit: optional(integerString({ min: 1, max: REORDER_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 2200, normalize: false })),
  placeId: objectId(),
  storageId: objectId(),
  supplierId: optional(objectId()),
  categoryId: optional(objectId()),
});

/** Validated query of the reorder proposals. */
export type ReorderQuery = Infer<typeof reorderQuery>;

/**
 * The body of `POST /v1/groups/{groupId}/warehouse/reorder-proposals/orders`: the supplier order made of the lines the user chose (the product and the quantity, in the unit of load). The point of sale is where the goods are wanted. The prices come from the supplier price list of each
 * product, never from the request. Unknown keys are refused.
 */
export const reorderOrderBody = refine(
  object({
    placeId: objectId(),
    supplierId: objectId(),
    date: optional(isoDate()),
    notes: optional(lineText(MAX_NOTE_LENGTH)),
    lines: refine(array(object({ productId: objectId(), quantity: decimalNumber(MIN_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS) }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
  }),
  (value) => (value.date === undefined ? [] : datesInRange({ date: value.date })),
  'incorrect',
);

/** A validated body of the order of a reorder. */
export type ReorderOrderBody = Infer<typeof reorderOrderBody>;
