import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreTableStatesController } from './store-table-states.controller.ts';
import { TABLE_STATE_BODY_LIMIT, putTableStateBody, tableIdParams, tableIdSchema, tableStatesQuery } from './store-table-states.schemas.ts';

/** The path of the state of the tables of a point of sale, under `/v1`. */
export const STORE_TABLE_STATES_PATH = '/store-context/table-states';

/**
 * The check the route builder demands of every write of a store (`operator`): the state of the tables does not use it. The synchronization is automatic (the till sends the bill after every operation on a table), so there is no `X-Operator-Id` to send: the
 * operator is **passed through**, declared in the bill itself (`userId`), never used to authorize anything, like `operatorInBody` of the sales.
 *
 * @param _req The request.
 * @param _res The response.
 * @param next Continues.
 */
const operatorInBody: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the state of the tables for the server of a point of sale (`doc/Tasks.md` 9-quindecies, step TV3), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the company are the ones of the key: nothing of them is
 * ever read from the request, and a store never reaches the bills of another point of sale or group. The group does not need the feature `rooms` here (decision 9). The writes share a budget of their own (`rateLimit`), checked before the operator and the body; the
 * reads are limited by the budget of the store.
 *
 * @param controller Handlers.
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreTableStatesRoutes(controller: StoreTableStatesController, writeLimit: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const write = { ...read, operator: operatorInBody, text: { tableId: tableIdSchema } };
  const table = `${STORE_TABLE_STATES_PATH}/:tableId`;
  return [
    defineRoute({ method: 'PUT', path: table, auth: write, rateLimit: [writeLimit], bodyLimit: TABLE_STATE_BODY_LIMIT, middleware: [validateParams(tableIdParams), validateBody(putTableStateBody)], handler: controller.put }),
    defineRoute({ method: 'GET', path: STORE_TABLE_STATES_PATH, auth: read, middleware: [validateQuery(tableStatesQuery)], handler: controller.list }),
    defineRoute({ method: 'DELETE', path: table, auth: write, rateLimit: [writeLimit], middleware: [validateParams(tableIdParams)], handler: controller.remove }),
  ];
}
