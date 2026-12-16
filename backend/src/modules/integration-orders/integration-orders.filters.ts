import type { Document, Filter, ObjectId } from 'mongodb';
import type { ListConfig } from '../../shared/http/list.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { PUBLIC_ORIGIN, receivedCondition } from '../public-orders/public-orders.origin.ts';
import { either } from '../sales/sales.filters.ts';
import type { IntegrationOrdersFilters } from './integration-orders.schemas.ts';

/** What the list of the orders can be ordered by: the instant the order was inserted (a missing or non-date `insertDate` sorts as missing), the newest first by default. */
export const INTEGRATION_ORDERS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({ date: Object.freeze({ field: 'insertDate', kind: 'date' as const }) }),
  defaultSort: '-date',
  searchFields: Object.freeze([] as string[]),
});

/** A filter that matches no order. */
const NOTHING: Filter<Document> = { _id: { $in: [] } };

/** `placeId` of an order is an `ObjectId`, and text in some documents of the legacy: a condition on both forms of a list of places. */
export const eitherPlace = (ids: readonly ObjectId[]): Filter<Document> => ({ $in: ids.flatMap((id) => [id, id.toHexString()]) });

/**
 * The part of the group the caller may read, decided by the server from the authentication and never from the request: the whole group for a group administrator, a dealer and the platform administrator, the orders of the places of his companies
 * for a company administrator, those of his places for a place administrator, nothing for any other scope.
 *
 * @param scope Scope of the caller.
 * @returns A MongoDB filter on `placeId`.
 */
export function integrationOrdersPerimeter(scope: Scope): Filter<Document> {
  switch (scope.kind) {
    case 'platform':
    case 'dealer':
    case 'group':
      return {};
    case 'companies':
    case 'places':
      return { placeId: eitherPlace(scope.placeIds) };
    case 'store':
    case 'none':
      return NOTHING;
  }
}

/** The condition of an order of a table: it has a `tableId` that is a text and not empty. */
const TABLE_ORDER: Filter<Document> = { tableId: { $type: 'string', $ne: '' } };

/**
 * The whole condition of a read: the perimeter of the caller and the filters of the request, always together in a `$and` (the filters can only narrow the perimeter).
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 * @param companyPlaceIds The places of the company of the filters, read by the server (`null` when the request names no company): an order is of a place, not of a company.
 */
export function integrationOrdersFilter(scope: Scope, filters: IntegrationOrdersFilters, companyPlaceIds: readonly ObjectId[] | null): Filter<Document> {
  // An order whose `_id` is not an ObjectId is never read: it could not be shown, and would break the whole list.
  const conditions: Filter<Document>[] = [integrationOrdersPerimeter(scope), { _id: { $type: 'objectId' } }];
  if (companyPlaceIds !== null) {
    conditions.push({ placeId: eitherPlace(companyPlaceIds) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.provider !== undefined) {
    conditions.push({ provider: filters.provider });
  }
  if (filters.status === 'canceled') {
    conditions.push({ canceled: true });
  } else if (filters.status === 'received') {
    conditions.push(receivedCondition(true), { canceled: { $ne: true } });
  } else if (filters.status === 'new') {
    conditions.push(receivedCondition(false), { canceled: { $ne: true } });
  }
  if (filters.type === 'table') {
    conditions.push(TABLE_ORDER);
  } else if (filters.type === 'delivery') {
    conditions.push({ $nor: [TABLE_ORDER] });
  }
  // A public state implies the public origin: no other order has one.
  if (filters.origin === 'public' || filters.publicStatus !== undefined) {
    conditions.push(PUBLIC_ORIGIN);
  }
  if (filters.publicStatus !== undefined) {
    conditions.push({ 'floodCloud.status': filters.publicStatus });
  }
  if (filters.from !== undefined || filters.to !== undefined) {
    conditions.push({ insertDate: { $type: 'date', ...(filters.from === undefined ? {} : { $gte: filters.from }), ...(filters.to === undefined ? {} : { $lte: filters.to }) } });
  }
  return { $and: conditions };
}

/**
 * The condition that selects one order by its id inside the perimeter of the caller.
 *
 * @param scope Scope of the caller.
 * @param id Id of the order.
 */
export const integrationOrderFilter = (scope: Scope, id: ObjectId): Filter<Document> => ({ $and: [integrationOrdersPerimeter(scope), { _id: { $type: 'objectId' } }, { _id: id }] });
