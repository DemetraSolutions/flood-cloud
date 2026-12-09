import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { WarehouseSetupController } from './warehouse-setup.controller.ts';

/**
 * The route that gives the backoffice what it needs to fill a movement of the warehouse (`doc/Tasks.md` step MG): `GET /v1/groups/{groupId}/warehouse/setup`, with `warehouse:read` and only in a group with the warehouse module on (`403 FEATURE_DISABLED` otherwise),
 * so a role that may read the warehouse does not need `groups:read` or `places:read` for the rules and the points of sale. Not open to a store key (the default).
 *
 * @param controller Handler.
 * @returns The route definitions to mount on `/v1`.
 */
export function createWarehouseSetupRoutes(controller: WarehouseSetupController): RouteDefinition[] {
  return [defineRoute({ method: 'GET', path: '/groups/:groupId/warehouse/setup', auth: { kind: 'user', permission: 'warehouse:read', group: true, feature: 'warehouse' }, handler: controller.get })];
}
