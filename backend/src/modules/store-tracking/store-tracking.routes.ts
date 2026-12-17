import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { requireFeature } from '../../shared/security/scope/require-feature.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { STORE_CATALOG_PATH } from '../store-catalog/store-catalog.routes.ts';
import type { StoreTrackingController } from './store-tracking.controller.ts';
import { storeLotsQuery, storeScanQuery, storeSerialsQuery, storeTrackingParams } from './store-tracking.schemas.ts';

/**
 * The reads of the lots, the serial numbers and the scan for the server of a point of sale (`doc/Store-API.md`, step LT6, D-42), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user), on routes of their own: the routes of the lots and serial numbers of the backoffice stay closed to a
 * store key. The place is the one of the key, never a parameter, and only its own stock and serial numbers are read. Every route needs the warehouse and the stock tracking of the group (`403 FEATURE_DISABLED` otherwise, checked before the query is validated). Reads only: they count in the general limit
 * of the key and in no other.
 *
 * The scan is mounted on its own path, `/store-context/catalog/scan`, which no route of the catalog takes.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreTrackingRoutes(controller: StoreTrackingController): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const readOne = { ...read, params: ['productId'] as const };
  const features = [requireFeature('warehouse'), requireFeature('stockTracking')];
  const product = `${STORE_CATALOG_PATH}/products/:productId`;
  return [
    defineRoute({ method: 'GET', path: `${product}/lots`, auth: readOne, middleware: [...features, validateParams(storeTrackingParams), validateQuery(storeLotsQuery)], handler: controller.lots }),
    defineRoute({ method: 'GET', path: `${product}/serials`, auth: readOne, middleware: [...features, validateParams(storeTrackingParams), validateQuery(storeSerialsQuery)], handler: controller.serials }),
    defineRoute({ method: 'GET', path: `${STORE_CATALOG_PATH}/scan`, auth: read, middleware: [...features, validateQuery(storeScanQuery)], handler: controller.scan }),
  ];
}
