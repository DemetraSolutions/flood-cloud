import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { InventoryController } from './warehouse-inventory.controller.ts';
import { COUNTS_BODY_LIMIT, WAREHOUSE_INVENTORIES_SEGMENT, confirmBody, countsBody, createInventoryBody, differencesQuery, inventoriesQuery, inventoryParams, linesQuery } from './warehouse-inventory.schemas.ts';

/**
 * The routes of the inventory sessions (`doc/Tasks.md` step MG5), on `/v1` and only in a group with the warehouse module on (`403 FEATURE_DISABLED` otherwise): reads need `warehouse:read`, every write `warehouse:write`. The creation and the confirmation are idempotent
 * (`Idempotency-Key` required) and the confirmation also needs `If-Match` (the session as it was read). A company administrator works on his companies' sessions, a place administrator on those of his points of sale; the server decides it. Not open to a store key and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param rules Rate limit rules: the creation, the counts and the confirmation count against `warehouseWritePerUser`.
 * @returns The route definitions to mount on `/v1`.
 */
export function createInventoryRoutes(controller: InventoryController, idempotency: IdempotencyStore, rules: RateLimitRules): RouteDefinition[] {
  const write = [rules.warehouseWritePerUser];
  const all = `/groups/:groupId/${WAREHOUSE_INVENTORIES_SEGMENT}`;
  const one = `${all}/:inventoryId`;
  const auth = (permission: 'warehouse:read' | 'warehouse:write') => ({ kind: 'user' as const, permission, group: true as const, feature: 'warehouse' as const });
  const params = validateParams(inventoryParams);
  return [
    defineRoute({ method: 'POST', path: all, auth: auth('warehouse:write'), rateLimit: write, middleware: [validateBody(createInventoryBody)], handler: idempotent(idempotency, controller.create) }),
    defineRoute({ method: 'GET', path: all, auth: auth('warehouse:read'), middleware: [validateQuery(inventoriesQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: one, auth: auth('warehouse:read'), middleware: [params], handler: controller.get }),
    defineRoute({ method: 'GET', path: `${one}/lines`, auth: auth('warehouse:read'), middleware: [params, validateQuery(linesQuery)], handler: controller.lines }),
    defineRoute({ method: 'PUT', path: `${one}/counts`, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: COUNTS_BODY_LIMIT, middleware: [params, validateBody(countsBody)], handler: controller.putCounts }),
    defineRoute({ method: 'GET', path: `${one}/differences`, auth: auth('warehouse:read'), middleware: [params, validateQuery(differencesQuery)], handler: controller.differences }),
    defineRoute({ method: 'POST', path: `${one}/confirmation`, auth: auth('warehouse:write'), rateLimit: write, middleware: [params, requireContentIfMatch, validateBody(confirmBody)], handler: idempotent(idempotency, controller.confirm) }),
    defineRoute({ method: 'POST', path: `${one}/cancellation`, auth: auth('warehouse:write'), middleware: [params], handler: controller.cancel }),
  ];
}
