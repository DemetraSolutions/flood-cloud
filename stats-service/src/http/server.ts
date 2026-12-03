import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CRM_ROUTE_PREFIX, ReplayCacheFullError, TokenRejectedError } from '../auth/internal-token.ts';
import type { StatsRequestContext, TokenVerifier } from '../auth/internal-token.ts';
import { CATALOG_PATH } from '../catalog/catalog.route.ts';
import { ClusterUnavailableError } from '../db/clusters.ts';
import { GUIDES_PATH } from '../guides/paths.ts';
import type { Logger } from '../logger.ts';
import { readBody } from './body.ts';
import { HttpError } from './errors.ts';
import type { ErrorDetail } from './errors.ts';
import { FileResult, StreamResult } from './router.ts';
import type { Router } from './router.ts';

/** Largest request header block in bytes: room for an internal token of {@link MAX_TOKEN_LENGTH} characters. */
export const MAX_HEADER_BYTES = 65_536;

/** Longest silence of a stream: a progress line is written at least this often. */
export const HEARTBEAT_MS = 15_000;

/** The group of the system context (all zeros) that the backend uses for its warm-up of the static texts: it belongs to no group and no data. */
export const SYSTEM_GROUP_ID = '0'.repeat(24);

/** The only routes the system context may call: the ones that answer static texts and read no data of any group. */
const SYSTEM_ROUTES: readonly string[] = [CATALOG_PATH, GUIDES_PATH];

/** Time the readiness answer is cached, in milliseconds. */
export const READY_CACHE_MS = 5_000;
/** Longest wait of the readiness ping, in milliseconds. */
export const READY_PING_TIMEOUT_MS = 3_000;

/** Collaborators and limits of {@link createStatsServer}. */
export interface StatsServerOptions {
  readonly router: Router;
  readonly verifier: TokenVerifier;
  readonly logger: Logger;
  /** Pings the common cluster; rejects when it is not reachable. */
  readonly pingCommon: (timeoutMs: number) => Promise<void>;
  readonly bodyLimitBytes: number;
  readonly maxConcurrentRequests: number;
  /** Longest time of a request, a stream included, before `504 TIMEOUT` (as the last line of a stream that already started). */
  readonly requestTimeoutMs: number;
  /** Silence after which a stream repeats its last progress line, in milliseconds ({@link HEARTBEAT_MS} by default). */
  readonly heartbeatMs?: number;
  /** Current time in milliseconds. */
  readonly now: () => number;
}

/** A created, not yet listening, server. */
export interface StatsServer {
  /** Binds the port and resolves with the port actually bound. */
  listen(port: number, host?: string): Promise<number>;
  /**
   * Stops accepting connections, waits for the requests in progress and, after `graceMs`, cuts the remaining connections.
   * Idempotent.
   */
  close(graceMs: number): Promise<void>;
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const STREAM_HEADERS = {
  'Content-Type': 'application/x-ndjson; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
} as const;
const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
} as const;

/**
 * Creates the internal HTTP server (`node:http`). `GET /health/live` and `GET /health/ready` are open and detail-free;
 * business routes accept only `POST` with a JSON body and a valid internal token. Checks run in this order: unknown route
 * 404, method 405, content type 415, declared size 413, concurrency 503, body (413 while it arrives), token 401, JSON 400.
 *
 * @param options Collaborators and limits.
 * @returns The server controller.
 */
