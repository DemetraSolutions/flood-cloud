import type { RequestHandler } from 'express';
import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { requireFeature } from '../../shared/security/scope/require-feature.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreWarehouseController } from './store-warehouse.controller.ts';
import { STORE_WAREHOUSE_BODY_LIMIT, STORE_WAREHOUSE_SEGMENT, storeAdjustmentBody, storeMovementBody, storeMovementParams, storeMovementsQuery, storeStockQuery, storeTransferBody } from './store-warehouse.schemas.ts';

/** The path of the warehouse of a store, under `/v1`. */
export const STORE_WAREHOUSE_PATH = `/store-context/${STORE_WAREHOUSE_SEGMENT}`;

/**
 * The routes of the warehouse for the server of a point of sale (`doc/Store-API.md`, step MG8), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user, and a store key has no access to the warehouse routes of the backoffice): the stock and the movements of its own point of
 * sale (reads) and the manual load or unload, the correction and the transfer between its own storages (writes). Every route needs the warehouse module of the group (`403 FEATURE_DISABLED` otherwise), checked before the operator and the body. The point of sale is the one of the key, never a
 * parameter. The writes declare the `operator` check (the write flag of the warehouse of the operator in `X-Operator-Id`), have `Idempotency-Key` required and a budget of their own (`rateLimit`). No cancellation, inventory or reset is open to a store.
 *
 * The three writes move stock, so their `Idempotency-Key` is pinned (`inProgressNeverExpires`): a retry of a request that stalled or whose answer was lost never writes the movements again, even after five minutes; it answers `409` with `Idempotency-Key`/`pending` for up to 24 hours.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param operator The check of the operator of a write (the write flag of the warehouse of the operator).
 * @param writeLimit The rate limit of the writes of the warehouse per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreWarehouseRoutes(controller: StoreWarehouseController, idempotency: IdempotencyStore, operator: RequestHandler, writeLimit: RateLimitRule): RouteDefinition[] {
  const feature = requireFeature('warehouse');
  const read = { kind: 'store' as const, group: true as const };
  // The module comes first on a write too: a group without it never reaches the operator, and its body is never read.
  const gated: RequestHandler = async (req, res, next) => {
    feature(req, res, () => undefined);
    await operator(req, res, next);
  };
  const write = { ...read, operator: gated };
  const movement = `${STORE_WAREHOUSE_PATH}/movements`;
  return [
    defineRoute({ method: 'GET', path: `${STORE_WAREHOUSE_PATH}/stock`, auth: read, middleware: [feature, validateQuery(storeStockQuery)], handler: controller.listStock }),
    defineRoute({ method: 'GET', path: movement, auth: read, middleware: [feature, validateQuery(storeMovementsQuery)], handler: controller.listMovements }),
    defineRoute({ method: 'GET', path: `${movement}/:movementId`, auth: { ...read, params: ['movementId'] as const }, middleware: [feature, validateParams(storeMovementParams)], handler: controller.getMovement }),
    defineRoute({ method: 'POST', path: movement, auth: write, rateLimit: [writeLimit], bodyLimit: STORE_WAREHOUSE_BODY_LIMIT, middleware: [validateBody(storeMovementBody)], handler: idempotent(idempotency, controller.createMovement, { inProgressNeverExpires: true }) }),
    defineRoute({ method: 'POST', path: `${STORE_WAREHOUSE_PATH}/adjustments`, auth: write, rateLimit: [writeLimit], bodyLimit: STORE_WAREHOUSE_BODY_LIMIT, middleware: [validateBody(storeAdjustmentBody)], handler: idempotent(idempotency, controller.adjust, { inProgressNeverExpires: true }) }),
    defineRoute({ method: 'POST', path: `${STORE_WAREHOUSE_PATH}/transfers`, auth: write, rateLimit: [writeLimit], bodyLimit: STORE_WAREHOUSE_BODY_LIMIT, middleware: [validateBody(storeTransferBody)], handler: idempotent(idempotency, controller.transfer, { inProgressNeverExpires: true }) }),
  ];
}
