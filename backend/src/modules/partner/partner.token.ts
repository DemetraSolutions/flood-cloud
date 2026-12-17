import type { Request, Response } from 'express';
import type { ObjectId } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { INTEGRATOR_TOKEN_TTL_SECONDS } from '../../db/integrators-schema.ts';
import { AppError } from '../../shared/http/errors.ts';
import { expectedHtu, verifyDpopProof } from '../../shared/security/dpop.ts';
import { ipAllowed } from '../../shared/security/ip-allowlist.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { generateSecret, hashSecret } from '../../shared/security/secrets.ts';
import type { IntegratorTokensRepository } from '../integrators/integrator-tokens.repository.ts';
import type { IntegratorsRepository } from '../integrators/integrators.repository.ts';
import { OAuthError } from '../mcp-oauth/oauth.errors.ts';
import { formParameters, noStore } from '../mcp-oauth/oauth.http.ts';
import { assertionSignatureIsValid, assertionTimesAreValid, parseAssertion } from './partner.assertion.ts';

/** The assertion type of RFC 7523 section 2.2. */
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

/** The parameters the token endpoint takes; any other one is `invalid_request`. */
const PARAMETERS: ReadonlySet<string> = new Set(['grant_type', 'client_assertion_type', 'client_assertion', 'client_id']);

/** The body of a successful answer of the token endpoint (RFC 6749 section 5.1, RFC 9449 section 7.1). */
export interface PartnerTokenResponse {
  readonly access_token: string;
  readonly token_type: 'DPoP';
  readonly expires_in: number;
}

