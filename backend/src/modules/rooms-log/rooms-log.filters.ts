import type { Document, Filter } from 'mongodb';
import type { ListConfig } from '../../shared/http/list.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import type { RoomsLogFilters } from './rooms-log.schemas.ts';

/** How the list is ordered: newest first by `date`, `_id` as the tie-breaker, and nothing else (the client sends neither `sort` nor `q`). It exists to give `listParamsOf` the cursor rules. */
export const ROOMS_LOG_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({ date: Object.freeze({ field: 'date', kind: 'date' as const }) }),
  defaultSort: '-date',
  searchFields: Object.freeze([] as string[]),
});

/**
 * The part of the group the caller may read, decided by the server from the authentication and never from the request: the same rule as the sales and the state of the tables (the whole group for a group administrator, a dealer and the
 * platform administrator, the logs of his companies for a company administrator, those of his places for a place administrator, nothing for any other scope). `companyId` and `placeId` of a log are compared as `ObjectId` and as text.
 *
 * @param scope Scope of the caller.
 * @returns A MongoDB filter on `companyId` and `placeId`.
 */
export const roomsLogPerimeter = (scope: Scope): Filter<Document> => salesPerimeter(scope);

/** The places a table (or a room) of a log can be found in: the bill of the operation, and the two bills of a move of products. */
const TABLE_SLOTS = Object.freeze(['log.checkout', 'log.fromCheckout', 'log.toCheckout'] as const);

/**
 * The condition of the `operation` filter: an operation is matched as it is, and the two pseudo-values mean `delete_product` with a line that had (`sent_delete_product`) or had not (`notsent_delete_product`) been sent to the kitchen.
 *
 * @param operation The validated value.
 */
function operationCondition(operation: NonNullable<RoomsLogFilters['operation']>): Filter<Document> {
  switch (operation) {
    case 'sent_delete_product':
      return { 'log.operation': 'delete_product', 'log.product.sent': true };
    case 'notsent_delete_product':
      return { 'log.operation': 'delete_product', 'log.product.sent': { $ne: true } };
    default:
      return { 'log.operation': operation };
  }
}

/**
 * The whole condition of a read: the perimeter of the caller and the filters of the request, always together in a `$and` (the filters can only narrow the perimeter). The period is half open (`date >= from` and `date < to`) and only a
 * stored date matches it. The room and the table match the bill of the operation or, for a move of products, the bill the products leave or the one they join; when both are asked they must be those of the same bill.
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 */
export function roomsLogFilter(scope: Scope, filters: RoomsLogFilters): Filter<Document> {
  // A log whose `_id` is not an ObjectId could not be paged by the cursor: it is never read.
  const conditions: Filter<Document>[] = [roomsLogPerimeter(scope), { _id: { $type: 'objectId' } }, { date: { $gte: filters.from, $lt: filters.to } }];
  if (filters.companyId !== undefined) {
    conditions.push({ companyId: either(filters.companyId) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.operatorId !== undefined) {
    conditions.push({ userId: either(filters.operatorId) });
  }
  if (filters.operation !== undefined) {
    conditions.push(operationCondition(filters.operation));
  }
  if (filters.roomId !== undefined || filters.tableId !== undefined) {
    conditions.push({
      $or: TABLE_SLOTS.map((slot) => ({
        ...(filters.roomId === undefined ? {} : { [`${slot}.table.originalTable.roomId`]: filters.roomId }),
        ...(filters.tableId === undefined ? {} : { [`${slot}.table.originalTable.id`]: filters.tableId }),
      })),
    });
  }
  return { $and: conditions };
}
