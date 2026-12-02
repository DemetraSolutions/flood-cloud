/** One problem of a request, by field. */
export interface ErrorDetail {
  /** Path of the field (`queries.0.measures`), `to`, ... */
  readonly field: string;
  /** Stable machine-readable reason (`unknown`, `format`, `required`, ...). */
  readonly issue: string;
}

/** An error a handler throws on purpose: it becomes the response `{ error: { code, message, details? } }` with that status. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  /** Problems by field (validation errors only). */
  readonly details: readonly ErrorDetail[] | undefined;
  /** Extra response headers (`Retry-After`, ...). */
  readonly headers: Readonly<Record<string, string>> | undefined;

  /**
   * @param status HTTP status code.
   * @param code Stable machine-readable code (for example `BAD_REQUEST`).
   * @param message Safe message for the client: never internal details.
   * @param details Problems by field, sent as `error.details`.
   * @param headers Extra response headers.
   */
  constructor(status: number, code: string, message: string, details?: readonly ErrorDetail[], headers?: Readonly<Record<string, string>>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
    this.name = 'HttpError';
  }
}
