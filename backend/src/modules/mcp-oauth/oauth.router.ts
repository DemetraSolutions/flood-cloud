import express from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response, Router } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { rateLimit } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimitMount, RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { OAUTH_FORM_BODY_LIMIT_BYTES, OAUTH_FORM_PARAMETER_LIMIT, OAUTH_REGISTRATION_BODY_LIMIT } from './oauth.constants.ts';
import { authorizationServerMetadata, discoveryPathsOf, protectedResourceMetadata } from './oauth.discovery.ts';
import { OAuthError } from './oauth.errors.ts';
import { noStore } from './oauth.http.ts';
import type { OAuthUrls } from './oauth.urls.ts';

/** An endpoint of the OAuth server that answers by itself and tells whether the request was a success: `false` is a failure for the per-address counter, though its answer may be a `200` (the revocation of RFC 7009). */
export type OAuthEndpoint = (req: Request, res: Response) => Promise<boolean | void>;

/** The OAuth server as `createApp` takes it: the endpoints, ready for the router that gives them their chain. */
export interface OAuthModule {
  readonly urls: OAuthUrls;
  /** The dynamic registration, after the JSON body was parsed. */
  readonly register: RequestHandler;
  /** The authorization request. */
  readonly authorize: RequestHandler;
  /** The token endpoint, after the form was parsed. */
  readonly token: OAuthEndpoint;
  /** The revocation endpoint, after the form was parsed. */
  readonly revoke: OAuthEndpoint;
}

/** Collaborators of {@link createOAuthRouters}. */
export interface OAuthRoutersDeps {
  readonly module: OAuthModule;
  /** The counters of the application. */
  readonly rateLimit: RateLimitMount;
  readonly rules: Pick<RateLimitRules, 'oauthRegisterPerIp' | 'oauthRegisterGlobalDaily' | 'oauthAuthorizePerIp' | 'oauthTokenPerClient' | 'oauthRevokePerClient' | 'oauthFailurePerIp'>;
}

const CHARSET_PARAMETER = /;\s*charset\s*=\s*"?([^";\s]+)"?/i;
const JSON_TYPE = /^application\/json\s*(;|$)/i;
export const FORM_TYPE = /^application\/x-www-form-urlencoded\s*(;|$)/i;

/** Checks the media type (and UTF-8) and the declared size of a body before anything reads it (shared with the token endpoint of the partner API). */
export function bodyGate(type: RegExp, limitBytes: number): RequestHandler {
  return (req, _res, next) => {
    const contentType = req.get('content-type') ?? '';
    if (!type.test(contentType) || (CHARSET_PARAMETER.exec(contentType)?.[1] ?? 'utf-8').toLowerCase() !== 'utf-8') {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    }
    if (Number(req.get('content-length') ?? 0) > limitBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE');
    }
    next();
  };
}

/** The errors of body-parser the endpoints answer in the format of RFC 6749. */
const PARSER_ERRORS: Readonly<Record<string, readonly [number, string]>> = {
  'entity.too.large': [413, 'The request is too large'],
  'parameters.too.many': [413, 'The request has too many parameters'],
  'entity.parse.failed': [400, 'The request body is not valid'],
  'request.size.invalid': [400, 'The request body is not valid'],
  'charset.unsupported': [415, 'The request must be UTF-8'],
  'encoding.unsupported': [415, 'The request must not be encoded'],
};

/**
 * Answers the errors of `/oauth` in the format of RFC 6749 section 5.2 (`{ "error", "error_description" }`, never an envelope, `no-store`): the {@link OAuthError} of an endpoint, the refusals of the gates (`415`, `413`, `429` with `Retry-After`) and the errors of the body parser. Anything else is not
 * an OAuth error: it goes on to the central handler (which logs it and answers `500` without a detail).
 */
export const oauthErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  const parser = PARSER_ERRORS[String((error as { type?: unknown } | null)?.type)];
  if (error instanceof OAuthError) {
    noStore(res);
    res.status(error.status).json({ error: error.oauthCode, error_description: error.message });
  } else if (error instanceof AppError && (error.status === 413 || error.status === 415 || error.status === 429)) {
    noStore(res);
    res.set(error.headers).status(error.status).json({ error: error.status === 429 ? 'temporarily_unavailable' : 'invalid_request', error_description: error.message });
  } else if (parser !== undefined) {
    noStore(res);
    res.status(parser[0]).json({ error: 'invalid_request', error_description: parser[1] });
  } else {
    next(error);
  }
};

/**
 * The two pieces that keep a client address from guessing at a token endpoint: the gate that refuses an address that already failed too often, before anything of the request is read, and the wrapper that runs an endpoint and counts,
 * per client address, every request that failed (the endpoint threw, or answered `false`). Successful requests never count. Shared by the token endpoints of the OAuth server of the MCP surface and of the partner API.
 *
 * @param limiter The counters.
 * @param rule The rule of the failures (a bucket of its own for each surface).
 * @returns The gate and the wrapper.
 */