export function createStatsServer(options: StatsServerOptions): StatsServer {
  const { logger, now } = options;
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  let active = 0;
  let closing = false;
  let readyCache: { readonly at: number; readonly ok: boolean } | null = null;
  let readyPending: Promise<boolean> | null = null;

  const isReady = (): Promise<boolean> => {
    if (readyCache !== null && now() - readyCache.at < READY_CACHE_MS) {
      return Promise.resolve(readyCache.ok);
    }
    readyPending ??= options.pingCommon(READY_PING_TIMEOUT_MS).then(
      () => true,
      (error: unknown) => {
        logger.warn('readiness ping failed', { error });
        return false;
      },
    ).then((ok) => {
      readyCache = { at: now(), ok };
      readyPending = null;
      return ok;
    });
    return readyPending;
  };

  const send = (res: ServerResponse, status: number, payload: unknown, extra: Record<string, string> = {}): void => {
    const body = JSON.stringify(payload);
    res.writeHead(status, { ...JSON_HEADERS, 'Content-Length': Buffer.byteLength(body), ...(closing ? { Connection: 'close' } : {}), ...extra });
    res.end(body);
  };
  const sendFile = (res: ServerResponse, file: FileResult): void => {
    res.writeHead(200, { 'Content-Type': file.contentType, 'Content-Length': file.body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(closing ? { Connection: 'close' } : {}), ...file.headers });
    res.end(file.body);
  };
  const sendError = (res: ServerResponse, status: number, code: string, message: string, extra: Record<string, string> = {}): void => {
    send(res, status, { error: { code, message } }, extra);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const startedAt = now();
    const incomingId = req.headers['x-request-id'];
    const requestId = typeof incomingId === 'string' && REQUEST_ID.test(incomingId) ? incomingId : randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const target = req.url as string;
    const method = req.method as string;
    const path = target.split('?', 1)[0] as string;
    const isHealth = path === '/health/live' || path === '/health/ready';
    let context: StatsRequestContext | undefined;
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) {
        abort.abort();
      }
      logger[isHealth ? 'debug' : 'info']('request', {
        requestId,
        method,
        path,
        status: res.statusCode,
        durationMs: now() - startedAt,
        ...(context === undefined ? {} : { groupId: context.groupId, actorId: context.actor.id }),
      });
    });

    if (isHealth) {
      if (method !== 'GET') {
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'GET' });
      } else if (path === '/health/live') {
        send(res, 200, { status: 'ok' });
      } else if (await isReady()) {
        send(res, 200, { status: 'ok' });
      } else {
        send(res, 503, { status: 'unavailable' });
      }
      return;
    }

    // Early refusals leave the request body unread: the connection is closed after the answer.
    const refuse = (status: number, code: string, message: string, extra: Record<string, string> = {}): void => {
      sendError(res, status, code, message, { Connection: 'close', ...extra });
    };
    const match = options.router.lookup(method, path);
    if (match.kind === 'not-found') {
      return refuse(404, 'NOT_FOUND', 'Resource not found');
    }
    if (match.kind === 'method-not-allowed') {
      return refuse(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: match.allow });
    }
    const contentType = ((req.headers['content-type'] ?? '').split(';', 1)[0] as string).trim().toLowerCase();
    if (contentType !== 'application/json') {
      return refuse(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
    }
    if (Number(req.headers['content-length'] ?? 0) > options.bodyLimitBytes) {
      return refuse(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large');
    }
    if (active >= options.maxConcurrentRequests) {
      return refuse(503, 'BUSY', 'The service is busy, retry shortly', { 'Retry-After': '1' });
    }

    active += 1;
    let timer: NodeJS.Timeout | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let streaming = false;
    let work: Promise<void> = Promise.resolve();
    try {
      const rawBody = await readBody(req, options.bodyLimitBytes);
      const verified = options.verifier.verify({ authorization: req.headers.authorization, method, target, rawBody });
      // A token is for one family of routes: a statistics token never opens a CRM route and the other way round.
      if (verified.family !== (path.startsWith(CRM_ROUTE_PREFIX) ? 'crm' : 'stats')) {
        throw new TokenRejectedError('token family does not match the route');
      }
      // Defense in depth: the system context (group of all zeros) is for the static routes only, anywhere else it is refused like an invalid token.
      if (verified.groupId === SYSTEM_GROUP_ID && !SYSTEM_ROUTES.includes(path)) {
        throw new TokenRejectedError('system context outside the static routes');
      }
      context = verified;
      let body: unknown;
      try {
        body = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new HttpError(400, 'BAD_REQUEST', 'The body is not valid JSON');
      }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw new HttpError(400, 'BAD_REQUEST', 'The body must be a JSON object');
      }
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new HttpError(504, 'TIMEOUT', 'The request took too long'));
          abort.abort();
        }, options.requestTimeoutMs);
        // A client that left ends the wait too, so a handler that ignores its signal does not hold the timer.
        abort.signal.addEventListener('abort', () => reject(new Error('The client closed the connection')), { once: true });
      });
      // The work: the handler and, for a stream, the production of its lines. The answer does not wait for it when the time runs out or the client
      // leaves (the race below), but the place of the request in the concurrency limit is given back only when the work has really ended.
      const outcome = (async (): Promise<unknown> => {
        const data = await match.handler({ context, body: body as Record<string, unknown>, signal: abort.signal, requestId });
        if (!(data instanceof StreamResult)) {
          return data;
        }
        if (abort.signal.aborted) {
          // The answer is gone (client left, time ran out): the stream is run only to let it release what it holds; it sees the aborted signal.
          await data.produce(() => Promise.resolve(), abort.signal).catch(() => undefined);
          throw abort.signal.reason;
        }
        res.writeHead(200, { ...STREAM_HEADERS, ...(closing ? { Connection: 'close' } : {}) });
        res.flushHeaders();
        streaming = true;
        let lastProgress: string | undefined;
        // The silence of the stream is bounded: after every line the timer starts again, and when it fires the last progress is written again.
        const beat = (): void => {
          clearTimeout(heartbeat);
          heartbeat = setTimeout(() => void write(lastProgress ?? '{"type":"progress","done":0,"total":0}'), heartbeatMs);
        };
        const write = (text: string): Promise<void> => {
          if (res.destroyed || res.writableEnded) {
            return Promise.resolve();
          }
          const ready = res.write(`${text}\n`);
          beat();
          if (ready) {
            return Promise.resolve();
          }
          // The socket is full (a slow reader): the line is written when it drains, or when the client is gone.
          return new Promise<void>((resolve) => {
            const done = (): void => {
              res.off('drain', done);
              res.off('close', done);
              resolve();
            };
            res.once('drain', done);
            res.once('close', done);
          });
        };
        beat();
        await data.produce((line) => {
          const text = JSON.stringify(line);
          lastProgress = line['type'] === 'progress' ? text : lastProgress;
          return write(text);
        }, abort.signal);
        if (!res.writableEnded) {
          res.end();
        }
        return undefined;
      })();
      work = outcome.then(
        () => undefined,
        () => undefined,
      );
      const data = await Promise.race([outcome, timeout]);
      if (data instanceof FileResult) {
        sendFile(res, data);
      } else if (!streaming) {
        send(res, 200, { data });
      }
    } catch (error) {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      if (streaming) {
        // The status is sent: the failure is the last line of the stream.
        let failure: { code: string; message: string; details?: readonly ErrorDetail[] };
        if (error instanceof ClusterUnavailableError) {
          logger.warn('cluster unavailable', { requestId, clusterId: error.clusterId });
          failure = { code: 'CLUSTER_UNAVAILABLE', message: 'The data of the group is temporarily unavailable' };
        } else if (error instanceof HttpError) {
          failure = { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) };
        } else {
          logger.error('unhandled error', { requestId, error });
          failure = { code: 'INTERNAL_ERROR', message: 'Internal server error' };
        }
        res.end(`${JSON.stringify({ type: 'error', error: failure })}\n`);
      } else if (error instanceof TokenRejectedError) {
        logger.warn('token rejected', { requestId, reason: error.reason });
        sendError(res, 401, 'UNAUTHORIZED', 'Authentication required', { 'WWW-Authenticate': 'Bearer' });
      } else if (error instanceof ReplayCacheFullError) {
        sendError(res, 503, 'BUSY', 'The service is busy, retry shortly', { 'Retry-After': '1' });
      } else if (error instanceof ClusterUnavailableError) {
        logger.warn('cluster unavailable', { requestId, clusterId: error.clusterId });
        sendError(res, 503, 'CLUSTER_UNAVAILABLE', 'The data of the group is temporarily unavailable');
      } else if (error instanceof HttpError) {
        send(res, error.status, { error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } }, { ...(error.status === 413 ? { Connection: 'close' } : {}), ...error.headers });
      } else {
        logger.error('unhandled error', { requestId, error });
        sendError(res, 500, 'INTERNAL_ERROR', 'Internal server error');
      }
    } finally {
      clearTimeout(timer);
      clearTimeout(heartbeat);
      void work.then(() => {
        active -= 1;
      });
    }
  };

  const server: Server = createServer({ maxHeaderSize: MAX_HEADER_BYTES }, (req, res) => {
    handle(req, res).catch((error: unknown) => {
      logger.error('request handling failed', { error });
      res.destroy();
    });
  });
  // Receiving a request (headers and body) is bounded; the keep-alive idle time exceeds the clients' own.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000;

  let stopping: Promise<void> | null = null;
  return {
    listen: (port, host) =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve((server.address() as AddressInfo).port);
        });
      }),
    close(graceMs) {
      stopping ??= new Promise<void>((resolve) => {
        closing = true;
        const cut = setTimeout(() => server.closeAllConnections(), graceMs);
        server.close(() => {
          clearTimeout(cut);
          resolve();
        });
        server.closeIdleConnections();
      });
      return stopping;
    },
  };
}
