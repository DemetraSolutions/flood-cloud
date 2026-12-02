/** The only scope of the OAuth server: read access to the statistics through the MCP server. */
export const MCP_OAUTH_SCOPE = 'mcp:stats';

/** Lifetime of an access token, in seconds (never longer than what is left of its grant). */
export const OAUTH_ACCESS_TTL_SECONDS = 3600;

/** Days a grant lasts from the consent of the user: the absolute end of the access and of the refresh tokens, whatever their use. */
export const OAUTH_GRANT_TTL_DAYS = 30;

/** Lifetime of an authorization code, in seconds. */
export const OAUTH_CODE_TTL_SECONDS = 60;

/** Lifetime of an authorization request waiting for the consent of the user, in seconds. */
export const OAUTH_REQUEST_TTL_SECONDS = 600;

/** Hours a dynamically registered client is kept when no authorization request names it. */
export const OAUTH_CLIENT_UNUSED_TTL_HOURS = 24;

/** Days a client is kept after its last use (a live grant renews it). */
export const OAUTH_CLIENT_IDLE_TTL_DAYS = 90;

/** Body limit of the dynamic registration (JSON). */
export const OAUTH_REGISTRATION_BODY_LIMIT = '8kb';

/** Body limit, in bytes, of the token and revocation endpoints (a form). */
export const OAUTH_FORM_BODY_LIMIT_BYTES = 4096;

/** Most parameters a form of the token or revocation endpoint may carry. */
export const OAUTH_FORM_PARAMETER_LIMIT = 20;

/** Most redirect URIs a client may register. */
export const OAUTH_MAX_REDIRECT_URIS = 3;

/** Longest redirect URI, in UTF-16 units. */
export const OAUTH_MAX_REDIRECT_URI_LENGTH = 2048;

/** Longest client name kept, in UTF-16 units. */
export const OAUTH_MAX_CLIENT_NAME_LENGTH = 100;

/** Name given to a client that declared none (or only hidden characters). */
export const OAUTH_DEFAULT_CLIENT_NAME = 'Unnamed application';

/** Longest `state` an authorization request may carry. */
export const OAUTH_MAX_STATE_LENGTH = 512;

/** Longest `client_id` a request may carry. */
export const OAUTH_MAX_CLIENT_ID_LENGTH = 200;

/** Reasons an access token of an existing grant is refused, most `mcp.oauthGrantRejected` events an hour per grant. */
export const OAUTH_REJECTION_EVENTS_PER_HOUR = 10;

/** Most refresh requests of one grant a minute. */
export const OAUTH_TOKEN_REQUESTS_PER_GRANT = 30;
