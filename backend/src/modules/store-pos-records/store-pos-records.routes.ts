import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { object } from '../../shared/validation/schema.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { StorePosRecordsController } from './store-pos-records.controller.ts';
import { POS_RECORD_BODY_LIMIT, closureBody, recordKey, shiftBody, workshiftBody } from './store-pos-records.schemas.ts';

/** The path of the closures of a point of sale, under `/v1`. */
export const STORE_CLOSURES_PATH = '/store-context/closures';

/** The path of the cash shifts of a point of sale, under `/v1`. */
export const STORE_SHIFTS_PATH = '/store-context/shifts';

/** The path of the work shifts of a point of sale, under `/v1`. */
export const STORE_WORKSHIFTS_PATH = '/store-context/workshifts';

/**
 * The check the route builder demands of every write of a store (`operator`): the closures and the shifts do not use it. They are sent when the day or the shift ends, often long after, so there is no `X-Operator-Id` to send: the user who made the closure or the shift is
 * **passed through**, declared in the body (`userId`), never used to authorize anything, like `operatorInBody` of the sales and of the state of the tables.
 *
 * @param _req The request.
 * @param _res The response.
 * @param next Continues.
 */
const operatorInBody: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the closures, cash shifts and work shifts for the server of a point of sale (`doc/Tasks.md` 9-terdecies, step DOC10a), all on `/v1` and only for a store key (`403 FORBIDDEN` to a user). The company and the point of sale are the ones of the key: nothing of them is ever read from the
 * request, and a store never reaches the records of another point of sale or group. The group needs no feature. The writes share the budget of the writes of the sales (`writeLimit`), checked before the operator and the body.
 *
 * @param controller Handlers.
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStorePosRecordsRoutes(controller: StorePosRecordsController, writeLimit: RateLimitRule): RouteDefinition[] {
  const write = { kind: 'store' as const, group: true as const, operator: operatorInBody };
  return [
    defineRoute({ method: 'POST', path: STORE_CLOSURES_PATH, auth: write, rateLimit: [writeLimit], bodyLimit: POS_RECORD_BODY_LIMIT, middleware: [validateBody(closureBody)], handler: controller.createClosure }),
    defineRoute({
      method: 'PUT',
      path: `${STORE_SHIFTS_PATH}/:shiftId`,
      auth: { ...write, text: { shiftId: recordKey() } },
      rateLimit: [writeLimit],
      bodyLimit: POS_RECORD_BODY_LIMIT,
      middleware: [validateParams(object({ shiftId: recordKey() })), validateBody(shiftBody)],
      handler: controller.putShift,
    }),
    defineRoute({
      method: 'PUT',
      path: `${STORE_WORKSHIFTS_PATH}/:workshiftId`,
      auth: { ...write, text: { workshiftId: recordKey() } },
      rateLimit: [writeLimit],
      bodyLimit: POS_RECORD_BODY_LIMIT,
      middleware: [validateParams(object({ workshiftId: recordKey() })), validateBody(workshiftBody)],
      handler: controller.putWorkshift,
    }),
  ];
}
