import { randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { OAUTH_MAX_REDIRECT_URI_LENGTH, OAUTH_MAX_REDIRECT_URIS, MCP_OAUTH_SCOPE, parseScope } from './oauth.constants.ts';
import { OAuthError } from './oauth.errors.ts';
import { cleanClientName, noStore } from './oauth.http.ts';
import type { OAuthClientsRepository } from './oauth-clients.repository.ts';
import { describeRedirect, isAllowedRedirect } from './oauth.redirects.ts';
import type { RedirectPolicy } from './oauth.redirects.ts';

/** Collaborators of {@link createRegisterHandler}. */
export interface RegisterDeps {
  readonly clients: Pick<OAuthClientsRepository, 'create'>;
  readonly redirects: RedirectPolicy;
  /** The security policy: `mcpTokens` must be `enabled` (the one switch of the MCP access), else nothing is registered. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const GRANT_TYPES = ['authorization_code', 'refresh_token'] as const;
const RESPONSE_TYPES = ['code'] as const;

/** Reads a metadata field that must be a non-empty array of strings drawn from an allowed set; `undefined` when the field is absent. */
function subsetOf(value: unknown, allowed: readonly string[], field: string): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > allowed.length || value.some((item) => typeof item !== 'string' || !allowed.includes(item))) {
    throw new OAuthError('invalid_client_metadata', `${field} is not supported`);
  }
  return [...new Set(value as string[])];
}

/**
 * Builds the handler of the dynamic client registration (RFC 7591), after the JSON body was parsed (8 KB at most). Only the clients Claude is: public clients (`token_endpoint_auth_method` is `none` or absent, never a secret), with
 * redirect URIs that the configuration allows (the exact HTTPS URIs of claude.ai, and the loopback URIs of the programs on the computer of the user when it is on), at most three of them. Everything else of the metadata is **discarded**, not rejected, and never stored or
 * returned; the declared `client_name` is cleaned and only ever shown as a declared name. The client id is 192 random bits; no secret and no registration access token exist.
 *
 * @param deps Repository, redirect policy, activity log and clock.
 * @returns The handler: `201` with the metadata of the client.
 * @throws {OAuthError} `temporarily_unavailable` (`503`, nothing written) while the security policy `mcpTokens` is off; `invalid_client_metadata` or `invalid_redirect_uri` (`400`), through the router of `/oauth`.
 */
export function createRegisterHandler(deps: RegisterDeps): RequestHandler {
  return async (req, res) => {
    if ((await deps.policy.get()).mcpTokens !== 'enabled') {
      // The switch is off: no client is stored, so an anonymous caller cannot fill the collection of a feature nobody may use.
      throw new OAuthError('temporarily_unavailable', 'The service is not available', 503);
    }
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new OAuthError('invalid_client_metadata', 'The body must be a JSON object');
    }
    const metadata = body as Record<string, unknown>;
    const method = metadata['token_endpoint_auth_method'];
    if (method !== undefined && method !== 'none') {
      throw new OAuthError('invalid_client_metadata', 'Only public clients are supported (token_endpoint_auth_method none)');
    }
    const grantTypes = subsetOf(metadata['grant_types'], GRANT_TYPES, 'grant_types') ?? [...GRANT_TYPES];
    const responseTypes = subsetOf(metadata['response_types'], RESPONSE_TYPES, 'response_types') ?? [...RESPONSE_TYPES];
    const declared = metadata['scope'];
    const scope = declared === undefined ? MCP_OAUTH_SCOPE : typeof declared === 'string' ? parseScope(declared) : null;
    if (scope === null) {
      throw new OAuthError('invalid_client_metadata', 'scope is not supported');
    }
    const requested = metadata['redirect_uris'];
    if (!Array.isArray(requested) || requested.length === 0 || requested.length > OAUTH_MAX_REDIRECT_URIS) {
      throw new OAuthError('invalid_redirect_uri', `redirect_uris must list from 1 to ${String(OAUTH_MAX_REDIRECT_URIS)} URIs`);
    }
    if (requested.some((uri) => typeof uri !== 'string' || uri.length > OAUTH_MAX_REDIRECT_URI_LENGTH || !isAllowedRedirect(uri, deps.redirects))) {
      throw new OAuthError('invalid_redirect_uri', 'A redirect URI is not allowed');
    }
    const redirectUris = [...new Set(requested as string[])];
    const clientName = cleanClientName(metadata['client_name']);
    const createdAt = new Date(deps.now());
    const clientId = randomBytes(24).toString('base64url');
    await deps.clients.create({ clientId, clientName, redirectUris, createdAt });
    const client = clientContextOf(req, res);
    await deps.activityLog.record({
      category: 'security',
      action: 'mcp.oauthClientRegistered',
      outcome: 'success',
      actor: { kind: 'anonymous' },
      resource: { type: 'mcpOAuthClient', id: clientId },
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
      metadata: { clientName, redirectHost: describeRedirect(redirectUris[0]!).host },
    });
    noStore(res);
    res.status(201).json({
      client_id: clientId,
      client_id_issued_at: Math.floor(createdAt.getTime() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: grantTypes,
      response_types: responseTypes,
      scope,
    });
  };
}
