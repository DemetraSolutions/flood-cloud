import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { WarehouseController } from './warehouse.controller.ts';
import { CANCEL_MANY_BODY_LIMIT, MANUAL_MOVEMENT_BODY_LIMIT, WAREHOUSE_ADJUSTMENTS_SEGMENT, WAREHOUSE_MOVEMENTS_SEGMENT, WAREHOUSE_PRODUCTIONS_SEGMENT, WAREHOUSE_TRANSFERS_SEGMENT, adjustmentBody, cancelManyBody, manualMovementBody, movementParams, movementsQuery, productionBody, transferBody } from './warehouse.schemas.ts';

/**
 * The routes of the movements of the warehouse (`doc/Tasks.md` step MG1), on `/v1` and only in a group with the warehouse module on (`403 FEATURE_DISABLED` otherwise, whatever the role): the list and the detail need `warehouse:read` (flag `warehouse.r`), the manual
 * load or unload (idempotent: `Idempotency-Key` required) and its cancellation (`If-Match` required, no body) need `warehouse:write` (flag `warehouse.w`). A movement is never changed or deleted: a manual one is cancelled by a reversal movement. A company
 * administrator reads and writes the movements of his companies, a place administrator those of his points of sale; the server decides it, never the request. Not open to a store key (the default) and not on `/public/v1`.
 *
 * The correction (`POST .../warehouse/adjustments`), the transfer (`.../transfers`) and the production (`.../productions`) are one operation each, in one transaction, with `Idempotency-Key` required and `warehouse:write`: they write more than one movement with a common operation id, and
 * cancelling one of the movements cancels them all.
 *
 * Every write that creates movements (the manual movement, the correction, the transfer and the production) moves stock, so its `Idempotency-Key` is pinned (`inProgressNeverExpires`): when the first request stalled or its answer was lost, a retry with the same key never writes the movements again, not even after
 * the five minutes of an ordinary in-progress key; it answers `409` with `Idempotency-Key`/`pending` for up to 24 hours. The cancellations need no key: the state of the movement (`canceled`/`already`) and `If-Match` refuse a second one.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param rules Rate limit rules: every write (movement, cancellation, correction, transfer, production) counts against `warehouseWritePerUser`.
 * @returns The route definitions to mount on `/v1`.
 */
export function createWarehouseRoutes(controller: WarehouseController, idempotency: IdempotencyStore, rules: RateLimitRules): RouteDefinition[] {
  const write = [rules.warehouseWritePerUser];
  const all = `/groups/:groupId/${WAREHOUSE_MOVEMENTS_SEGMENT}`;
  const one = `${all}/:movementId`;
  const auth = (permission: 'warehouse:read' | 'warehouse:write') => ({ kind: 'user' as const, permission, group: true as const, feature: 'warehouse' as const });
  return [
    defineRoute({ method: 'GET', path: all, auth: auth('warehouse:read'), rateLimit: [rules.computedSortPerUser], middleware: [validateQuery(movementsQuery)], handler: controller.list }),
    defineRoute({ method: 'POST', path: all, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: MANUAL_MOVEMENT_BODY_LIMIT, middleware: [validateBody(manualMovementBody)], handler: idempotent(idempotency, controller.create, { inProgressNeverExpires: true }) }),
    // Before the routes of one movement: `cancellation` is not a movement id. Each id goes through the same rules as the cancellation of one movement; the answer says what became of each.
    defineRoute({ method: 'POST', path: `${all}/cancellation`, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: CANCEL_MANY_BODY_LIMIT, middleware: [validateBody(cancelManyBody)], handler: controller.cancelMany }),
    defineRoute({ method: 'GET', path: one, auth: auth('warehouse:read'), middleware: [validateParams(movementParams)], handler: controller.get }),
    defineRoute({ method: 'POST', path: `${one}/cancellation`, auth: auth('warehouse:write'), rateLimit: write, middleware: [validateParams(movementParams), requireContentIfMatch], handler: controller.cancel }),
    defineRoute({ method: 'POST', path: `/groups/:groupId/${WAREHOUSE_ADJUSTMENTS_SEGMENT}`, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: MANUAL_MOVEMENT_BODY_LIMIT, middleware: [validateBody(adjustmentBody)], handler: idempotent(idempotency, controller.adjust, { inProgressNeverExpires: true }) }),
    defineRoute({ method: 'POST', path: `/groups/:groupId/${WAREHOUSE_TRANSFERS_SEGMENT}`, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: MANUAL_MOVEMENT_BODY_LIMIT, middleware: [validateBody(transferBody)], handler: idempotent(idempotency, controller.transfer, { inProgressNeverExpires: true }) }),
    defineRoute({ method: 'POST', path: `/groups/:groupId/${WAREHOUSE_PRODUCTIONS_SEGMENT}`, auth: auth('warehouse:write'), rateLimit: write, bodyLimit: MANUAL_MOVEMENT_BODY_LIMIT, middleware: [validateBody(productionBody)], handler: idempotent(idempotency, controller.produce, { inProgressNeverExpires: true }) }),
  ];
}
