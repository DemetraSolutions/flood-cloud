import { MCP_OAUTH_SCOPE } from './oauth.constants.ts';
import type { OAuthUrls } from './oauth.urls.ts';

/**
 * The metadata of the protected resource (RFC 9728): the MCP server, the one authorization server that issues its tokens, the way a token is presented and the scope.
 *
 * @param urls The URLs of the server.
 */
export function protectedResourceMetadata(urls: OAuthUrls): Readonly<Record<string, unknown>> {
  return Object.freeze({
    resource: urls.resource,
    authorization_servers: Object.freeze([urls.issuer]),
    scopes_supported: Object.freeze([MCP_OAUTH_SCOPE]),
    bearer_methods_supported: Object.freeze(['header']),
  });
}

/**
 * The metadata of the authorization server (RFC 8414): public clients only (no authentication at the token and revocation endpoints), the authorization code with PKCE `S256` and the rotating refresh token, the dynamic registration of RFC 7591 and the `iss` parameter of RFC 9207 on every authorization
 * response. The documents that describe the client by a URL (client ID metadata documents) are not announced: the server does not take them.
 *
 * @param urls The URLs of the server.
 */
export function authorizationServerMetadata(urls: OAuthUrls): Readonly<Record<string, unknown>> {
  return Object.freeze({
    issuer: urls.issuer,
    authorization_endpoint: urls.authorizationEndpoint,
    token_endpoint: urls.tokenEndpoint,
    registration_endpoint: urls.registrationEndpoint,
    revocation_endpoint: urls.revocationEndpoint,
    scopes_supported: Object.freeze([MCP_OAUTH_SCOPE]),
    response_types_supported: Object.freeze(['code']),
    response_modes_supported: Object.freeze(['query']),
    grant_types_supported: Object.freeze(['authorization_code', 'refresh_token']),
    code_challenge_methods_supported: Object.freeze(['S256']),
    token_endpoint_auth_methods_supported: Object.freeze(['none']),
    revocation_endpoint_auth_methods_supported: Object.freeze(['none']),
    authorization_response_iss_parameter_supported: true,
  });
}

/**
 * The paths the discovery documents are served at, next to the exact ones of `OAUTH_DISCOVERY_PATHS`: when the base URL has a path, the same documents with the path inserted between `/.well-known/<name>` and what follows, as RFC 8414 and RFC 9728 say (a client that derives the URL
 * of the metadata from the issuer or from the resource finds them there).
 *
 * @param urls The URLs of the server.
 * @returns The paths of the metadata of the resource and the paths of the metadata of the authorization server.
 */
export function discoveryPathsOf(urls: OAuthUrls): { readonly resource: readonly string[]; readonly server: readonly string[] } {
  const inserted = urls.basePath !== '';
  return {
    resource: ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', ...(inserted ? [`/.well-known/oauth-protected-resource${urls.basePath}/mcp`] : [])],
    server: ['/.well-known/oauth-authorization-server', ...(inserted ? [`/.well-known/oauth-authorization-server${urls.basePath}`] : [])],
  };
}
