import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import type { OAuthConsentController } from './oauth-consent.controller.ts';
import { OAUTH_CONSENT_BODY_LIMIT, consentBody } from './oauth-consent.schemas.ts';

/**
 * The routes of the consent of a connection of an app to the MCP server, on `/v1` (so with the proof of possession of the session and the check on the requests that do not look like a browser's, like every user route):
 *
 * - `GET /oauth/consent/{request}` gives the page what to show (`stats:read`, group administrator only, policy `mcpTokens` enabled): the declared name of the client, where the answer goes, the scope and the duration. The identifier is the one of the address of the page, never a query parameter, and it is masked in the access log.
 * - `POST /oauth/consent/{request}` approves (with the password asked again) or refuses (`stats:read`, same conditions): the answer is the URL the browser goes to. Rate limited per user before the body is read: the login threshold on the attempts (the counter of the creation of a personal token) and
 *   twenty decisions an hour.
 *
 * No `Idempotency-Key`: a decision is never repeated for the client (the request is single use). Not open to a store key.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createOAuthConsentRoutes(controller: OAuthConsentController, rules: Pick<RateLimitRules, 'oauthConsentPerUser' | 'mcpTokenPasswordPerUser'>): RouteDefinition[] {
  return [
    defineRoute({ method: 'GET', path: '/oauth/consent/:request', auth: { kind: 'user', permission: 'stats:read' }, handler: controller.describe }),
    defineRoute({
      method: 'POST',
      path: '/oauth/consent/:request',
      auth: { kind: 'user', permission: 'stats:read' },
      bodyLimit: OAUTH_CONSENT_BODY_LIMIT,
      rateLimit: [rules.oauthConsentPerUser, rules.mcpTokenPasswordPerUser],
      middleware: [validateBody(consentBody)],
      handler: controller.decide,
    }),
  ];
}
