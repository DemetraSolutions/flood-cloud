import express from 'express';
import type { Express, RequestHandler } from 'express';
import type { Config } from './config.ts';
import { createHealthRoutes } from './modules/health/health.routes.ts';
import type { Readiness } from './modules/health/health.routes.ts';
import { accessLog } from './shared/http/access-log.ts';
import { API_PREFIXES, HEALTH_PREFIX } from './shared/http/surfaces.ts';
import { compressionMiddleware } from './shared/http/compression.ts';
import { cors } from './shared/http/cors.ts';
import { errorHandler } from './shared/http/error-handler.ts';
import { AppError } from './shared/http/errors.ts';
import { requestId } from './shared/http/request-id.ts';
import { createCrossGroupAuditor } from './shared/activity-log/cross-group-audit.ts';
import type { ActivityLog } from './shared/activity-log/activity-log.ts';
import { createRateLimitAudit, createSustainedRateLimitAudit } from './shared/activity-log/rate-limit-audit.ts';
import { createCredentialDispatcher } from './modules/auth/authenticate.ts';
import { createErrorActivityReporter } from './shared/http/error-activity.ts';
import { createNonBrowserSignal } from './shared/security/non-browser-signal.ts';
import { createRateLimitRules } from './shared/security/rate-limit/rules.ts';
import type { SecurityPolicyProvider } from './shared/security/security-policy.ts';
import type { SustainedMode } from './shared/security/rate-limit/sustained.ts';
import type { NonBrowserGuard } from './shared/security/non-browser-signal.ts';
import type { RateLimiter } from './shared/security/rate-limit/rate-limiter.ts';
import type { GroupsRepository } from './shared/security/scope/groups.repository.ts';
import { createOAuthRouters } from './modules/mcp-oauth/oauth.router.ts';
import type { OAuthModule } from './modules/mcp-oauth/oauth.router.ts';
import { createPartnerRouter } from './modules/partner/partner.router.ts';
import type { PartnerModule } from './modules/partner/partner.router.ts';
import { createMcpRouter } from './modules/mcp/mcp.router.ts';
import type { McpModule } from './modules/mcp/mcp.router.ts';
import { mountRoutes } from './shared/http/routes.ts';
import type { RouteDefinition } from './shared/http/routes.ts';
import { securityHeaders } from './shared/http/security-headers.ts';
import type { Logger } from './shared/logging/logger.ts';

/** Everything {@link createApp} needs; all injected so the app has no side effects. */
export interface AppDeps {
  readonly config: Config;
  readonly logger: Logger;
  readonly readiness: Readiness;
  /**
   * Routes of each API surface. Domain modules register here; both lists are
   * empty until the first module exists. Every route is validated at startup.
   */
  readonly routes?: {
    /** Backoffice surface, mounted on `/v1` with CORS. */
    readonly v1?: readonly RouteDefinition[];
    /** Public surface, mounted on `/public/v1` without CORS: `apiKey` routes only. */
    readonly public?: readonly RouteDefinition[];
  };
  /**
   * Authentication middleware of each surface; it sets `res.locals.auth` or fails. A surface that
   * declares `user` routes without one cannot start (deny by default).
   */
  readonly authenticate?: {
    /** Backoffice sessions on `/v1`. */
    readonly v1?: RequestHandler;
    /**
     * Store keys (`fc_sk_…`) on `/v1`. When present, `/v1` accepts them next to the sessions (the secret's prefix decides which of the two checks a request) and the routes opened to a store can be mounted;
     * when absent a store key is refused like any unknown credential, and such a route cannot start (deny by default).
     */
    readonly store?: RequestHandler;
    /** Public API keys (`X-Api-Key`) on `/public/v1`. A surface that declares `apiKey` routes without one cannot start (deny by default). */
    readonly public?: RequestHandler;
  };
  /** The MCP server of the statistics (`/mcp`): its authentication and its handler; the router, with its own chain, is built here. Absent: `/mcp` is not mounted. */
  readonly mcp?: McpModule;
  /** The OAuth 2.1 server of the MCP surface (`/oauth` and the discovery documents): its endpoints; the routers, with their own chain, are built here. Absent: none of them is mounted (`404`). */
  readonly oauth?: OAuthModule;
  /** The partner API for the platform integrators (`/partner/v1`): the token endpoint, the routes and the authentication; the router, with its own chain, is built here. Absent: `/partner/v1` is not mounted (`404`). */
  readonly partner?: PartnerModule;
  /** Group lookup for the `/v1` routes declaring `group: true`; PSA and D accesses are audited by the app itself. */
  readonly groupAccess?: { readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'> };
  /** The security policy in memory (the setting of the PSA): the mode of the hourly and daily limits comes from it. Absent: `RATE_LIMIT_API_SUSTAINED_MODE`, or `report` when `SECURITY_POLICY_FORCE_REPORT` is on (the emergency exit holds in every composition). */
  readonly securityPolicy?: Pick<SecurityPolicyProvider, 'get'>;
  /** The guard of the requests of a user that do not look like a browser's (`createNonBrowserGuard`), mounted on the `user` routes of `/v1` unless `REQUEST_ORIGIN_SIGNAL` is `off`. Absent: no signal and no block. */
  readonly nonBrowserGuard?: NonBrowserGuard;
  /** The activity log: security events and server errors. */
  readonly activityLog: ActivityLog;
  /** The rate limit counters. */
  readonly rateLimiter: RateLimiter;
  /** Clock in epoch milliseconds (injected for tests); defaults to `Date.now`. */
  readonly now?: () => number;
}

/**
 * Builds the Express application without opening ports or connections.
 * Pipeline: request id, access log, security headers, compression, health,
 * `/v1` (CORS), `/public/v1`, 404, central error handler. Per route (see `mountRoutes`):
 * authentication, rate limit, group, permission, body parser. PSA and D accesses to a group,
 * first rate limit excesses and unexpected errors are written to the activity log.
 *
 * @param deps Configuration, logger, readiness, activity log, rate limiter and optional routes.
 * @returns The configured Express app, ready for `listen`.
 * @throws {Error} If a route definition is invalid.
 */
export function createApp(deps: AppDeps): Express {
  const { config, logger, readiness, activityLog } = deps;
  const now = deps.now ?? Date.now;
  const rules = createRateLimitRules(config);
  // The mode of the hourly and daily limits: what the PSA saved in the security policy (in memory), else the variable of the environment.
  const sustainedMode = async (): Promise<SustainedMode> => (deps.securityPolicy === undefined ? (config.securityPolicyForceReport === 'on' ? 'report' : config.rateLimitApiSustainedMode) : (await deps.securityPolicy.get()).sustainedLimits);
  const rateLimitMount = {
    limiter: deps.rateLimiter,
    apiRule: rules.apiPerUser,
    authFailureRule: rules.unauthenticatedPerIp,
    apiKeyAuthFailureRule: rules.unauthenticatedPublicPerIp,
    partnerAuthFailureRule: rules.unauthenticatedPartnerPerIp,
    onExceeded: createRateLimitAudit(activityLog),
    sustained: { hour: rules.apiPerUserHour, day: rules.apiPerUserDay, mode: sustainedMode, onExceeded: createSustainedRateLimitAudit(activityLog) },
  };
  // One auditor for the two surfaces: one memory of the accesses already recorded, not one per surface.
  const onCrossGroupAccess = createCrossGroupAuditor({ activityLog, now });
  const app = express();
  // Never let Express render its development error page (stack traces).
  app.set('env', 'production');
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxy === 0 ? false : config.trustProxy);

