import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { RoomsLogController } from './rooms-log.controller.ts';
import { roomsLogExportQuery, roomsLogQuery } from './rooms-log.schemas.ts';

/** The URL segment of the rooms log, under `/groups/{groupId}`. */
export const ROOMS_LOG_SEGMENT = 'rooms-log';

/**
 * The routes of the rooms log (the registry of the sales rooms: the events the point of sale writes in the legacy log), on a group that has the `rooms` feature (otherwise `403 FEATURE_DISABLED`, whatever the role), both read only and with
 * `roomsLog:read` (`logs.r` of the matrix): the list (rate limited per user), and its CSV export (`/export`) and XLSX export (`/export.xlsx`), the same table (the same limit plus its own, tighter, per user). The period is mandatory and at most 31 days. The server limits what each role reads: a company administrator the events of
 * his companies, a place administrator those of his places. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createRoomsLogRoutes(controller: RoomsLogController, rules: RateLimitRules): RouteDefinition[] {
  const all = `/groups/:groupId/${ROOMS_LOG_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'roomsLog:read' as const, group: true, feature: 'rooms' as const };
  return [
    defineRoute({ method: 'GET', path: all, auth, rateLimit: [rules.roomsLogPerUser], middleware: [validateQuery(roomsLogQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}/export`, auth, rateLimit: [rules.roomsLogPerUser, rules.roomsLogExportPerUser], middleware: [validateQuery(roomsLogExportQuery)], handler: controller.csv }),
    defineRoute({ method: 'GET', path: `${all}/export.xlsx`, auth, rateLimit: [rules.roomsLogPerUser, rules.roomsLogExportPerUser], middleware: [validateQuery(roomsLogExportQuery)], handler: controller.xlsx }),
  ];
}
