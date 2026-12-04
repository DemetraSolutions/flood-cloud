import type { RequestHandler } from 'express';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import { generateSecret, hashSecret } from '../../shared/security/secrets.ts';
import { MCP_OAUTH_SCOPE, parseScope, OAUTH_MAX_CLIENT_ID_LENGTH, OAUTH_MAX_REDIRECT_URI_LENGTH, OAUTH_MAX_STATE_LENGTH, OAUTH_REQUEST_TTL_SECONDS } from './oauth.constants.ts';
import { OAuthError } from './oauth.errors.ts';
import type { OAuthErrorCode } from './oauth.errors.ts';
import { noStore } from './oauth.http.ts';
import type { OAuthClientsRepository } from './oauth-clients.repository.ts';
import type { OAuthRequestsRepository } from './oauth-requests.repository.ts';
import { isRegisteredRedirect } from './oauth.redirects.ts';
import type { RedirectPolicy } from './oauth.redirects.ts';

/** Collaborators of {@link createAuthorizeHandler}. */
export interface AuthorizeDeps {
  readonly clients: Pick<OAuthClientsRepository, 'find'>;
  /** The security policy: `mcpTokens` must be `enabled`, else a valid request is answered `access_denied` and nothing is stored. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly requests: Pick<OAuthRequestsRepository, 'create'>;
  readonly redirects: RedirectPolicy;
  /** The issuer: carried by every redirect, with the code and with an error (RFC 9207). */
  readonly issuer: string;
  /** The resource the tokens are for: the only one a request may name. */
  readonly resource: string;
  /** The origin of the backoffice: the consent page is `<it>/oauth/consent?request=<id>`. */
  readonly backofficeUrl: string;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const PRINTABLE_ASCII = /^[ -~]*$/;
const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The query of the request as a map of single values: a parameter given twice is an error (never "the first" or "the last"), whatever its name.
 *
 * @returns The map, or `null` when a name is repeated.
 */
function singleValues(search: URLSearchParams): Map<string, string> | null {
  const values = new Map<string, string>();
  for (const [name, value] of search) {
    if (values.has(name)) {
      return null;
    }
    values.set(name, value);
  }
  return values;
}

/**
 * Builds the handler of `GET /oauth/authorize` (RFC 6749 section 4.1, with PKCE, RFC 8707 and RFC 9207). It **does not authenticate**: it validates the request and sends the browser to the consent page of the backoffice (`<origin>/oauth/consent#request=<id>`, the id in the fragment) with the opaque id of the request, stored on the server for ten minutes
 * (only its hash). The request is judged in two stages:
 *
 * 0. While the security policy `mcpTokens` is off a request that passed the checks of the first stage is answered `access_denied` (a redirect with `iss`) and nothing is stored.
 * 1. Before the client and the redirect URI are known good, nothing is trusted: any problem (a repeated parameter, an unknown client, a redirect URI that is not exactly one of the client's, or one the configuration no longer allows) is a `400` answered to the browser, never a redirect.
 * 2. After that every problem is a redirect to the redirect URI with `error`, `state` (when the client sent a good one) and `iss`: `request` and `request_uri` (not supported), `response_type` other than `code`, a bad `state`, a `code_challenge_method` that is not given or is not `S256`, a `code_challenge` that is not 43 base64url characters,
 *    a scope that is not `mcp:stats`, alone or with `mcp:customer-trends` (`invalid_scope`) and a resource other than the MCP server's (`invalid_target`). `prompt` and every unknown parameter are ignored: the consent is asked every time.
 *
 * @param deps Repositories, redirect policy, issuer, resource, the origin of the backoffice and the clock.
 * @returns The handler: `302` to the consent page, or to the redirect URI with an error.
 * @throws {OAuthError} `invalid_request` (`400`) before the redirect URI is known good.
 */
export function createAuthorizeHandler(deps: AuthorizeDeps): RequestHandler {
  const redirect = (res: Parameters<RequestHandler>[1], target: string): void => {
    res.status(302).set('Location', target).end();
  };
  return async (req, res) => {
    noStore(res);
    const query = singleValues(new URL(req.originalUrl, 'http://local').searchParams);
    const clientId = query?.get('client_id');
    const redirectUri = query?.get('redirect_uri');
    if (query === null || clientId === undefined || clientId === '' || clientId.length > OAUTH_MAX_CLIENT_ID_LENGTH || redirectUri === undefined || redirectUri.length > OAUTH_MAX_REDIRECT_URI_LENGTH) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    const now = new Date(deps.now());
    const client = await deps.clients.find(clientId, now);
    if (client === null || !isRegisteredRedirect(client.redirectUris, redirectUri, deps.redirects)) {
      throw new OAuthError('invalid_request', 'The client or the redirect URI is not valid');
    }
    /** The redirect that answers a refusal to the client: the error, the `state` when it is good, and the issuer. */
    const refuse = (code: OAuthErrorCode, state: string | undefined): void => {
      const target = new URL(redirectUri);
      target.searchParams.set('error', code);
      if (state !== undefined) {
        target.searchParams.set('state', state);
      }
      target.searchParams.set('iss', deps.issuer);
      redirect(res, target.toString());
    };
    const rawState = query.get('state');
    const state = rawState !== undefined && rawState.length <= OAUTH_MAX_STATE_LENGTH && PRINTABLE_ASCII.test(rawState) ? rawState : undefined;
    if ((await deps.policy.get()).mcpTokens !== 'enabled') {
      return refuse('access_denied', state);
    }
    if (query.has('request')) {
      return refuse('request_not_supported', state);
    }
    if (query.has('request_uri')) {
      return refuse('request_uri_not_supported', state);
    }
    if (query.get('response_type') !== 'code') {
      return refuse('unsupported_response_type', state);
    }
    const challenge = query.get('code_challenge');
    if (rawState !== undefined && state === undefined) {
      return refuse('invalid_request', undefined);
    }
    if (query.get('code_challenge_method') !== 'S256' || challenge === undefined || !CODE_CHALLENGE.test(challenge)) {
      return refuse('invalid_request', state);
    }
    const asked = query.get('scope');
    const scope = asked === undefined ? MCP_OAUTH_SCOPE : parseScope(asked);
    if (scope === null) {
      return refuse('invalid_scope', state);
    }
    const resource = query.get('resource');
    if (resource !== undefined && resource !== deps.resource) {
      return refuse('invalid_target', state);
    }
    const id = generateSecret('fc_mrq_');
    await deps.requests.create({
      idHash: hashSecret(id),
      clientId: client.clientId,
      redirectUri,
      state: state ?? null,
      codeChallenge: challenge,
      scope,
      resource: deps.resource,
      createdAt: now,
      expiresAt: new Date(now.getTime() + OAUTH_REQUEST_TTL_SECONDS * 1000),
    });
    // The identifier travels in the fragment: it never reaches a server log, a proxy or a `Referer`.
    const consent = new URL('/oauth/consent', deps.backofficeUrl);
    consent.hash = `request=${id}`;
    return redirect(res, consent.toString());
  };
}