/** Collaborators of {@link createPartnerTokenEndpoint}. */
export interface PartnerTokenDeps {
  readonly integrators: Pick<IntegratorsRepository, 'findById'>;
  readonly tokens: Pick<IntegratorTokensRepository, 'insert' | 'claimAssertion'>;
  /** The counters: the tokens an integrator asks for (consumed only for an assertion that verified). */
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  /** The rule of the tokens per integrator: its bucket and its limit (the key is the verified integrator). */
  readonly perIntegrator: Pick<RateLimitRule, 'bucket' | 'limit' | 'windowSeconds'>;
  /** The public URL of this endpoint: the `aud` of the assertions. */
  readonly tokenUrl: string;
  /** `API_PUBLIC_BASE_URL`: the DPoP proof must name the public URL of the request (`htu`), never rebuilt from the request headers. */
  readonly apiPublicBaseUrl: string;
  /** The activity log: the rejected assertions of an integrator that exists. */
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The one answer to every failure of the credential, whatever failed. */
const invalidClient = (): OAuthError => new OAuthError('invalid_client', 'Client authentication failed');

/**
 * Builds the handler of `POST /partner/v1/oauth/token` (RFC 6749 section 4.4 with `private_key_jwt` of RFC 7523 and DPoP of RFC 9449), after the router checked the kill switch, the limits per address, the media type
 * (`application/x-www-form-urlencoded`, UTF-8), the size (4 KB) and parsed the form. The checks, in this order:
 * 1. The parameters: only `grant_type`, `client_assertion_type`, `client_assertion` and `client_id`, each once (`invalid_request`); `grant_type=client_credentials` (`unsupported_grant_type`); the assertion and its type present (`invalid_request`).
 * 2. The `DPoP` proof of the request (`htm` POST, `htu` the token URL, no `ath`): `invalid_dpop_proof`. Nothing of the integrator is read before it.
 * 3. Everything about the credential is the same `invalid_client`, whatever failed: the assertion type, its shape (`ES256`, no `jku`, `x5u`, `jwk`, `x5c` or `crit`, `iss` = `sub` = the integrator, `aud` = the token URL, `exp` within 60 seconds, `jti`),
 *    an `iss` that is not an integrator, an integrator that is not active, a `kid` that is not a key of it that works (not revoked, not expired), a signature that does not verify, the address of the client outside its allowlist, an assertion already used.
 * 4. The tokens per integrator (`temporarily_unavailable`, 429), only for an assertion that verified: a request that did not cannot use up the budget of an integrator by naming it.
 *
 * The assertion is single use: its `jti` is recorded once the signature verified. The access token (`fc_iat_…`) lasts five minutes and is bound to the key of the proof (`jkt`); only its hash is stored.
 *
 * @param deps Repositories, counters, URLs and clock.
 * @returns The endpoint: it answers by itself and resolves `true` on success.
 * @throws {OAuthError} Through the router of the partner surface.
 */
export function createPartnerTokenEndpoint(deps: PartnerTokenDeps): (req: Request, res: Response) => Promise<boolean> {
  const { integrators, tokens } = deps;
  /** Records `integrator.assertionRejected` once per integrator per hour (the first excess of a limit of zero): only ids and the reason, never the assertion. */
  const reportRejected = async (req: Request, res: Response, integratorId: ObjectId, kid: string, reason: 'signature' | 'claims'): Promise<void> => {
    const seen = await deps.rateLimiter.consume('partner-assertion-rejected', integratorId.toHexString(), 0, 3600);
    if (seen.firstExcess) {
      const client = clientContextOf(req, res);
      await deps.activityLog.record({
        category: 'security',
        action: 'integrator.assertionRejected',
        outcome: 'denied',
        actor: { kind: 'anonymous' },
        resource: { type: 'integrator', id: integratorId.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { kid, reason },
      });
    }
  };
  return async (req, res) => {
    const parameters = formParameters(req);
    if (!Object.keys(parameters).every((name) => PARAMETERS.has(name))) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    const grantType = parameters['grant_type'];
    const assertionType = parameters['client_assertion_type'];
    const assertion = parameters['client_assertion'];
    if (grantType === undefined || assertionType === undefined || assertion === undefined) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    if (grantType !== 'client_credentials') {
      throw new OAuthError('unsupported_grant_type', 'The grant type is not supported');
    }
    const nowSeconds = Math.floor(deps.now() / 1000);
    const proof = verifyDpopProof(req.get('dpop'), { method: req.method, htu: expectedHtu(deps.apiPublicBaseUrl, req.originalUrl), nowSeconds });
    if (!proof.ok) {
      throw new OAuthError('invalid_dpop_proof', 'The DPoP proof is not valid');
    }
    const parsed = assertionType === CLIENT_ASSERTION_TYPE ? parseAssertion(assertion, deps.tokenUrl) : null;
    if (parsed === null || (parameters['client_id'] !== undefined && parameters['client_id'] !== parsed.integratorId.toHexString())) {
      throw invalidClient();
    }
    const integrator = await integrators.findById(parsed.integratorId);
    const key = integrator?.keys.find((candidate) => candidate.kid === parsed.kid);
    if (integrator === null || integrator.status !== 'active' || key === undefined || key.revokedAt !== null || key.expiresAt.getTime() <= deps.now()) {
      throw invalidClient();
    }
    const reason = !assertionSignatureIsValid(parsed, key) ? 'signature' : !assertionTimesAreValid(parsed, nowSeconds) ? 'claims' : null;
    if (reason !== null) {
      await reportRejected(req, res, parsed.integratorId, parsed.kid, reason);
      throw invalidClient();
    }
    if (!ipAllowed(integrator.ipAllowlist, req.ip)) {
      throw invalidClient();
    }
    // From here the credential is genuine: the budget of the integrator, then the single use of the assertion.
    const budget = await deps.rateLimiter.consume(deps.perIntegrator.bucket, parsed.integratorId.toHexString(), deps.perIntegrator.limit, deps.perIntegrator.windowSeconds);
    if (!budget.allowed) {
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(budget.resetSeconds) } });
    }
    if (!(await tokens.claimAssertion(parsed.integratorId, parsed.jti, new Date(parsed.exp * 1000)))) {
      throw invalidClient();
    }
    const now = new Date(deps.now());
    const secret = generateSecret('fc_iat_');
    await tokens.insert({ hash: hashSecret(secret), integratorId: parsed.integratorId, kid: parsed.kid, jkt: proof.proof.jkt, createdAt: now, expiresAt: new Date(now.getTime() + INTEGRATOR_TOKEN_TTL_SECONDS * 1000) });
    noStore(res);
    const body: PartnerTokenResponse = { access_token: secret, token_type: 'DPoP', expires_in: INTEGRATOR_TOKEN_TTL_SECONDS };
    res.status(200).json(body);
    return true;
  };
}
