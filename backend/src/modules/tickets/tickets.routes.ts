import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { TicketsController } from './tickets.controller.ts';
import { ticketsQuery, ticketsSummaryQuery } from './tickets.schemas.ts';

/** The URL segment of the report of the meal vouchers under `/groups/{groupId}`. */
export const TICKETS_SEGMENT = 'tickets';

/**
 * The routes of the report of the meal vouchers of a group (`doc/Tasks.md` step DOC10a), read only: the summary by supplier and denomination and the list of the sales that were paid with them, both with `documents:read` (the Documents module of the matrix). The server
 * limits what each role reads. Not open to a store key, and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createTicketsRoutes(controller: TicketsController): RouteDefinition[] {
  const all = `/groups/:groupId/${TICKETS_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'documents:read' as const, group: true };
  return [
    defineRoute({ method: 'GET', path: `${all}/summary`, auth, middleware: [validateQuery(ticketsSummaryQuery)], handler: controller.summary }),
    defineRoute({ method: 'GET', path: all, auth, middleware: [validateQuery(ticketsQuery)], handler: controller.list }),
  ];
}
