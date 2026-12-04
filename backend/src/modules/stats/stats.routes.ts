import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import type { StatsController, StatsHandlers } from './stats.controller.ts';
import type { StatsBodyShape } from './stats.schemas.ts';
import { STATS_BODY_LIMIT, statsUmBody, validateStatsBody, validateStatsExportBody } from './stats.schemas.ts';
import type { StatsUmController } from './stats-um.controller.ts';

/** The URL segment of the statistics under `/groups/{groupId}`. */
export const STATS_SEGMENT = 'stats';

/** Body limit of the UM routes: a PIN of at most six digits. */
const UM_BODY_LIMIT = '1kb';

/**
 * The statistics routes (`doc/Tasks.md` step ST4): the query of the statistics service on a group, and the UM elevation of the session of the caller. All of them are for a user (with the proof of possession of his session), none is open to a
 * store key or to `/public/v1`.
 *
 * - `POST /groups/:groupId/stats/query` with `stats:read` (the `stats` module of the legacy matrix), rate limited per user before the body is read.
 * - `POST /groups/:groupId/stats/views` and `/views/stream`: the named views the statistics service computes (ABC, margins, growth and decline, waterfalls of the comparison), with the same permission, body limit, rate limit, perimeter and in-flight caps as the query; there is no export of a view.
 * - `POST /groups/:groupId/stats/export`: the same query plus the description of a report, answered with a file (CSV, XLSX or PDF). Same permission, body limit, perimeter and in-flight caps; two rate limit counters, the one of the query and `stats-export:user` of its own.
 * - `GET /groups/:groupId/stats/guides`: the guides that explain every statistic (glossary and one per table or chart) in the language of the user, from the statistics service (kept in memory); same permission and rate limit as the query, no body, `Cache-Control: no-store` with a weak `ETag` of the body (`304` on a matching `If-None-Match`).
 * - `PUT` and `DELETE /me/stats-um`, also with `stats:read`: the first asks for the PIN and has a counter of its own, the second ends the elevation.
 *
 * @param controller Handlers of the query.
 * @param um Handlers of the UM elevation.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStatsRoutes(controller: StatsController, um: StatsUmController, rules: RateLimitRules): RouteDefinition[] {
  /** The four routes of a resource under `/groups/:groupId/stats/<segment>`: the same permission, body limit, rate limits and middleware, only the handlers and the shape of the body change. */
  const resourceRoutes = (segment: string, handlers: StatsHandlers, shape: Exclude<StatsBodyShape, 'view'>): RouteDefinition[] => {
    const base = `/groups/:groupId/${STATS_SEGMENT}/${segment}`;
    const auth = { kind: 'user', permission: 'stats:read', group: true } as const;
    const exportBody = validateStatsExportBody(shape, false);
    return [
      defineRoute({ method: 'POST', path: base, auth, bodyLimit: STATS_BODY_LIMIT, rateLimit: [rules.statsPerUser], middleware: [validateStatsBody(shape)], handler: handlers.query }),
      defineRoute({ method: 'POST', path: `${base}/export`, auth, bodyLimit: STATS_BODY_LIMIT, rateLimit: [rules.statsPerUser, rules.statsExportPerUser], middleware: [exportBody], handler: handlers.export }),
      defineRoute({ method: 'POST', path: `${base}/stream`, auth, bodyLimit: STATS_BODY_LIMIT, rateLimit: [rules.statsPerUser], middleware: [validateStatsBody(shape)], compress: false, handler: handlers.queryStream }),
      defineRoute({ method: 'POST', path: `${base}/export/stream`, auth, bodyLimit: STATS_BODY_LIMIT, rateLimit: [rules.statsPerUser, rules.statsExportPerUser], middleware: [exportBody], compress: false, handler: handlers.exportStream }),
    ];
  };
  return [
    defineRoute({ method: 'GET', path: `/groups/:groupId/${STATS_SEGMENT}/guides`, auth: { kind: 'user', permission: 'stats:read', group: true }, rateLimit: [rules.statsPerUser], handler: controller.guides }),
    ...resourceRoutes('advanced-report', controller.advancedReport, 'single'),
    ...resourceRoutes('compare', controller.compare, 'compare'),
    // The named views have a query and its stream only: there is no export (`/views/export` is not a route, so it is a 404).
    defineRoute({ method: 'POST', path: `/groups/:groupId/${STATS_SEGMENT}/views`, auth: { kind: 'user', permission: 'stats:read', group: true }, bodyLimit: STATS_BODY_LIMIT, rateLimit: [rules.statsPerUser], middleware: [validateStatsBody('view')], handler: controller.views.query }),
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${STATS_SEGMENT}/views/stream`,
      auth: { kind: 'user', permission: 'stats:read', group: true },
      bodyLimit: STATS_BODY_LIMIT,
      rateLimit: [rules.statsPerUser],
      middleware: [validateStatsBody('view')],
      compress: false,
      handler: controller.views.queryStream,
    }),
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${STATS_SEGMENT}/query`,
      auth: { kind: 'user', permission: 'stats:read', group: true },
      bodyLimit: STATS_BODY_LIMIT,
      rateLimit: [rules.statsPerUser],
      middleware: [validateStatsBody()],
      handler: controller.query,
    }),
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${STATS_SEGMENT}/export`,
      auth: { kind: 'user', permission: 'stats:read', group: true },
      bodyLimit: STATS_BODY_LIMIT,
      rateLimit: [rules.statsPerUser, rules.statsExportPerUser],
      middleware: [validateStatsExportBody()],
      handler: controller.export,
    }),
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${STATS_SEGMENT}/query/stream`,
      auth: { kind: 'user', permission: 'stats:read', group: true },
      bodyLimit: STATS_BODY_LIMIT,
      rateLimit: [rules.statsPerUser],
      middleware: [validateStatsBody()],
      compress: false,
      handler: controller.queryStream,
    }),
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${STATS_SEGMENT}/export/stream`,
      auth: { kind: 'user', permission: 'stats:read', group: true },
      bodyLimit: STATS_BODY_LIMIT,
      rateLimit: [rules.statsPerUser, rules.statsExportPerUser],
      middleware: [validateStatsExportBody()],
      compress: false,
      handler: controller.exportStream,
    }),
    defineRoute({
      method: 'PUT',
      path: '/me/stats-um',
      auth: { kind: 'user', permission: 'stats:read' },
      bodyLimit: UM_BODY_LIMIT,
      rateLimit: [rules.statsUmPerUser],
      middleware: [validateBody(statsUmBody)],
      handler: um.enable,
    }),
    defineRoute({ method: 'DELETE', path: '/me/stats-um', auth: { kind: 'user', permission: 'stats:read' }, handler: um.disable }),
  ];
}
