import type { Config } from '../../config.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import type { AuthenticateMcpOAuthDeps } from '../mcp/mcp.authenticate.ts';
import { mcpChallenge } from '../mcp/mcp.authenticate.ts';
import type { McpUserDeps } from '../mcp/mcp.user.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { McpCredentialsRevoker } from './mcp-credentials.ts';
import { createOAuthConsentController } from './oauth-consent.controller.ts';
import { createOAuthConsentRoutes } from './oauth-consent.routes.ts';
import { createOAuthConsentService } from './oauth-consent.service.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { OAuthClientsRepository } from './oauth-clients.repository.ts';
import type { OAuthGrantsRepository } from './oauth-grants.repository.ts';
import type { OAuthRequestsRepository } from './oauth-requests.repository.ts';
import { createAuthorizeHandler } from './oauth.authorize.ts';
import { createGrantEvents } from './oauth.grant-events.ts';
import { createRegisterHandler } from './oauth.register.ts';
import { createRevokeHandler } from './oauth.revoke.ts';
import type { OAuthModule } from './oauth.router.ts';
import { createTokenHandler } from './oauth.token.ts';
import { oauthUrlsOf } from './oauth.urls.ts';

/** Collaborators of {@link createMcpOAuth}. */
export interface McpOAuthDeps {
  /** The configuration; `mcpOAuth` must not be `null` (the caller builds the module only when OAuth is configured). */
  readonly config: Pick<Config, 'apiPublicBaseUrl' | 'refreshReuseGraceSeconds' | 'legacyPasswordPepper'> & { readonly mcpOAuth: NonNullable<Config['mcpOAuth']> };
  readonly clients: OAuthClientsRepository;
  readonly requests: OAuthRequestsRepository;
  readonly grants: OAuthGrantsRepository;
  readonly sessions: Pick<SessionsRepository, 'findById'>;
  /** The one revoker of every MCP credential. */
  readonly revoker: McpCredentialsRevoker;
  readonly users: Pick<UsersRepository, 'findAuthRecord' | 'findLegacyPasswordHash' | 'findLoginRecordById'>;
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  readonly groups: McpUserDeps['groups'];
  readonly scope: McpUserDeps['scope'];
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly activityLog: ActivityLog;
  readonly rateLimiter: RateLimiter;
  readonly rules: Pick<RateLimitRules, 'oauthConsentPerUser' | 'mcpTokenPasswordPerUser'>;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The OAuth server of the MCP surface, ready to be mounted. */
export interface McpOAuth {
  /** The endpoints for `createApp` (it builds their routers with the counters of the application). */
  readonly oauth: OAuthModule;
  /** The routes of the consent, for `/v1`. */
  readonly routes: RouteDefinition[];
  /** What `/mcp` needs to accept the access tokens. */
  readonly authenticate: AuthenticateMcpOAuthDeps;
  /** The `WWW-Authenticate` of a `401` of `/mcp` once a credential was presented (with the metadata of the resource). */
  readonly challenge: string;
}

/**
 * Wires the OAuth 2.1 server of the MCP surface (step ST13): dynamic registration, authorization (to the consent page of the backoffice), token, revocation, the consent API of the page and what `/mcp` needs to accept the access tokens. Every URL is derived from `API_PUBLIC_BASE_URL`; the issuer is
 * that URL, character by character.
 *
 * @param deps Repositories, readers of the user, policy, activity log, counters, configuration and clock.
 */
export function createMcpOAuth(deps: McpOAuthDeps): McpOAuth {
  const { config, clients, requests, grants } = deps;
  const urls = oauthUrlsOf(config.apiPublicBaseUrl);
  const events = createGrantEvents({ grants, revoker: deps.revoker, users: deps.users, activityLog: deps.activityLog, now: deps.now });
  const redirects = { redirectUris: config.mcpOAuth.redirectUris, loopback: config.mcpOAuth.loopback, loopbackPaths: config.mcpOAuth.loopbackPaths };
  const consent = createOAuthConsentService({ config, requests, clients, grants, sessions: deps.sessions, redirects, users: deps.users, credentials: deps.credentials, policy: deps.policy, activityLog: deps.activityLog, issuer: urls.issuer, now: deps.now });
  return {
    oauth: {
      urls,
      register: createRegisterHandler({ clients, redirects, policy: deps.policy, activityLog: deps.activityLog, now: deps.now }),
      authorize: createAuthorizeHandler({ clients, policy: deps.policy, requests, redirects, issuer: urls.issuer, resource: urls.resource, backofficeUrl: config.mcpOAuth.backofficeUrl, now: deps.now }),
      token: createTokenHandler({
        clients,
        grants,
        events,
        user: { users: deps.users, credentials: deps.credentials, groups: deps.groups, scope: deps.scope, policy: deps.policy, logger: deps.logger },
        rateLimiter: deps.rateLimiter,
        refreshReuseGraceSeconds: config.refreshReuseGraceSeconds,
        redirects,
        resource: urls.resource,
        now: deps.now,
      }),
      revoke: createRevokeHandler({ grants, events }),
    },
    routes: createOAuthConsentRoutes(createOAuthConsentController(consent), deps.rules),
    authenticate: {
      grants,
      touch: async (grant, at) => {
        await grants.touch(grant.id, at);
        await clients.markUsed(grant.clientId, at);
      },
      resource: urls.resource,
      metadataUrl: urls.resourceMetadata,
    },
    challenge: mcpChallenge(urls.resourceMetadata),
  };
}
