import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { TableReservationsController } from './table-reservations.controller.ts';
import { tableReservationParams, tableReservationQuery, tableReservationsQuery, tableReservationsSummaryQuery } from './table-reservations.schemas.ts';

/** The URL segment of the table reservations, under `/groups/{groupId}`. */
export const TABLE_RESERVATIONS_SEGMENT = 'table-reservations';

/**
 * The routes of the table reservations (step PT), on a group that has the `rooms` feature (otherwise `403 FEATURE_DISABLED`, whatever the role): the list, its totals (declared before the detail, so `summary` is not taken for an id) and the detail of one reservation,
 * all read only and all with `tableReservations:read` (`places.r` of the matrix). The server limits what each role reads: a company administrator the reservations of the places of his companies, a place administrator those of his places. Not open to a store key
 * (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createTableReservationsRoutes(controller: TableReservationsController): RouteDefinition[] {
  const all = `/groups/:groupId/${TABLE_RESERVATIONS_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'tableReservations:read' as const, group: true, feature: 'rooms' as const };
  return [
    defineRoute({ method: 'GET', path: all, auth, middleware: [validateQuery(tableReservationsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}/summary`, auth, middleware: [validateQuery(tableReservationsSummaryQuery)], handler: controller.summary }),
    defineRoute({ method: 'GET', path: `${all}/:reservationId`, auth, middleware: [validateParams(tableReservationParams), validateQuery(tableReservationQuery)], handler: controller.get }),
  ];
}
