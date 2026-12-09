import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { TableStatesController } from './table-states.controller.ts';
import { clearParams, clearQuery, tableStateParams, tableStateQuery, tableStatesQuery, tableStatesSummaryQuery } from './table-states.schemas.ts';

/** The URL segment of the state of the tables, under `/groups/{groupId}` and under `/groups/{groupId}/places/{placeId}`. */
export const TABLE_STATES_SEGMENT = 'table-states';

/**
 * The routes of the state of the tables (`doc/Tasks.md` 9-quindecies, step TV2), on a group that has the `rooms` feature (otherwise `403 FEATURE_DISABLED`, whatever the role): the list, its totals (declared before the detail, so `summary` is not
 * taken for an id) and the detail of the open bills, all with `tableStates:read` (`places.r` of the matrix), and the cleaning of the bills of one place with `tableStates:clear` (`places.w`), which asks for `confirm=true` and is limited to ten a
 * user and hour. The server limits what each role reads and cleans: a company administrator the bills of his companies, a place administrator those of his places. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createTableStatesRoutes(controller: TableStatesController, rules: RateLimitRules): RouteDefinition[] {
  const all = `/groups/:groupId/${TABLE_STATES_SEGMENT}`;
  const auth = (permission: 'tableStates:read' | 'tableStates:clear') => ({ kind: 'user' as const, permission, group: true, feature: 'rooms' as const });
  return [
    defineRoute({ method: 'GET', path: all, auth: auth('tableStates:read'), middleware: [validateQuery(tableStatesQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}/summary`, auth: auth('tableStates:read'), middleware: [validateQuery(tableStatesSummaryQuery)], handler: controller.summary }),
    defineRoute({ method: 'GET', path: `${all}/:tableStateId`, auth: auth('tableStates:read'), middleware: [validateParams(tableStateParams), validateQuery(tableStateQuery)], handler: controller.get }),
    defineRoute({
      method: 'DELETE',
      path: `/groups/:groupId/places/:placeId/${TABLE_STATES_SEGMENT}`,
      auth: auth('tableStates:clear'),
      rateLimit: [rules.tableStatesClearPerUser],
      middleware: [validateParams(clearParams), validateQuery(clearQuery)],
      handler: controller.clear,
    }),
  ];
}
