import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreTableReservationsController } from './store-table-reservations.controller.ts';
import { TABLE_RESERVATION_BODY_LIMIT, putTableReservationBody, storeTableReservationsQuery, timestampIdParams, timestampIdSchema } from './store-table-reservations.schemas.ts';

/** The path of the table reservations of a point of sale, under `/v1`. */
export const STORE_TABLE_RESERVATIONS_PATH = '/store-context/table-reservations';

/** The check the route builder demands of every write of a store (`operator`): the table reservations do not use it. The synchronization is automatic, so there is no `X-Operator-Id` to send and nothing is authorized by an operator. */
const noOperator: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the table reservations for the server of a point of sale (`doc/Tasks.md` step PT2), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the group are the ones of the key: nothing of them is ever read from the request, and a
 * store never reaches the reservations of another point of sale or group. The group does not need the feature `rooms` here (as for the state of the tables). The writes share a budget of their own (`rateLimit`), checked before the body; the reading is limited by the budget
 * of the store. The booking providers are out of scope.
 *
 * @param controller Handlers.
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreTableReservationsRoutes(controller: StoreTableReservationsController, writeLimit: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const write = { ...read, operator: noOperator, text: { timestampId: timestampIdSchema } };
  const one = `${STORE_TABLE_RESERVATIONS_PATH}/:timestampId`;
  return [
    defineRoute({ method: 'PUT', path: one, auth: write, rateLimit: [writeLimit], bodyLimit: TABLE_RESERVATION_BODY_LIMIT, middleware: [validateParams(timestampIdParams), validateBody(putTableReservationBody)], handler: controller.put }),
    defineRoute({ method: 'GET', path: STORE_TABLE_RESERVATIONS_PATH, auth: read, middleware: [validateQuery(storeTableReservationsQuery)], handler: controller.list }),
    defineRoute({ method: 'DELETE', path: one, auth: write, rateLimit: [writeLimit], middleware: [validateParams(timestampIdParams)], handler: controller.remove }),
  ];
}
