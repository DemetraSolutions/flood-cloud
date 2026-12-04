import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { ListConfig } from '../../shared/http/list.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import type { TableStatesFilters } from './table-states.schemas.ts';

/** What the list of the state of the tables can be ordered by: the name of the table (a missing or non-text name sorts first) and the total of the bill (a missing or non-numeric total sorts first). */
export const TABLE_STATES_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    name: Object.freeze({ field: 'table.originalTable.name', kind: 'string' as const }),
    total: Object.freeze({ field: 'finalTotalCheckout', kind: 'number' as const }),
  }),
  defaultSort: 'name',
  searchFields: Object.freeze([] as string[]),
});

/**
 * The part of the group the caller may read, decided by the server from the authentication and never from the request: the same rule as the sales (the whole group for a group administrator, a dealer and the platform administrator, the
 * bills of his companies for a company administrator, those of his places for a place administrator, nothing for any other scope). `companyId` and `placeId` of a bill are compared as `ObjectId` and as text (the legacy has both).
 *
 * @param scope Scope of the caller.
 * @returns A MongoDB filter on `companyId` and `placeId`.
 */
export const tableStatesPerimeter = (scope: Scope): Filter<Document> => salesPerimeter(scope);

/**
 * The whole condition of a read: the perimeter of the caller and the filters of the request, always together in a `$and` (the filters can only narrow the perimeter).
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 */
export function tableStatesFilter(scope: Scope, filters: TableStatesFilters): Filter<Document> {
  // A bill whose `_id` is not an ObjectId (the legacy `sync-status` may write a text one) is never read: it could not be shown, and would break the whole list.
  const conditions: Filter<Document>[] = [tableStatesPerimeter(scope), { _id: { $type: 'objectId' } }];
  if (filters.companyId !== undefined) {
    conditions.push({ companyId: either(filters.companyId) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.roomId !== undefined) {
    conditions.push({ 'table.originalTable.roomId': filters.roomId });
  }
  if (filters.status !== undefined) {
    conditions.push({ 'table.status': filters.status });
  }
  return { $and: conditions };
}

/**
 * The condition that selects one bill by its id inside the perimeter of the caller.
 *
 * @param scope Scope of the caller.
 * @param id Id of the bill.
 */
export const tableStateFilter = (scope: Scope, id: ObjectId): Filter<Document> => ({ $and: [tableStatesPerimeter(scope), { _id: { $type: 'objectId' } }, { _id: id }] });

/**
 * The filter of the cleaning of a place: every bill of that place, as an `ObjectId` and as the text the legacy wrote, and nothing else. It is the only filter the repository ever passes to a deletion, so it can never be empty and never lack `placeId`.
 *
 * @param placeId Id of the place.
 * @returns `{ placeId: { $in: [id, hex] } }`.
 * @throws {Error} If the value is not an `ObjectId` (a deletion without a place would empty the collection).
 */
export function placeClearFilter(placeId: ObjectId): Filter<Document> {
  if (!(placeId instanceof ObjectId)) {
    throw new Error('The cleaning of the state of the tables needs the id of one place');
  }
  return { placeId: either(placeId) };
}
