import type { Document, ObjectId } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { isPublicOrder } from '../public-orders/public-orders.origin.ts';
import type { StoreEventsRepository } from '../store-events/store-events.repository.ts';
import { tableReservationFilter, tableReservationsFilter, TABLE_RESERVATIONS_LIST } from './table-reservations.filters.ts';
import type { TableReservationsIndexGuard } from './table-reservations.indexes.ts';
import { placeTablesIndex, reservationPlaceIdsOf, tableReservationDetail, tableReservationRow } from './table-reservations.mapper.ts';
import type { ReservationPublicContext, TableReservationDetail, TableReservationRow } from './table-reservations.mapper.ts';
import type { TableReservationsRepository } from './table-reservations.repository.ts';
import type { TableReservationsFilters, TableReservationsQuery, TableReservationsSummaryQuery } from './table-reservations.schemas.ts';

/** One page of table reservations. */
export interface TableReservationsPage {
  readonly items: TableReservationRow[];
  readonly page: PageInfo;
}

/** What a set of reservations adds up to. */
export interface TableReservationsSummary {
  /** How many reservations. */
  readonly count: number;
  /** The seats of the reservations. */
  readonly seats: number;
}

/** Business rules of the table reservations: a read only view of the reservations the point of sale and the booking providers keep. */
export interface TableReservationsService {
  /**
   * A page of the reservations the caller may read, in the order asked (by date, newest first by default, or by seats). The perimeter of the role is always applied by the server; a company or a place of the filters outside it gives an empty page.
   *
   * @param principal The authenticated caller (the route already requires `tableReservations:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue for this order; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: TableReservationsQuery): Promise<TableReservationsPage>;
  /**
   * How many reservations and how many seats the same filters find, inside the perimeter of the caller.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  summary(principal: AuthPrincipal, access: GroupAccess, query: TableReservationsSummaryQuery): Promise<TableReservationsSummary>;
  /**
   * One reservation with the contact, the preferences and the technical data.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the reservation.
   * @throws {AppError} `NOT_FOUND` when the reservation does not exist, is of another group or is outside the perimeter of the caller (the same answer for the three); `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<TableReservationDetail>;
}

/** Dependencies of {@link createTableReservationsService}. */
export interface TableReservationsDeps {
  readonly repository: TableReservationsRepository;
  /** Creates the index of the reservations the first time this process reads a group. */
  readonly indexes: TableReservationsIndexGuard;
  /** The presence of the servers of the points of sale: what a reservation of the public API needs to say whether the store has it. */
  readonly events: Pick<StoreEventsRepository, 'presences'>;
}

/**
 * Builds the service of the table reservations.
 *
 * @param deps Repository, index guard and presences of the servers.
 */
export function createTableReservationsService(deps: TableReservationsDeps): TableReservationsService {
  const { repository, indexes, events } = deps;
  /** What the reservations of the public API among some documents need: one read of the presences, for the places of those reservations only (never for a page without one). */
  const contextOf = async (documents: readonly Document[]): Promise<ReservationPublicContext> => {
    const placeIds = reservationPlaceIdsOf(documents.filter(isPublicOrder));
    const presences = placeIds.length === 0 ? [] : await events.presences(placeIds);
    return { ackedSeqs: new Map(presences.map((presence) => [presence.placeId.toHexString(), presence.ackedSeq])) };
  };
  /** The places of the company the filters ask for (a reservation has no company), none when no company is asked for. */
  const companyPlaces = (principal: AuthPrincipal, access: GroupAccess, filters: TableReservationsFilters): Promise<ObjectId[]> =>
    filters.companyId === undefined ? Promise.resolve([]) : repository.companyPlaceIds(principal, access, filters.companyId);
  return {
    list: async (principal, access, query) => {
      const params = listParamsOf(query, TABLE_RESERVATIONS_LIST);
      // The index is started before the read and never waited for: a failure is logged by the guard and does not stop the read.
      void indexes.ensure(principal, access);
      const filter = tableReservationsFilter(principal.scope, query, await companyPlaces(principal, access, query));
      const { items, page } = pageOf(await repository.find(principal, access, filter, params), params);
      const [placeDocuments, context] = await Promise.all([repository.places(principal, access, reservationPlaceIdsOf(items)), contextOf(items)]);
      const places = placeTablesIndex(placeDocuments);
      return { items: items.map((document) => tableReservationRow(document, places, context)), page };
    },

    summary: async (principal, access, query) => repository.totals(principal, access, tableReservationsFilter(principal.scope, query, await companyPlaces(principal, access, query))),

    get: async (principal, access, id) => {
      const document = await repository.findOne(principal, access, tableReservationFilter(principal.scope, id));
      if (document === null) {
        throw new AppError('NOT_FOUND');
      }
      const [placeDocuments, context] = await Promise.all([repository.places(principal, access, reservationPlaceIdsOf([document])), contextOf([document])]);
      return tableReservationDetail(document, placeTablesIndex(placeDocuments), context);
    },
  };
}
