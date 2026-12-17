import express from 'express';
import type { Request, RequestHandler, Response, Router } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { mountRoutes } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { rateLimit } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimitMount } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import { OAUTH_FORM_BODY_LIMIT_BYTES, OAUTH_FORM_PARAMETER_LIMIT } from '../mcp-oauth/oauth.constants.ts';
import { OAuthError } from '../mcp-oauth/oauth.errors.ts';
import { noStore } from '../mcp-oauth/oauth.http.ts';
import { FORM_TYPE, bodyGate, createFailureCounting, oauthErrorHandler } from '../mcp-oauth/oauth.router.ts';

/** What the app needs to mount the partner surface. */
export interface PartnerModule {
  /** `POST /oauth/token`: answers by itself and resolves `true` on success (`createPartnerTokenEndpoint`). */
  readonly token: (req: Request, res: Response) => Promise<boolean>;
  /** The routes of the surface (`createPartnerRoutes`). */
  readonly routes: readonly RouteDefinition[];
  /** The authentication of the integrators (`createAuthenticateIntegrator`). */
  readonly authenticate: RequestHandler;
}

/** Everything {@link createPartnerRouter} needs. */
export interface PartnerRouterDeps {
  readonly module: PartnerModule;
  readonly rateLimit: RateLimitMount;
  readonly rules: RateLimitRules;
  /** The security policy in memory: the kill switch of the partner API is in it. Absent: the surface is on. */
  readonly securityPolicy: Pick<SecurityPolicyProvider, 'get'> | undefined;
}

/** Seconds a client is told to wait before asking again while the partner API is switched off. */
export const PARTNER_DISABLED_RETRY_AFTER_SECONDS = 300;

/**
 * Builds the router of `/partner/v1`, with a chain of its own: no CORS (a partner is a server, never a browser, and `OPTIONS` is not answered), no cookie, no user session, every answer `no-store`, and no route of any other surface.
 *
 * - The token endpoint (`POST /oauth/token`, a form in UTF-8 of at most 4 KB) answers in the format of RFC 6749. Its order: the kill switch, the gate of the addresses that failed too often, the media type and size, the form, the tokens per address; the
 *   failures count per address; the tokens per integrator are counted by the endpoint, for an assertion that verified.
 * - Every other route: the kill switch first (`503 SERVICE_UNAVAILABLE` with `Retry-After`, the setting `partnerApi` of the PSA), then what `mountRoutes` builds: authentication of the integrator, its limits, the permission, the body parser.
 *
 * @param deps The module, the counters, the rules and the security policy.
 * @returns The router, to mount on `/partner/v1`.
 * @throws {Error} If a route definition is invalid.
 */
export function createPartnerRouter(deps: PartnerRouterDeps): Router {
  const { module, rules } = deps;
  const router = express.Router();
  const enabled = async (): Promise<boolean> => deps.securityPolicy === undefined || (await deps.securityPolicy.get()).partnerApi === 'enabled';
  router.use((_req, res, next) => {
    noStore(res);
    next();
  });
  const tokenKillSwitch: RequestHandler = async (_req, _res, next) => {
    if (!(await enabled())) {
      throw new OAuthError('temporarily_unavailable', 'The service is not available', 503);
    }
    next();
  };
  const { failureGate, counted } = createFailureCounting(deps.rateLimit.limiter, rules.unauthenticatedPartnerPerIp);
  const form = express.urlencoded({ extended: false, limit: OAUTH_FORM_BODY_LIMIT_BYTES, parameterLimit: OAUTH_FORM_PARAMETER_LIMIT, type: 'application/x-www-form-urlencoded' });
  const tag: RequestHandler = (_req, res, next) => {
    res.locals.routePattern = '/oauth/token';
    next();
  };
  router.post('/oauth/token', tag, tokenKillSwitch, failureGate, bodyGate(FORM_TYPE, OAUTH_FORM_BODY_LIMIT_BYTES), form, rateLimit(rules.partnerTokenPerIp, deps.rateLimit), counted(module.token), oauthErrorHandler);
  router.all('/oauth/token', () => {
    throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'POST' } });
  });
  router.use(async (_req, _res, next) => {
    if (!(await enabled())) {
      throw new AppError('SERVICE_UNAVAILABLE', { headers: { 'Retry-After': String(PARTNER_DISABLED_RETRY_AFTER_SECONDS) } });
    }
    next();
  });
  mountRoutes(router, module.routes, { allowedAuth: ['integrator'], authenticate: module.authenticate, rateLimit: deps.rateLimit });
  return router;
}
