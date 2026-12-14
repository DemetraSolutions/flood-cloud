import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { object } from '../../shared/validation/schema.ts';
import type { PublicOrder } from './public-orders.mapper.ts';
import type { PublicOrdersController } from './public-orders.controller.ts';
import { PUBLIC_CANCEL_BODY_LIMIT, PUBLIC_ORDER_BODY_LIMIT, optionalCancellationBody, publicOrderBody, publicOrderParams, publicOrderingParams, publicOrdersQuery } from './public-orders.schemas.ts';

/**
 * The order routes of the public API (`/public/v1`, `doc/Public-API.md`), all for an integration with a public API key and on the group of the key. The description of what a place accepts needs `places:read`; the reads of the orders the key made (one, a page) need
 * `orders:read`; the creation and the cancellation need `orders:write`. The creation is idempotent (`Idempotency-Key`, bound to the key) and both writes share the budget of the writes of orders per key, which runs before the body is read.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param writeLimit The rate limit of the writes of orders per key.
 * @returns The route definitions to mount on `/public/v1`.
 */
export function createPublicOrdersRoutes(controller: PublicOrdersController, idempotency: IdempotencyStore, writeLimit: RateLimitRule): RouteDefinition[] {
  const places = { kind: 'apiKey' as const, permission: 'places:read' as const, group: true as const };
  const read = { kind: 'apiKey' as const, permission: 'orders:read' as const, group: true as const };
  const write = { kind: 'apiKey' as const, permission: 'orders:write' as const, group: true as const };
  const limited = [writeLimit];
  return [
    defineRoute({ method: 'GET', path: '/places/:placeId/ordering', auth: places, middleware: [validateParams(publicOrderingParams), validateQuery(object({}))], handler: controller.getOrdering }),
    defineRoute({ method: 'POST', path: '/orders', auth: write, rateLimit: limited, bodyLimit: PUBLIC_ORDER_BODY_LIMIT, middleware: [validateBody(publicOrderBody)], handler: idempotent(idempotency, controller.createOrder, { reread: { keep: (body) => (body as { data: PublicOrder }).data.id, replay: controller.replayOrder } }) }),
    defineRoute({ method: 'GET', path: '/orders', auth: read, middleware: [validateQuery(publicOrdersQuery)], handler: controller.listOrders }),
    defineRoute({ method: 'GET', path: '/orders/:orderId', auth: read, middleware: [validateParams(publicOrderParams), validateQuery(object({}))], handler: controller.getOrder }),
    defineRoute({ method: 'POST', path: '/orders/:orderId/cancellation', auth: write, rateLimit: limited, bodyLimit: PUBLIC_CANCEL_BODY_LIMIT, middleware: [validateParams(publicOrderParams), optionalCancellationBody], handler: controller.cancelOrder }),
  ];
}
