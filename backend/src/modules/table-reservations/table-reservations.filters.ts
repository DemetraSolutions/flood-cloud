import type { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { ListConfig } from '../../shared/http/list.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { PUBLIC_ORIGIN } from '../public-orders/public-orders.origin.ts';
import { either } from '../sales/sales.filters.ts';
import type { TableReservationsFilters } from './table-reservations.schemas.ts';

/** What the list of the table reservations can be ordered by: the date of the reservation (`dateFrom`, newest first by default; a missing or non-date value sorts last then) and the seats (a missing or non-numeric value sorts first). */
export const TABLE_RESERVATIONS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    date: Object.freeze({ field: 'dateFrom', kind: 'date' as const }),
    seats: Object.freeze({ field: 'seats', kind: 'number' as const }),
  }),
  defaultSort: '-date',
  searchFields: Object.freeze([] as string[]),
});

/** A filter that matches no reservation. */
const NOTHING: Filter<Document> = { _id: { $in: [] } };

/** The condition on `placeId` for some places, each as an `ObjectId` and as the text the legacy may have written. */
const inPlaces = (ids: readonly ObjectId[]): Filter<Document> => ({ placeId: { $in: ids.flatMap((id) => [id, id.toHexString()]) } });

/**
 * The part of the group the caller may read, decided by the server from the authentication and never from the request. A reservation has no `companyId`, so the perimeter is always a list of places: the whole group for the platform administrator, a dealer and a group
 * administrator (the access to the group was verified by the route), the places of his companies for a company administrator (the scope holds them) and his places for a place administrator, nothing for any other scope.
 *
 * @param scope Scope of the caller.
 * @returns A MongoDB filter on `placeId`.
 */
export function tableReservationsPerimeter(scope: Scope): Filter<Document> {
  switch (scope.kind) {
    case 'platform':
    case 'dealer':
    case 'group':
      return {};
    case 'companies':
    case 'places':
      return inPlaces(scope.placeIds);
    case 'store':
    case 'none':
      return NOTHING;
  }
}

/**
 * The whole condition of a read: the perimeter of the caller and the filters of the request, always together in a `$and` (the filters can only narrow the perimeter). The state `rejected` also finds `refused`, which some providers write.
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 * @param companyPlaceIds The places of the company of `filters.companyId` in the group, resolved by the server (a reservation has no company); unused when no company is asked for, and an empty list matches nothing.
 */
export function tableReservationsFilter(scope: Scope, filters: TableReservationsFilters, companyPlaceIds: readonly ObjectId[]): Filter<Document> {
  // A reservation whose `_id` is not an ObjectId is never read: it could not be shown, and would break the whole list.
  const conditions: Filter<Document>[] = [tableReservationsPerimeter(scope), { _id: { $type: 'objectId' } }];
  if (filters.companyId !== undefined) {
    conditions.push(inPlaces(companyPlaceIds));
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.status !== undefined) {
    conditions.push({ status: filters.status === 'rejected' ? { $in: ['rejected', 'refused'] } : filters.status });
  }
  if (filters.origin === 'public') {
    conditions.push(PUBLIC_ORIGIN);
  }
  if (filters.from !== undefined || filters.to !== undefined) {
    conditions.push({ dateFrom: { ...(filters.from === undefined ? {} : { $gte: filters.from }), ...(filters.to === undefined ? {} : { $lte: filters.to }) } });
  }
  return { $and: conditions };
}

/**
 * The condition that selects one reservation by its id inside the perimeter of the caller.
 *
 * @param scope Scope of the caller.
 * @param id Id of the reservation.
 */
export const tableReservationFilter = (scope: Scope, id: ObjectId): Filter<Document> => ({ $and: [tableReservationsPerimeter(scope), { _id: { $type: 'objectId' } }, { _id: id }] });
