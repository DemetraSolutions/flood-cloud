/** Maps every error code of `doc/API-Guidelines.md` §5 to its HTTP status. */
export const ERROR_STATUS = {
  BAD_REQUEST: 400,
  MALFORMED_JSON: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  TOKEN_EXPIRED: 401,
  INVALID_DPOP_PROOF: 401,
  CLOCK_SKEW: 401,
  FORBIDDEN: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  FEATURE_DISABLED: 403,
  STORE_DISABLED: 403,
  OPERATOR_NOT_ALLOWED: 403,
  BROWSER_REQUIRED: 403,
  /** The PIN of the UM modality of the statistics is wrong, or the user has none (the same answer for both). */
  UM_PIN_INVALID: 403,
  /** The request asks for the sales that are not fiscal (`sType`) and the session has no active UM elevation (never granted, expired, or granted to another session). */
  UM_REQUIRED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  /** The `Accept` header of a request to the MCP server takes none of the types it answers with. */
  NOT_ACCEPTABLE: 406,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  VALIDATION_ERROR: 422,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  INTERNAL_ERROR: 500,
  /** An external provider failed (unreachable, timed out, rate limited us or answered in an unexpected form); the response says nothing of why. */
  PROVIDER_ERROR: 502,
  SERVICE_UNAVAILABLE: 503,
  /** The pepper of the fLite password hashes is not configured on this server: an fLite account cannot be created and its password cannot be changed (everything else of the fLite accounts works). */
  FLITE_PASSWORD_UNAVAILABLE: 503,
  /** The statistics service is not configured, or the data of the group are not reachable by it right now. */
  STATS_UNAVAILABLE: 503,
  /** The query is too heavy for the statistics service: ask for a shorter period or fewer places. */
  STATS_TOO_HEAVY: 503,
  /** The statistics service is busy: retry shortly. */
  BUSY: 503,
  /** The statistics service did not answer in time. */
  STATS_TIMEOUT: 504,
} as const;

/** A machine-readable error code exposed in the `error.code` field. */
export type ErrorCode = keyof typeof ERROR_STATUS;

/** Generic client-safe message used when no specific one is provided. */
export const DEFAULT_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  BAD_REQUEST: 'Bad request',
  MALFORMED_JSON: 'Malformed JSON',
  UNAUTHENTICATED: 'Authentication required',
  INVALID_CREDENTIALS: 'Invalid credentials',
  TOKEN_EXPIRED: 'Token expired',
  INVALID_DPOP_PROOF: 'Invalid proof of possession',
  CLOCK_SKEW: 'Clock skew too large',
  FORBIDDEN: 'Forbidden',
  PASSWORD_CHANGE_REQUIRED: 'Password change required',
  FEATURE_DISABLED: 'Feature not enabled for this group',
  STORE_DISABLED: 'Store not operational',
  OPERATOR_NOT_ALLOWED: 'Operator not allowed',
  BROWSER_REQUIRED: 'A browser is required',
  UM_PIN_INVALID: 'PIN not valid',
  UM_REQUIRED: 'UM modality required',
  NOT_FOUND: 'Not found',
  METHOD_NOT_ALLOWED: 'Method not allowed',
  NOT_ACCEPTABLE: 'Not acceptable',
  CONFLICT: 'Conflict',
  PRECONDITION_FAILED: 'Precondition failed',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  VALIDATION_ERROR: 'Invalid request',
  RATE_LIMITED: 'Too many requests',
  QUOTA_EXCEEDED: 'Quota exceeded',
  INTERNAL_ERROR: 'Internal server error',
  PROVIDER_ERROR: 'The provider could not complete the request',
  SERVICE_UNAVAILABLE: 'Service unavailable',
  FLITE_PASSWORD_UNAVAILABLE: 'The password of an fLite account cannot be set on this server',
  STATS_UNAVAILABLE: 'The statistics are not available',
  STATS_TOO_HEAVY: 'The request is too heavy: reduce the period or the number of places',
  BUSY: 'The service is busy, retry shortly',
  STATS_TIMEOUT: 'The statistics took too long',
};

/** Per-field validation detail of a `VALIDATION_ERROR`. */
export interface ErrorDetail {
  readonly field: string;
  readonly issue: string;
  /** What the detail is about, for the few errors that say it (a `referenced` conflict names the card that still uses the item): short texts, never personal data, `null` where there is none. */
  readonly meta?: Readonly<Record<string, string | null>>;
}

/** Optional parts of an {@link AppError}. */
export interface AppErrorOptions {
  /** Client-safe message; defaults to the generic message of the code. */
  readonly message?: string;
  /** Per-field details, exposed in `error.details`. */
  readonly details?: readonly ErrorDetail[];
  /** Extra response headers, for example `Allow` or `Retry-After`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Expected, client-facing error. Thrown anywhere in the request pipeline and
 * rendered by the central error handler with the standard envelope.
 *
 * @example
 * throw new AppError('NOT_FOUND');
 * throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': '30' } });
 */
export class AppError extends Error {
  /** Machine-readable code. */
  readonly code: ErrorCode;
  /** HTTP status derived from the code. */
  readonly status: number;
  /** Per-field details, if any. */
  readonly details: readonly ErrorDetail[] | undefined;
  /** Extra response headers. */
  readonly headers: Readonly<Record<string, string>>;

  /**
   * @param code Error code; its status comes from {@link ERROR_STATUS}.
   * @param options Optional message, details and headers.
   */
  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? DEFAULT_MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = options.details;
    this.headers = options.headers ?? {};
  }
}