  app.use(requestId());
  app.use(accessLog(logger));
  app.use(securityHeaders());
  app.use(compressionMiddleware());

  const health = express.Router();
  mountRoutes(health, createHealthRoutes(readiness, logger), { allowRateLimitExempt: true });
  app.use(HEALTH_PREFIX, health);

  const v1 = express.Router();
  mountRoutes(v1, deps.routes?.v1 ?? [], {
    allowedAuth: ['anonymous', 'user', 'store'],
    ...(deps.authenticate?.v1 === undefined
      ? {}
      : { authenticate: deps.authenticate.store === undefined ? deps.authenticate.v1 : createCredentialDispatcher(deps.authenticate.v1, deps.authenticate.store) }),
    ...(deps.authenticate?.store === undefined ? {} : { storeKeys: true as const }),
    ...(deps.groupAccess === undefined
      ? {}
      : { groupAccess: { groups: deps.groupAccess.groups, onCrossGroupAccess } }),
    rateLimit: rateLimitMount,
    ...(deps.nonBrowserGuard === undefined || config.requestOriginSignal === 'off' ? {} : { nonBrowserSignal: createNonBrowserSignal(deps.nonBrowserGuard) }),
  });
  app.use(API_PREFIXES.backoffice, cors(config.corsAllowedOrigins), v1);

  const publicApi = express.Router();
  // Only API key routes: no anonymous route, no user, no store (the route builder refuses them at startup).
  mountRoutes(publicApi, deps.routes?.public ?? [], {
    allowedAuth: ['apiKey'],
    ...(deps.authenticate?.public === undefined ? {} : { authenticate: deps.authenticate.public }),
    ...(deps.groupAccess === undefined
      ? {}
      : { groupAccess: { groups: deps.groupAccess.groups, onCrossGroupAccess } }),
    rateLimit: rateLimitMount,
  });
  app.use(API_PREFIXES.public, publicApi);

  if (deps.partner !== undefined) {
    // Outside `/v1`, with a chain of its own: no CORS, no cookie, DPoP-bound tokens, every answer `no-store`, the kill switch of the PSA.
    app.use(API_PREFIXES.partner, createPartnerRouter({ module: deps.partner, rateLimit: rateLimitMount, rules, securityPolicy: deps.securityPolicy }));
  }

  if (deps.mcp !== undefined) {
    // Outside `/v1`, with a chain of its own: no CORS, only POST, the origin allowlist of the MCP server, the personal tokens and their limits.
    app.use(API_PREFIXES.mcp, createMcpRouter({ module: deps.mcp, allowedOrigins: config.mcpAllowedOrigins, rateLimit: rateLimitMount, rules }));
  }

  if (deps.oauth !== undefined) {
    // Outside `/v1`, with a chain of its own: no CORS, no cookie, no DPoP, every answer `no-store`; the errors of `/oauth` are in the format of RFC 6749.
    const oauth = createOAuthRouters({ module: deps.oauth, rateLimit: rateLimitMount, rules });
    app.use(oauth.discovery);
    app.use(API_PREFIXES.oauth, oauth.endpoints);
  }

  app.use(() => {
    throw new AppError('NOT_FOUND');
  });
  app.use(errorHandler(logger, createErrorActivityReporter({ activityLog, logger, now })));
  return app;
}
