/**
 * Mount paths of the HTTP surfaces of the application: the single source of the prefixes that
 * `createApp` mounts.
 *
 * The public exposure on GKE is declared separately, in `backend/k8s/httproute.yaml`, which must
 * list exactly the prefixes of {@link API_PREFIXES} (and never {@link HEALTH_PREFIX}): a unit test
 * compares the two, so a new surface cannot be mounted without being exposed, or exposed without
 * being mounted.
 * @module
 */

/**
 * Prefixes of the API surfaces reachable from the internet through the load balancer:
 * the backoffice surface (also used by the server of a point of sale), the public API, the MCP server of the statistics and its OAuth authorization server.
 */
export const API_PREFIXES = Object.freeze({
  /** Backoffice surface, `/v1`. */
  backoffice: '/v1',
  /** Public API of the groups, `/public/v1`. */
  public: '/public/v1',
  /** MCP server of the statistics (Streamable HTTP, personal `fc_mcp_` tokens), `/mcp`: outside `/v1` on purpose, with a chain of its own. */
  mcp: '/mcp',
  /** OAuth 2.1 authorization server of the MCP surface (dynamic registration, authorization, token, revocation), `/oauth`: outside `/v1` on purpose, no CORS, no cookie. */
  oauth: '/oauth',
  /** Partner API of the platform integrators (client assertions and DPoP-bound `fc_iat_` tokens), `/partner/v1`: outside `/v1` and `/public/v1` on purpose, no CORS, no cookie. */
  partner: '/partner/v1',
} as const);

/**
 * The exact paths of the discovery documents of the OAuth server (RFC 9728 and RFC 8414) the load balancer exposes next to the prefixes of {@link API_PREFIXES}, and nothing else of `/.well-known`:
 * the metadata of the protected resource (`/mcp`, with and without the path of the resource) and the metadata of the authorization server. `backend/k8s/httproute.yaml` must list exactly these as `Exact` matches.
 */
export const OAUTH_DISCOVERY_PATHS = Object.freeze(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server'] as const);

/**
 * Prefix of the liveness and readiness probes. Internal only: the orchestrator and the load
 * balancer health check reach the pods directly, and the public route must never expose it.
 */
export const HEALTH_PREFIX = '/health';
