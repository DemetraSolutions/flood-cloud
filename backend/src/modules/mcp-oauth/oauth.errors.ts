/** The error codes of RFC 6749 (and RFC 8707 `invalid_target`, RFC 7591, RFC 9449 `invalid_dpop_proof`, RFC 9207 context) the OAuth server answers with. */
export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unauthorized_client'
  | 'unsupported_grant_type'
  | 'unsupported_response_type'
  | 'invalid_scope'
  | 'invalid_target'
  | 'access_denied'
  | 'request_not_supported'
  | 'request_uri_not_supported'
  | 'invalid_redirect_uri'
  | 'invalid_client_metadata'
  | 'temporarily_unavailable'
  | 'invalid_dpop_proof';

/** HTTP status of each error code. */
const STATUS: Readonly<Record<OAuthErrorCode, number>> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unauthorized_client: 400,
  unsupported_grant_type: 400,
  unsupported_response_type: 400,
  invalid_scope: 400,
  invalid_target: 400,
  access_denied: 400,
  request_not_supported: 400,
  request_uri_not_supported: 400,
  invalid_redirect_uri: 400,
  invalid_client_metadata: 400,
  temporarily_unavailable: 429,
  invalid_dpop_proof: 400,
};

/**
 * An error of the OAuth endpoints: the `error` code of RFC 6749 and a fixed description that says nothing of which check failed (never a token, a hash, an id of the database or a name of a field of it). The router of `/oauth` answers it as
 * `{ "error": code, "error_description": text }`.
 */
export class OAuthError extends Error {
  /** The code of RFC 6749. */
  readonly oauthCode: OAuthErrorCode;
  /** The HTTP status of the answer. */
  readonly status: number;

  /**
   * @param code The error code; its status comes from the table of the codes.
   * @param description The fixed, client-safe description.
   * @param status Overrides the status of the code (`503` for a server that is switched off).
   */
  constructor(code: OAuthErrorCode, description: string, status?: number) {
    super(description);
    this.name = 'OAuthError';
    this.oauthCode = code;
    this.status = status ?? STATUS[code];
  }
}
