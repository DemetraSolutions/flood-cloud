import { API_PREFIXES } from '../../shared/http/surfaces.ts';

/** The public URLs of the OAuth server and of the MCP resource, all derived from `API_PUBLIC_BASE_URL` and nothing else: never rebuilt from `Host` or `X-Forwarded-*`. */
export interface OAuthUrls {
  /** The issuer (RFC 8414, RFC 9207): the public base URL of the API, without trailing slash, character by character the one the discovery documents and the redirects carry. */
  readonly issuer: string;
  /** The protected resource (RFC 8707, RFC 9728): `<base>/mcp`. */
  readonly resource: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  readonly revocationEndpoint: string;
  /** The URL of the metadata of the protected resource, announced in the `WWW-Authenticate` of `/mcp`. */
  readonly resourceMetadata: string;
  /** The path of the base URL (`''` when it has none): the paths of the discovery documents with the path inserted (RFC 8414 section 3.1, RFC 9728 section 3.1) are served as well. */
  readonly basePath: string;
}

/**
 * Builds the URLs of the OAuth server.
 *
 * @param base `API_PUBLIC_BASE_URL`, normalized (no trailing slash).
 * @returns The URLs.
 */
export function oauthUrlsOf(base: string): OAuthUrls {
  return {
    issuer: base,
    resource: `${base}${API_PREFIXES.mcp}`,
    authorizationEndpoint: `${base}${API_PREFIXES.oauth}/authorize`,
    tokenEndpoint: `${base}${API_PREFIXES.oauth}/token`,
    registrationEndpoint: `${base}${API_PREFIXES.oauth}/register`,
    revocationEndpoint: `${base}${API_PREFIXES.oauth}/revoke`,
    resourceMetadata: `${base}/.well-known/oauth-protected-resource${API_PREFIXES.mcp}`,
    basePath: new URL(base).pathname.replace(/\/+$/, ''),
  };
}
