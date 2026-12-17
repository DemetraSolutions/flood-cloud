import type { RequestHandler } from 'express';
import type { ObjectId } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { safeEqual } from '../../shared/security/compare.ts';
import { DPOP_MAX_SKEW_SECONDS, expectedHtu, invalidDpopProof, verifyDpopProof } from '../../shared/security/dpop.ts';
import { frozenSet } from '../../shared/security/frozen.ts';
import { ipAllowed } from '../../shared/security/ip-allowlist.ts';
import type { RateLimitDecision, RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { IntegratorPrincipal } from '../../shared/security/scope/principal.ts';
import { hashSecret, parseSecret } from '../../shared/security/secrets.ts';
import type { IntegratorTokensRepository } from '../integrators/integrator-tokens.repository.ts';
import type { IntegratorsRepository } from '../integrators/integrators.repository.ts';

const DPOP_SCHEME = /^DPoP (\S+)$/i;

/** Bucket of the requests per minute of an integrator. */
export const PARTNER_MINUTE_BUCKET = 'partner:integrator';

/** Bucket of the requests per UTC day of an integrator. */
export const PARTNER_DAY_BUCKET = 'partner:quota';

/** Seconds of a day: the window of the daily quota. */
const DAY_SECONDS = 86_400;

/** Collaborators of {@link createAuthenticateIntegrator}. */
export interface AuthenticateIntegratorDeps {
  readonly integrators: Pick<IntegratorsRepository, 'findById'>;
  readonly tokens: Pick<IntegratorTokensRepository, 'findByHash' | 'claimProof'>;
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  readonly activityLog: ActivityLog;
  /** `API_PUBLIC_BASE_URL`: the proof must name the public URL of the request (`htu`), never rebuilt from the request headers. */
  readonly apiPublicBaseUrl: string;
  /** The limits of an integrator that has none of its own (`PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE`, `PARTNER_API_DEFAULT_DAILY_QUOTA`). */
  readonly defaults: { readonly perMinute: number; readonly perDay: number };
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const headersOf = (decision: RateLimitDecision): Record<string, string> => ({ 'RateLimit-Limit': String(decision.limit), 'RateLimit-Remaining': String(decision.remaining), 'RateLimit-Reset': String(decision.resetSeconds) });

/**
 * Builds the authentication of the integrators on `/partner/v1`: `Authorization: DPoP fc_iat_…` plus the `DPoP` proof of possession of the key the token is bound to. The checks, none of which says which one failed:
 * 1. The scheme must be `DPoP` and the token must have exactly the shape of an `fc_iat_` token: anything else (a `Bearer`, a key `fc_pk_…`, a user token `fc_at_…`, a store key, an MCP token) is `401 UNAUTHENTICATED` before the proof is read and with no
 *    read of the database. The same holds the other way round: an `fc_iat_` token is refused by every other surface, which does not even look it up.
 * 2. The proof (`htm`, `htu` built from `apiPublicBaseUrl`, `iat` against the clock, `ath` of the presented token): `401 INVALID_DPOP_PROOF` whatever the token is.
 * 3. The token must exist and not have ended, and the key of the proof must be the one it is bound to (constant-time comparison): else `401 UNAUTHENTICATED`.
 * 4. The integrator is read again on every request: it must be `active`, the key the token was issued for must still work (not revoked, not expired), and the address of the client must be inside its allowlist, if it has one: else the same `401 UNAUTHENTICATED`.
 * 5. The limits of the integrator, per minute and per UTC day (its own, or the defaults): `429 RATE_LIMITED` or `429 QUOTA_EXCEEDED` with `Retry-After`, the first excess of a window recorded as `rateLimit.exceeded`. These 429 do not count as failed authentications.
 *
 * 6. On the routes that declare `singleUseProof` (the writes; the builder marks the request), the `jti` of the proof is recorded once per integrator after the checks above and before the limits: a proof already used is `401 INVALID_DPOP_PROOF`, counts as a failed authentication and is reported as `dpopProof.replayed` (once per integrator per hour).
 *
 * The principal names no group: the group of a request is resolved from its path by the grant (`createGrantResolver`). The kill switch of the partner API is the router's, before this middleware.
 *
 * @param deps Repositories, counters, activity log, public base URL, default limits and clock.
 * @returns The middleware to pass to `mountRoutes` for `/partner/v1`.
 */
export function createAuthenticateIntegrator(deps: AuthenticateIntegratorDeps): RequestHandler {
  const { integrators, tokens, rateLimiter, activityLog } = deps;
  return async (req, res, next) => {
    const presented = DPOP_SCHEME.exec(req.get('authorization') ?? '')?.[1];
    const secret = parseSecret(presented, 'fc_iat_');
    if (secret === null) {
      throw new AppError('UNAUTHENTICATED');
    }
    const nowMs = deps.now();
    const proof = verifyDpopProof(req.get('dpop'), { method: req.method, htu: expectedHtu(deps.apiPublicBaseUrl, req.originalUrl), nowSeconds: Math.floor(nowMs / 1000), accessToken: secret });
    if (!proof.ok) {
      throw invalidDpopProof();
    }
    const token = await tokens.findByHash(hashSecret(secret));
    if (token === null || token.expiresAt.getTime() <= nowMs || !safeEqual(proof.proof.jkt, token.jkt)) {
      throw new AppError('UNAUTHENTICATED');
    }
    const integrator = await integrators.findById(token.integratorId);
    const key = integrator?.keys.find((candidate) => candidate.kid === token.kid);
    if (integrator === null || integrator.status !== 'active' || key === undefined || key.revokedAt !== null || key.expiresAt.getTime() <= nowMs || !ipAllowed(integrator.ipAllowlist, req.ip)) {
      throw new AppError('UNAUTHENTICATED');
    }
    const limits = integrator.limits ?? deps.defaults;
    const client = clientContextOf(req, res);
    if (res.locals.singleUseProof === true) {
      // The proof is accepted for DPOP_MAX_SKEW_SECONDS either side of its `iat`: its record must outlive that window (plus the same margin again).
      if (!(await tokens.claimProof(integrator.id, proof.proof.jti, new Date((proof.proof.iat + 2 * DPOP_MAX_SKEW_SECONDS) * 1000)))) {
        // At most one event per integrator per hour; only ids, never the `jti` or the proof. The answer is the one of any invalid proof, and counts as a failed authentication.
        if ((await rateLimiter.consume('partner-proof-replayed', integrator.id.toHexString(), 0, 3600)).firstExcess) {
          await activityLog.record({
            category: 'security',
            action: 'dpopProof.replayed',
            outcome: 'denied',
            actor: { kind: 'integrator', id: integrator.id },
            resource: { type: 'integrator', id: integrator.id.toHexString() },
            requestId: client.requestId,
            ...(client.ip === null ? {} : { ip: client.ip }),
          });
        }
        throw invalidDpopProof();
      }
    }
    const exceeded = (bucket: string, id: ObjectId): Promise<void> =>
      activityLog.record({
        category: 'security',
        action: 'rateLimit.exceeded',
        outcome: 'denied',
        actor: { kind: 'integrator', id },
        resource: { type: 'integrator', id: id.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { bucket },
      });
    const subject = integrator.id.toHexString();
    const minute = await rateLimiter.consume(PARTNER_MINUTE_BUCKET, subject, limits.perMinute);
    res.set(headersOf(minute));
    if (!minute.allowed) {
      if (minute.firstExcess) {
        await exceeded(PARTNER_MINUTE_BUCKET, integrator.id);
      }
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(minute.resetSeconds) } });
    }
    const day = await rateLimiter.consume(PARTNER_DAY_BUCKET, subject, limits.perDay, DAY_SECONDS);
    if (!day.allowed) {
      if (day.firstExcess) {
        await exceeded(PARTNER_DAY_BUCKET, integrator.id);
      }
      throw new AppError('QUOTA_EXCEEDED', { headers: { 'Retry-After': String(day.resetSeconds) } });
    }
    const principal: IntegratorPrincipal = Object.freeze({
      kind: 'integrator',
      integratorId: integrator.id,
      kid: token.kid,
      maxPermissions: frozenSet(integrator.maxPermissions),
      limits: Object.freeze({ perMinute: limits.perMinute, perDay: limits.perDay }),
    });
    res.locals.integrator = principal;

    next();
  };
}
