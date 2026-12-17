import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { ProductScanController } from './products.scan.controller.ts';
import { scanQuery } from './products.scan.schemas.ts';
import { PRODUCTS_SEGMENT } from './products.routes.ts';

/**
 * The route that resolves a scanned code (`doc/Tasks.md` step LT5): `GET /groups/{groupId}/products/scan?code=` with `products:read`, on every group (the products themselves need no feature) and not open to a store key (the default). It must be mounted **before** the routes
 * of the products, whose `/products/:productId` would take `scan` for an id.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createProductScanRoutes(controller: ProductScanController): RouteDefinition[] {
  return [defineRoute({ method: 'GET', path: `/groups/:groupId/${PRODUCTS_SEGMENT}/scan`, auth: { kind: 'user', permission: 'products:read', group: true }, middleware: [validateQuery(scanQuery)], handler: controller.scan })];
}
