import type { Request, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { safeEqual } from '../../shared/security/compare.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { generateSecret, hashSecret, parseSecret } from '../../shared/security/secrets.ts';
import { checkMcpUser } from '../mcp/mcp.user.ts';
import type { McpUserDeps } from '../mcp/mcp.user.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { OAuthClientsRepository } from './oauth-clients.repository.ts';
import type { OAuthGrant, OAuthGrantsRepository, OAuthTokenHashes } from './oauth-grants.repository.ts';
import { parseScope, OAUTH_ACCESS_TTL_SECONDS, OAUTH_TOKEN_REQUESTS_PER_GRANT } from './oauth.constants.ts';
import { OAuthError } from './oauth.errors.ts';
import type { GrantEvents } from './oauth.grant-events.ts';
import { formParameters, noStore, s256 } from './oauth.http.ts';
import { isAllowedRedirect } from './oauth.redirects.ts';
import type { RedirectPolicy } from './oauth.redirects.ts';

/** Collaborators of {@link createTokenHandler}. */
export interface TokenDeps {
  readonly clients: Pick<OAuthClientsRepository, 'find' | 'markUsed'>;
  readonly grants: Pick<OAuthGrantsRepository, 'findByCodeHash' | 'findByRefreshHash' | 'findById' | 'exchangeCode' | 'rotate'>;
  readonly events: GrantEvents;
  /** The readers of the check of the user (`checkMcpUser`): the same rule the requests to `/mcp` are judged by. */
  readonly user: McpUserDeps & { readonly users: McpUserDeps['users'] & Pick<UsersRepository, 'findAuthRecord'> };
  /** The counters: the requests of one grant. */
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  /** Seconds after a refresh during which a retry of the old refresh token is tolerated as a network race, and is not a theft (`REFRESH_REUSE_GRACE_SECONDS`, the same grace as the sessions of the backoffice). */
  readonly refreshReuseGraceSeconds: number;
  /** The redirect URIs the configuration allows now: a code of a URI no longer allowed is refused. */
  readonly redirects: RedirectPolicy;
  /** The resource the tokens are for. */
  readonly resource: string;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const CODE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/** The body of a successful answer of the token endpoint (RFC 6749 section 5.1). */
export interface TokenResponse {
  readonly access_token: string;
  readonly token_type: 'Bearer';
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
}

/**
 * Builds the handler of `POST /oauth/token` (RFC 6749 sections 3.2 and 4.1.3, 6, with PKCE and RFC 8707), after the router checked the media type (`application/x-www-form-urlencoded`, UTF-8), the size (4 KB) and the limits, and parsed the form. Public clients only: any `Authorization` header and any
 * `client_secret` is `invalid_client`. Every parameter is one string. Every refusal says only the code of RFC 6749 and a fixed sentence, never which check failed beyond it.
 *
 * - `authorization_code`: the code (`fc_mac_…`, 60 seconds, once), the PKCE verifier (43 to 128 unreserved characters, `S256`, constant-time comparison), the `redirect_uri` exactly as presented at the authorization, the `client_id` of the code and, when given, the resource. A code seen twice revokes the grant and every token it issued
 *   (`mcp.oauthCodeReuse`), also when two requests race for it. Then the user is judged again as `/mcp` does (`checkMcpUser`): the policy `mcpTokens` off is `invalid_grant` without revocation, an account that is no longer allowed revokes the grant.
 * - `refresh_token`: the same checks of the user and of the client, the absolute end of the grant, and the rotation (single use; the previous access token stops at once). A refresh token already rotated is `invalid_grant`: within the grace seconds, and only the latest one, without any other effect (a lost response);
 *   later, or an older one, it is a replay and the whole grant is revoked (`mcp.oauthRefreshReuse`).
 *
 * The access token lasts an hour or what is left of the grant if less; the refresh token ends with the grant (at most 30 days from the consent).
 *
 * @param deps Repositories, events, readers of the user, counters, grace and clock.
 * @returns The handler.
 * @throws {OAuthError} Through the router of `/oauth`.
 */
export function createTokenHandler(deps: TokenDeps): (req: Request, res: Response) => Promise<void> {
  const { clients, grants, events, user } = deps;
  /** Issues the tokens: the secrets for the client and the hashes for the database. */
  const issue = (grant: Pick<OAuthGrant, 'expiresAt'>, now: Date): { readonly access: string; readonly refresh: string; readonly hashes: OAuthTokenHashes } => {
    const access = generateSecret('fc_moa_');
    const refresh = generateSecret('fc_mor_');
    const accessExpiresAt = new Date(Math.min(now.getTime() + OAUTH_ACCESS_TTL_SECONDS * 1000, grant.expiresAt.getTime()));
    return { access, refresh, hashes: { accessHash: hashSecret(access), accessExpiresAt, refreshHash: hashSecret(refresh), now } };
  };
  const respond = (issued: ReturnType<typeof issue>, now: Date, grant: Pick<OAuthGrant, 'scope'>): TokenResponse => ({
    access_token: issued.access,
    token_type: 'Bearer',
    expires_in: Math.max(1, Math.floor((issued.hashes.accessExpiresAt.getTime() - now.getTime()) / 1000)),
    refresh_token: issued.refresh,
    // What the user granted, which may be less than what the client asked for (RFC 6749 section 5.1).
    scope: grant.scope,
  });
  /** The user is judged as `/mcp` judges him: an account that is no longer allowed ends the grant, the switch turned off does not (it can be turned on again). */
  const judgeUser = async (grant: OAuthGrant, client: ClientContext): Promise<void> => {
    const { denial } = await checkMcpUser(user, await user.users.findAuthRecord(grant.userId), grant.userId, grant.credentialFingerprint);
    if (denial === 'policyDisabled') {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    if (denial === 'passwordChanged') {
      await events.revokeAllOfUserOf(grant, client);
    } else if (denial !== null) {
      await events.revoke(grant, denial, client);
    }
    if (denial !== null) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
  };
  /** The optional `scope` and `resource` of a request: a scope must be a valid one (the answer says what the grant holds, which may be less), the resource the one of the grant. */
  const checkTargets = (parameters: Readonly<Record<string, string>>, grant: Pick<OAuthGrant, 'resource'>): void => {
    if (parameters['scope'] !== undefined && parseScope(parameters['scope']) === null) {
      throw new OAuthError('invalid_scope', 'The scope is not valid');
    }
    if (parameters['resource'] !== undefined && parameters['resource'] !== grant.resource) {
      throw new OAuthError('invalid_target', 'The resource is not valid');
    }
  };
  /** Counts a request of a grant: a runaway client is refused before it costs a check of the user. */
  const limitGrant = async (grant: OAuthGrant): Promise<void> => {
    if (!(await deps.rateLimiter.consume('oauth-token:grant', grant.id.toHexString(), OAUTH_TOKEN_REQUESTS_PER_GRANT)).allowed) {
      throw new OAuthError('temporarily_unavailable', 'Too many requests');
    }
  };
  const authorizationCode = async (parameters: Readonly<Record<string, string>>, clientId: string, now: Date, client: ClientContext): Promise<TokenResponse> => {
    const code = parseSecret(parameters['code'], 'fc_mac_');
    const verifier = parameters['code_verifier'];
    if (parameters['code'] === undefined || verifier === undefined || parameters['redirect_uri'] === undefined || !CODE_VERIFIER.test(verifier)) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    if ((await clients.find(clientId, now)) === null) {
      throw new OAuthError('invalid_client', 'The client is not known');
    }
    const grant = code === null ? null : await grants.findByCodeHash(hashSecret(code));
    if (grant === null || grant.clientId !== clientId) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    await limitGrant(grant);
    /** A code that was already exchanged is a replay: the grant and every token it issued go. */
    const replayed = async (): Promise<never> => {
      await events.revokeForReuse(grant, 'mcp.oauthCodeReuse', client);
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    };
    if (grant.codeUsedAt !== null) {
      return replayed();
    }
    if (grant.revokedAt !== null || grant.expiresAt.getTime() <= now.getTime()) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    if (grant.codeExpiresAt.getTime() <= now.getTime()) {
      // A consent nobody completed: it no longer holds one of the ten places of the user.
      await events.revoke(grant, 'codeExpired', client);
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    if (parameters['redirect_uri'] !== grant.redirectUri || !isAllowedRedirect(grant.redirectUri, deps.redirects)) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    checkTargets(parameters, grant);
    if (!safeEqual(s256(verifier), grant.codeChallenge)) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    await judgeUser(grant, client);
    const issued = issue(grant, now);
    const exchanged = await grants.exchangeCode(grant.id, hashSecret(code!), issued.hashes);
    if (exchanged === null) {
      // The code was not exchangeable any more: it is a replay only if another request used it; one that expired or was revoked in between is a plain refusal.
      if ((await grants.findById(grant.id))?.codeUsedAt != null) {
        return replayed();
      }
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    await clients.markUsed(clientId, now);
    return respond(issued, now, grant);
  };
  const refreshToken = async (parameters: Readonly<Record<string, string>>, clientId: string, now: Date, client: ClientContext): Promise<TokenResponse> => {
    if (parameters['refresh_token'] === undefined) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    const presented = parseSecret(parameters['refresh_token'], 'fc_mor_');
    if ((await clients.find(clientId, now)) === null) {
      throw new OAuthError('invalid_client', 'The client is not known');
    }
    const found = presented === null ? null : await grants.findByRefreshHash(hashSecret(presented));
    if (found === null || found.grant.clientId !== clientId) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    const { grant } = found;
    await limitGrant(grant);
    if (found.kind === 'rotated') {
      const rotatedAt = grant.rotatedAt?.getTime();
      const tolerated = found.latest && rotatedAt !== undefined && now.getTime() - rotatedAt < deps.refreshReuseGraceSeconds * 1000;
      if (!tolerated) {
        await events.revokeForReuse(grant, 'mcp.oauthRefreshReuse', client);
      }
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    if (grant.revokedAt !== null || grant.expiresAt.getTime() <= now.getTime()) {
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    checkTargets(parameters, grant);
    await judgeUser(grant, client);
    const issued = issue(grant, now);
    if ((await grants.rotate(grant.id, hashSecret(presented!), issued.hashes)) === null) {
      // Another request rotated it first: this one holds a token that was just spent.
      throw new OAuthError('invalid_grant', 'The grant is not valid');
    }
    await clients.markUsed(clientId, now);
    return respond(issued, now, grant);
  };
  return async (req, res) => {
    noStore(res);
    const parameters = formParameters(req);
    const clientId = parameters['client_id'];
    if (req.get('authorization') !== undefined || parameters['client_secret'] !== undefined) {
      throw new OAuthError('invalid_client', 'Client authentication is not supported: the clients are public');
    }
    if (clientId === undefined || clientId === '') {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    const grantType = parameters['grant_type'];
    if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
      throw new OAuthError(grantType === undefined ? 'invalid_request' : 'unsupported_grant_type', 'The grant type is not supported');
    }
    const now = new Date(deps.now());
    const client = clientContextOf(req, res);
    res.json(await (grantType === 'authorization_code' ? authorizationCode(parameters, clientId, now, client) : refreshToken(parameters, clientId, now, client)));
  };
}
