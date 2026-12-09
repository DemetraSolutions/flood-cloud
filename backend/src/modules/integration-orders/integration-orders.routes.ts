import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { IntegrationOrdersController } from './integration-orders.controller.ts';
import { integrationOrderParams, integrationOrderQuery, integrationOrdersQuery } from './integration-orders.schemas.ts';

/** The URL segment of the orders of the integrations, under `/groups/{groupId}`. */
export const INTEGRATION_ORDERS_SEGMENT = 'integration-orders';

/**
 * The routes of the orders of the integrations for the backoffice (step OI): the list and the detail, read only, with `integrationOrders:read` (`places.r` of the matrix), on any group (no feature is needed). The server limits what each role reads: a company
 * administrator the orders of the places of his companies, a place administrator those of his places. Not open to a store key on this surface (the store has its own routes), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createIntegrationOrdersRoutes(controller: IntegrationOrdersController): RouteDefinition[] {
  const all = `/groups/:groupId/${INTEGRATION_ORDERS_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'integrationOrders:read' as const, group: true as const };
  return [
    defineRoute({ method: 'GET', path: all, auth, middleware: [validateQuery(integrationOrdersQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}/:orderId`, auth, middleware: [validateParams(integrationOrderParams), validateQuery(integrationOrderQuery)], handler: controller.get }),
  ];
}
