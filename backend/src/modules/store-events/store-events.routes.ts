import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateQuery } from '../../shared/validation/middleware.ts';
import type { StoreEventsController } from './store-events.controller.ts';
import { STORE_EVENTS_POSITION_BODY_LIMIT, putPositionBody, storeEventsQuery } from './store-events.schemas.ts';

/** The path of the events of a point of sale, under `/v1`. */
export const STORE_EVENTS_PATH = '/store-context/events';

/** The path of the stream of the events (`text/event-stream`): a bell that says when to read `GET /store-context/events`. */
export const STORE_EVENTS_STREAM_PATH = `${STORE_EVENTS_PATH}/stream`;

/** The check the route builder demands of every write of a store (`operator`): the confirmation of the position does not use it. It is automatic, so there is no `X-Operator-Id` to send and nothing is authorized by an operator. */
const operatorPassThrough: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the events for the server of a point of sale (step OP1), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The point of sale and the group are the ones of the key: nothing of them is read from the request, and a store never reaches
 * the events of another point of sale or group. The reads and the confirmation have no budget of their own (the one of the store applies); the opening of the stream has its own per key, and is never compressed.
 *
 * @param controller Handlers.
 * @param streamRule The rule that limits the openings of the stream per store key (`RATE_LIMIT_STORE_STREAM_PER_STORE`).
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreEventsRoutes(controller: StoreEventsController, streamRule: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  const position = `${STORE_EVENTS_PATH}/position`;
  return [
    defineRoute({ method: 'GET', path: STORE_EVENTS_PATH, auth: read, middleware: [validateQuery(storeEventsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: position, auth: read, handler: controller.position }),
    defineRoute({ method: 'GET', path: STORE_EVENTS_STREAM_PATH, auth: read, rateLimit: [streamRule], compress: false, handler: controller.stream }),
    defineRoute({ method: 'PUT', path: position, auth: { ...read, operator: operatorPassThrough }, bodyLimit: STORE_EVENTS_POSITION_BODY_LIMIT, middleware: [validateBody(putPositionBody)], handler: controller.acknowledge }),
  ];
}
