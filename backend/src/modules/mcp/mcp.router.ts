import express from 'express';
import type { ErrorRequestHandler, RequestHandler, Router } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { guardAuthentication, rateLimit } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimitMount } from '../../shared/security/rate-limit/rate-limit.ts';
import { sustainedRateLimit } from '../../shared/security/rate-limit/sustained.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { RPC_ERRORS, rpcError } from './mcp.protocol.ts';

/** Largest body of a request to `/mcp`, in bytes. */
export const MCP_BODY_LIMIT_BYTES = 64 * 1024;

const CHARSET_PARAMETER = /;\s*charset\s*=\s*"?([^";\s]+)"?/i;
const JSON_TYPE = /^application\/json\s*(;|$)/i;

/** The modules of the MCP surface the router puts in its chain. */
export interface McpModule {
  /** The authentication of the tokens (`createAuthenticateMcp`). */
  readonly authenticate: RequestHandler;
  /** The handler of the JSON-RPC message (`createMcpHandler`). */
  readonly handle: RequestHandler;
}

/** Collaborators of {@link createMcpRouter}. */
export interface McpRouterDeps {
  readonly module: McpModule;
  /** Exact origins a request may declare (`MCP_ALLOWED_ORIGINS`): any other `Origin` is refused. */
  readonly allowedOrigins: readonly string[];
  /** The counters and the failed-authentication rule of the application. */
  readonly rateLimit: RateLimitMount;
  readonly rules: Pick<RateLimitRules, 'mcpPerToken' | 'mcpUnauthenticatedPerIp'>;
}

/**
 * Turns the error of the parser of the body into the answer the protocol wants: a body that is not JSON is `-32700` with `400`. Any other error goes on to the central handler (the size limit is the usual `413`).
 */
const parseFailure: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if ((error as { type?: unknown } | null)?.type === 'entity.parse.failed') {
    res.status(400).json(rpcError(null, RPC_ERRORS.PARSE_ERROR, 'Parse error'));
    return;
  }
  next(error);
};

/**
 * Builds the router of the MCP server, mounted on `/mcp` outside `/v1`, with a chain of its own (no CORS, no DPoP, no `/v1` rate limits, no store key, no API key): the only method is `POST` (every other, `OPTIONS` included, is `405` with `Allow: POST`).
 *
 * The checks of a `POST`, in this order, all before the body is read:
 * 1. the `Origin` header, when there is one, must be in the allowlist, compared exactly (the string `null` is not): else `403`, before anything else is looked at;
 * 2. `Content-Type: application/json` in UTF-8 (`415`); an `Accept` that takes neither `application/json` nor `text/event-stream` (`406`); a declared length over 64 KB (`413`);
 * 3. the token (`guardAuthentication`: failures count in the per-IP limit of `/mcp`, `auth-fail:mcp:ip`, apart from the one of `/v1`), the limit per token (60 a minute) and the hourly and daily limits of the user;
 * 4. the body, with the limit of 64 KB, strict JSON and no `Content-Encoding`.
 * Every response is `no-store`, nothing carries an `Access-Control-*` header, and a stream is never compressed.
 *
 * @param deps The authentication and the handler, the allowed origins and the rate limit dependencies.
 * @returns The router.
 */
export function createMcpRouter(deps: McpRouterDeps): Router {
  const router = express.Router();
  const allowed = new Set(deps.allowedOrigins);
  const chain: RequestHandler[] = [
    (req, res, next) => {
      res.locals.routePattern = `${req.baseUrl}`;
      res.set('Cache-Control', 'no-store');
      next();
    },
    (req, _res, next) => {
      const origin = req.get('origin');
      if (origin !== undefined && !allowed.has(origin)) {
        throw new AppError('FORBIDDEN');
      }
      next();
    },
    (req, _res, next) => {
      if (!JSON_TYPE.test(req.get('content-type') ?? '') || (CHARSET_PARAMETER.exec(req.get('content-type')!)?.[1] ?? 'utf-8').toLowerCase() !== 'utf-8') {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE');
      }
      if (req.get('accept') === undefined || (req.accepts('application/json') === false && req.accepts('text/event-stream') === false)) {
        throw new AppError('NOT_ACCEPTABLE', { message: 'The Accept header must take application/json or text/event-stream' });
      }
      if (Number(req.get('content-length') ?? 0) > MCP_BODY_LIMIT_BYTES) {
        throw new AppError('PAYLOAD_TOO_LARGE');
      }
      next();
    },
    guardAuthentication(deps.module.authenticate, { ...deps.rateLimit, authFailureRule: deps.rules.mcpUnauthenticatedPerIp }),
    rateLimit(deps.rules.mcpPerToken, deps.rateLimit),
    ...(deps.rateLimit.sustained === undefined ? [] : [sustainedRateLimit(deps.rateLimit.sustained, deps.rateLimit.limiter)]),
    express.json({ limit: MCP_BODY_LIMIT_BYTES, strict: true, inflate: false, type: 'application/json' }),
    deps.module.handle,
  ];
  router.post('/', ...chain);
  router.all('/', () => {
    throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'POST' } });
  });
  router.use(parseFailure);
  return router;
}
