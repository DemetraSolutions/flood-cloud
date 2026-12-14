import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateBody, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreEventsController } from './store-events.controller.ts';
import { STORE_EVENTS_POSITION_BODY_LIMIT, putPositionBody, storeEventsQuery } from './store-events.schemas.ts';

/** The path of the events of a point of sale, under `/v1`. */
export const STORE_EVENTS_PATH = '/store-context/events';

/** The check the route builder demands of every write of a store (`operator`): the confirmation of the position does not use it. It is automatic, so there is no `X-Operator-Id` to send and nothing is authorized by an operator. */
const operatorPassThrough: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the events for the server of a point of sale (step OP1), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the group are the ones of the key: nothing of them is read from the request, and a store never reaches
 * the events of another point of sale or group. They have no budget of their own: the one of the store applies.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreEventsRoutes(controller: StoreEventsController): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const position = `${STORE_EVENTS_PATH}/position`;
  return [
    defineRoute({ method: 'GET', path: STORE_EVENTS_PATH, auth: read, middleware: [validateQuery(storeEventsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: position, auth: read, handler: controller.position }),
    defineRoute({ method: 'PUT', path: position, auth: { ...read, operator: operatorPassThrough }, bodyLimit: STORE_EVENTS_POSITION_BODY_LIMIT, middleware: [validateBody(putPositionBody)], handler: controller.acknowledge }),
  ];
}