export function createFailureCounting(limiter: Pick<RateLimiter, 'peek' | 'consume'>, rule: RateLimitRule): { readonly failureGate: RequestHandler; readonly counted: (endpoint: OAuthEndpoint) => RequestHandler } {
  const failureGate: RequestHandler = async (req, res, next) => {
    const current = await limiter.peek(rule.bucket, rule.key(req, res)!, rule.limit, rule.windowSeconds);
    if (!current.allowed) {
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(current.resetSeconds) } });
    }
    next();
  };
  const counted =
    (endpoint: OAuthEndpoint): RequestHandler =>
    async (req, res) => {
      let failed = false;
      try {
        failed = (await endpoint(req, res)) === false;
      } catch (error) {
        // A refusal for the budget of a verified client (429) is not a failed guess: it must not lock the address out.
        failed = !(error instanceof AppError && error.status === 429);
        throw error;
      } finally {
        if (failed) {
          await limiter.consume(rule.bucket, rule.key(req, res)!, rule.limit, rule.windowSeconds);
        }
      }
    };
  return { failureGate, counted };
}

/**
 * Builds the two routers of the OAuth server of the MCP surface, with a chain of their own: no CORS (no `OPTIONS` either: a method that is not the endpoint's is `405`), no cookie, no `/v1` rate limits, no DPoP, no store key, every response `no-store`.
 *
 * - The discovery router (mounted at the root) serves the metadata of the protected resource (RFC 9728) and of the authorization server (RFC 8414), and nothing else, at their exact paths (and, when the public base URL has a path, at the paths with the path inserted).
 * - The endpoints router (mounted on `/oauth`): `POST /register` (JSON, 8 KB, limited per address and per day for the whole platform), `GET /authorize` (limited per address), `POST /token` and `POST /revoke` (a form in UTF-8, 4 KB, limited per `client_id`, and
 *   per address on their failures: at the threshold even a good request is `429` until the window ends). Its own error handler answers in the format of RFC 6749.
 *
 * @param deps The endpoints, the counters and the rules.
 * @returns The two routers.
 */
export function createOAuthRouters(deps: OAuthRoutersDeps): { readonly discovery: Router; readonly endpoints: Router } {
  const { module, rules } = deps;
  const tag = (pattern: string): RequestHandler => (_req, res, next) => {
    res.locals.routePattern = pattern;
    next();
  };
  const discovery = express.Router();
  const paths = discoveryPathsOf(module.urls);
  const documents: ReadonlyArray<readonly [readonly string[], Readonly<Record<string, unknown>>]> = [
    [paths.resource, protectedResourceMetadata(module.urls)],
    [paths.server, authorizationServerMetadata(module.urls)],
  ];
  for (const [list, document] of documents) {
    discovery.get([...list], tag('/.well-known'), (_req, res) => {
      res.json(document);
    });
    discovery.all([...list], () => {
      throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'GET, HEAD' } });
    });
  }
  const { failureGate, counted } = createFailureCounting(deps.rateLimit.limiter, rules.oauthFailurePerIp);
  const form = express.urlencoded({ extended: false, limit: OAUTH_FORM_BODY_LIMIT_BYTES, parameterLimit: OAUTH_FORM_PARAMETER_LIMIT, type: 'application/x-www-form-urlencoded' });
  const endpoints = express.Router();
  endpoints.post(
    '/register',
    tag('/oauth/register'),
    rateLimit(rules.oauthRegisterPerIp, deps.rateLimit),
    rateLimit(rules.oauthRegisterGlobalDaily, deps.rateLimit),
    bodyGate(JSON_TYPE, 8 * 1024),
    express.json({ limit: OAUTH_REGISTRATION_BODY_LIMIT, strict: true, inflate: false, type: 'application/json' }),
    module.register,
  );
  // `GET` routes answer `HEAD` too: an authorization request is never a `HEAD` (it stores a request), so it is refused before the endpoint.
  endpoints.head('/authorize', () => {
    throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'GET' } });
  });
  endpoints.get('/authorize', tag('/oauth/authorize'), rateLimit(rules.oauthAuthorizePerIp, deps.rateLimit), module.authorize);
  endpoints.post('/token', tag('/oauth/token'), failureGate, bodyGate(FORM_TYPE, OAUTH_FORM_BODY_LIMIT_BYTES), form, rateLimit(rules.oauthTokenPerClient, deps.rateLimit), counted(module.token));
  endpoints.post('/revoke', tag('/oauth/revoke'), failureGate, bodyGate(FORM_TYPE, OAUTH_FORM_BODY_LIMIT_BYTES), form, rateLimit(rules.oauthRevokePerClient, deps.rateLimit), counted(module.revoke));
  endpoints.all(['/register', '/token', '/revoke'], () => {
    throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'POST' } });
  });
  endpoints.all('/authorize', () => {
    throw new AppError('METHOD_NOT_ALLOWED', { headers: { Allow: 'GET' } });
  });
  endpoints.use(oauthErrorHandler);
  return { discovery, endpoints };
}
