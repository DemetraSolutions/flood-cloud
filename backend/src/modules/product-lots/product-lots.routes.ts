import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import { PRODUCTS_SEGMENT } from '../products/products.routes.ts';
import type { ProductLotsController } from './product-lots.controller.ts';
import { LOT_BODY_LIMIT, createLotBody, lotParams, lotsParams, patchLotBody } from './product-lots.schemas.ts';

/**
 * The lot routes (`doc/Tasks.md` step LT1, D-42), under `/groups/{groupId}/products/{productId}/lots`, for the groups with the feature `stockTracking`: `GET` list with `products:read`; the creation (idempotent), the modification and
 * the removal with `products:update` and the `If-Match` of the version of the product; `GET .../serials` (LT2) lists the serial numbers in stock with `warehouse:read`. Not open to a store key (the default): the lots of the store are the object of a later step.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createProductLotsRoutes(controller: ProductLotsController, idempotency: IdempotencyStore): RouteDefinition[] {
  const all = `/groups/:groupId/${PRODUCTS_SEGMENT}/:productId/lots`;
  const one = `${all}/:lotId`;
  const serials = `/groups/:groupId/${PRODUCTS_SEGMENT}/:productId/serials`;
  const auth = (permission: 'products:read' | 'products:update') => ({ kind: 'user' as const, permission, group: true, feature: 'stockTracking' as const });
  return [
    defineRoute({ method: 'GET', path: all, auth: auth('products:read'), middleware: [validateParams(lotsParams)], handler: controller.list }),
    defineRoute({ method: 'GET', path: serials, auth: { kind: 'user', permission: 'warehouse:read', group: true, feature: 'stockTracking' }, middleware: [validateParams(lotsParams)], handler: controller.serials }),
    defineRoute({ method: 'POST', path: all, auth: auth('products:update'), bodyLimit: LOT_BODY_LIMIT, middleware: [validateParams(lotsParams), requireIfMatch, validateBody(createLotBody)], handler: idempotent(idempotency, controller.create) }),
    defineRoute({ method: 'PATCH', path: one, auth: auth('products:update'), bodyLimit: LOT_BODY_LIMIT, middleware: [validateParams(lotParams), requireIfMatch, validateBody(patchLotBody)], handler: controller.update }),
    defineRoute({ method: 'DELETE', path: one, auth: auth('products:update'), middleware: [validateParams(lotParams), requireIfMatch], handler: controller.remove }),
  ];
}
