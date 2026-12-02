import type { StatsRequestContext } from '../auth/internal-token.ts';

/** What a handler receives. */
export interface HandlerInput {
  /** The validated token context. */
  readonly context: StatsRequestContext;
  /** The parsed JSON body (always an object). */
  readonly body: Readonly<Record<string, unknown>>;
  /** Aborts when the client closes the connection or the request timeout expires. */
  readonly signal: AbortSignal;
  /** Id of the HTTP request (the `X-Request-Id` of the answer), for the logs and the `comment` of the aggregations. */
  readonly requestId: string;
}

/**
 * A file a handler answers with instead of JSON: the server sends it as `200` with its content type, no `{ data }` envelope
 * and no `Content-Disposition` (the caller decides the file name).
 */
export class FileResult {
  /** Media type of the file (`text/csv; charset=utf-8`, `application/pdf`, ...). */
  readonly contentType: string;
  /** The whole file. */
  readonly body: Buffer;
  /** Extra response headers (the CRM exports tell the rows written in `X-Export-Rows`). */
  readonly headers: Readonly<Record<string, string>>;

  /**
   * @param contentType Media type of the file.
   * @param body The whole file.
   * @param headers Extra response headers.
   */
  constructor(contentType: string, body: Buffer, headers: Readonly<Record<string, string>> = {}) {
    this.contentType = contentType;
    this.body = body;
    this.headers = headers;
  }
}

/**
 * Writes one line of a stream: one JSON object, then a newline. The promise settles when the line is written AND the connection is ready for more (when the client reads slowly it waits
 * for the drain of the socket), so a producer that awaits it never gets more than a few lines ahead of the client; it also settles (without error) when the client has left, and the
 * producer then stops because its signal is aborted. Lines that are not worth waiting for (progress) may be left unawaited: the promise never rejects.
 */
export type StreamEmit = (line: Readonly<Record<string, unknown>>) => Promise<void>;

/**
 * An answer sent as a stream of NDJSON lines (`application/x-ndjson`) while the work goes on: the server answers `200` and starts the stream as soon as a
 * handler returns this, so everything that can still be refused with a plain error (validation, `404`, `503 BUSY`) must happen BEFORE the handler returns.
 * After that a failure cannot change the status: the server writes it as the last line, `{ "type": "error", "error": { "code", "message" } }`.
 * While nothing is written the server repeats the last `progress` line (a heartbeat), so a proxy never sees the connection idle.
 */
export class StreamResult {
  /** Does the work and writes its lines; the stream ends when it settles. It stops when `signal` aborts (the client left or the time ran out). */
  readonly produce: (emit: StreamEmit, signal: AbortSignal) => Promise<void>;

  /** @param produce Does the work and writes its lines. */
  constructor(produce: (emit: StreamEmit, signal: AbortSignal) => Promise<void>) {
    this.produce = produce;
  }
}

/**
 * A business handler. It returns the value placed in `{ data }` of the `200` response (or a {@link FileResult}, sent as it is, or a {@link StreamResult}), or
 * throws {@link HttpError} for an expected failure; any other error becomes `500 INTERNAL_ERROR`.
 */
export type Handler = (input: HandlerInput) => Promise<unknown>;

/** One route: exact method and path, no pattern. */
export interface Route {
  readonly method: 'POST';
  /** Exact path (no query), under {@link INTERNAL_PREFIX}. */
  readonly path: string;
  readonly handler: Handler;
}

/** Every business route lives under this prefix. */
export const INTERNAL_PREFIX = '/internal/v1/';

/** Result of a lookup. */
export type RouteMatch =
  | { readonly kind: 'found'; readonly handler: Handler }
  | { readonly kind: 'method-not-allowed'; readonly allow: string }
  | { readonly kind: 'not-found' };

/** Exact-match router. */
export interface Router {
  /**
   * @param method HTTP method as received.
   * @param path Path without query string.
   */
  lookup(method: string, path: string): RouteMatch;
}

/**
 * Builds the router from a list of routes.
 *
 * @param routes The routes.
 * @returns The router.
 * @throws {Error} If a path is outside {@link INTERNAL_PREFIX} or duplicated.
 */
export function createRouter(routes: readonly Route[]): Router {
  const byPath = new Map<string, Route>();
  for (const route of routes) {
    if (!route.path.startsWith(INTERNAL_PREFIX) || route.path.includes('?')) {
      throw new Error(`Route path must be under ${INTERNAL_PREFIX} and without query string`);
    }
    if (byPath.has(route.path)) {
      throw new Error('Duplicate route path');
    }
    byPath.set(route.path, route);
  }
  return {
    lookup(method, path) {
      const route = byPath.get(path);
      if (route === undefined) {
        return { kind: 'not-found' };
      }
      return method === route.method ? { kind: 'found', handler: route.handler } : { kind: 'method-not-allowed', allow: route.method };
    },
  };
}
