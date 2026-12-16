import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreIntegrationOrdersController } from './store-integration-orders.controller.ts';
import { ORDER_BODY_LIMIT, RECEIPT_BODY_LIMIT, STATUS_BODY_LIMIT, optionalReceiptBody, orderIdParams, orderIdSchema, putOrderBody, statusBody, storeOrdersQuery } from './store-integration-orders.schemas.ts';

/** The path of the orders of the integrations of a point of sale, under `/v1`. */
export const STORE_INTEGRATION_ORDERS_PATH = '/store-context/integration-orders';

/**
 * The check the route builder demands of every write of a store (`operator`): the orders do not use it. The writes are automatic (the store's server sends and takes in charge orders), so there is no `X-Operator-Id` to send, and nothing is authorized by an operator.
 *
 * @param _req The request.
 * @param _res The response.
 * @param next Continues.
 */
const operatorPassThrough: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the orders of the integrations for the server of a point of sale (step OI, and the change of state of the orders of the public API, step OP3), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the group are the ones of the key: nothing of them is read from the request, and a store
 * never reaches the orders of another point of sale or group. The writes share a budget of their own (`rateLimit`), checked before the operator and the body; the reads are limited by the budget of the store.
 *
 * @param controller Handlers.
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreIntegrationOrdersRoutes(controller: StoreIntegrationOrdersController, writeLimit: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const one = { ...read, text: { orderId: orderIdSchema } };
  const write = { ...one, operator: operatorPassThrough };
  const order = `${STORE_INTEGRATION_ORDERS_PATH}/:orderId`;
  return [
    defineRoute({ method: 'GET', path: STORE_INTEGRATION_ORDERS_PATH, auth: read, middleware: [validateQuery(storeOrdersQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: order, auth: one, middleware: [validateParams(orderIdParams)], handler: controller.get }),
    defineRoute({ method: 'PUT', path: order, auth: write, rateLimit: [writeLimit], bodyLimit: ORDER_BODY_LIMIT, middleware: [validateParams(orderIdParams), validateBody(putOrderBody)], handler: controller.put }),
    defineRoute({ method: 'PUT', path: `${order}/receipt`, auth: write, rateLimit: [writeLimit], bodyLimit: RECEIPT_BODY_LIMIT, middleware: [validateParams(orderIdParams), optionalReceiptBody], handler: controller.receipt }),
    defineRoute({ method: 'PUT', path: `${order}/status`, auth: write, rateLimit: [writeLimit], bodyLimit: STATUS_BODY_LIMIT, middleware: [validateParams(orderIdParams), validateBody(statusBody)], handler: controller.status }),
    defineRoute({ method: 'DELETE', path: order, auth: write, rateLimit: [writeLimit], middleware: [validateParams(orderIdParams)], handler: controller.remove }),
  ];
}
