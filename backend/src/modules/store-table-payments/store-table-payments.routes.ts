import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { object } from '../../shared/validation/schema.ts';
import type { StoreTablePaymentsController } from './store-table-payments.controller.ts';
import { CAPABILITY_BODY_LIMIT, OUTCOME_BODY_LIMIT, capabilityBody, outcomeBody, pendingPaymentsQuery, storePaymentParams } from './store-table-payments.schemas.ts';

/** The path of the payments of the tables of a point of sale, under `/v1`. */
export const STORE_TABLE_PAYMENTS_PATH = '/store-context/table-payments';

/** The check the route builder demands of every write of a store (`operator`): these writes are automatic (the server of the point of sale declares and reports), so there is no `X-Operator-Id` and nothing is authorized by an operator. */
const noOperator: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the payments of the tables for the server of a point of sale (`doc/Tasks.md` step PG5), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the group are the ones of the key: nothing of them is read from the request. The group does not
 * need a feature here (as for the state of the tables). The writes (the declaration of the capability and the outcome) share a budget of their own, checked before the operator and the body; the reads are limited by the budget of the store.
 *
 * @param controller Handlers.
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreTablePaymentsRoutes(controller: StoreTablePaymentsController, writeLimit: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const one = { ...read, params: ['paymentId'] as const };
  const write = { ...read, operator: noOperator };
  const capability = `${STORE_TABLE_PAYMENTS_PATH}/capability`;
  const payment = `${STORE_TABLE_PAYMENTS_PATH}/:paymentId`;
  const noQuery = validateQuery(object({}));
  return [
    defineRoute({ method: 'GET', path: capability, auth: read, middleware: [noQuery], handler: controller.capability }),
    defineRoute({ method: 'PUT', path: capability, auth: write, rateLimit: [writeLimit], bodyLimit: CAPABILITY_BODY_LIMIT, middleware: [validateBody(capabilityBody)], handler: controller.setCapability }),
    defineRoute({ method: 'GET', path: STORE_TABLE_PAYMENTS_PATH, auth: read, middleware: [validateQuery(pendingPaymentsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: payment, auth: one, middleware: [validateParams(storePaymentParams), noQuery], handler: controller.get }),
    defineRoute({ method: 'PUT', path: `${payment}/outcome`, auth: { ...one, operator: noOperator }, rateLimit: [writeLimit], bodyLimit: OUTCOME_BODY_LIMIT, middleware: [validateParams(storePaymentParams), validateBody(outcomeBody)], handler: controller.outcome }),
  ];
}
