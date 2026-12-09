import type { ObjectId } from 'mongodb';
import type { Config } from '../../config.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { verifyUserPassword } from '../../shared/security/password-verifier.ts';
import { canUseCustomerTrends } from '../../shared/security/rbac/customer-trends.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { generateSecret, hashSecret } from '../../shared/security/secrets.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import { credentialFingerprint } from '../mcp-tokens/credential-fingerprint.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { ConsentBody } from './oauth-consent.schemas.ts';
import type { OAuthClientsRepository } from './oauth-clients.repository.ts';
import type { OAuthGrantsRepository } from './oauth-grants.repository.ts';
import type { OAuthRequest, OAuthRequestsRepository } from './oauth-requests.repository.ts';
import { hasCustomerTrends, scopeOf, OAUTH_CODE_TTL_SECONDS, OAUTH_GRANT_TTL_DAYS } from './oauth.constants.ts';
import { describeRedirect, isAllowedRedirect } from './oauth.redirects.ts';
import type { RedirectDescription, RedirectPolicy } from './oauth.redirects.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';

const DAY_MS = 86_400_000;

/** What the consent page shows: the request as the server holds it. Nothing of it is a secret, and nothing the client declared is more than a label. */
export interface ConsentView {
  /** The name the client declared when it registered, cleaned: **not verified** by Flood. */
  readonly clientName: string;
  /** Where the answer goes: `web` for a site (claude.ai) or `local` for a program on this computer (Claude Desktop, Claude Code), and the host of the redirect URI. */
  readonly redirect: RedirectDescription;
  /** What the connection gives access to, as the client asked for it (the statistics, and the customer trends when it named them). */
  readonly scope: string;
  /** Whether the client asked for the customer trends. The page offers the choice in any case: the user decides, and it is off until he turns it on. */
  readonly customerTrendsRequested: boolean;
  /** Whether the user may be offered the choice: only with the permission to read the customers' area, without it the scope would give nothing. */
  readonly customerTrendsAvailable: boolean;
  /** Days the connection lasts from the approval, at most (the user can end it before from his profile). */
  readonly grantDays: number;
  /** When the connection was started from the client. */
  readonly startedAt: string;
  /** When the request stops being approvable. */
  readonly expiresAt: string;
}

/** The answer to a decision: the URL the browser goes to next, always the redirect URI the client presented (with `code`, `state` and `iss`, or `error=access_denied`, `state` and `iss`). */
export interface ConsentOutcome {
  readonly redirectUrl: string;
}

/** The consent of a group administrator to the connection of an app. */
export interface OAuthConsentService {
  /**
   * The request a consent page shows.
   *
   * @param principal The authenticated user.
   * @param id The identifier from the address of the page (untrusted).
   * @returns What to show.
   * @throws {AppError} `FEATURE_DISABLED` (403) when the switch is off; `FORBIDDEN` (403) when the user is not a group administrator; `NOT_FOUND` (404) when the request is unknown, expired or already decided (the same answer for all of them).
   */
  describe(principal: AuthPrincipal, id: string): Promise<ConsentView>;
  /**
   * Approves or refuses the connection. Approving needs the password of the user again (a wrong one is recorded as `auth.passwordCheckFailed` and answered with the same fixed `403` as every other refusal); a refusal does not. The request is single use: of any number of concurrent
   * decisions exactly one takes it, the others are `404`.
   *
   * @param principal The authenticated user.
   * @param sessionId The session of the request (kept with the grant as a trace).
   * @param id The identifier of the request (untrusted).
   * @param body The decision and the password.
   * @param client Request context.
   * @returns The URL the browser must go to.
   * @throws {AppError} `FEATURE_DISABLED`, `FORBIDDEN` (a wrong password and a role that is not a group administrator are the same answer), `NOT_FOUND` (also when the redirect URI of the request is no longer allowed), `UNAUTHENTICATED` (401) when the session was revoked meanwhile, `CONFLICT` when the user already has ten connected apps.
   */
  decide(principal: AuthPrincipal, sessionId: ObjectId, id: string, body: ConsentBody, client: ClientContext): Promise<ConsentOutcome>;
}

/** Collaborators of {@link createOAuthConsentService}. */
export interface OAuthConsentServiceDeps {
  readonly config: Pick<Config, 'legacyPasswordPepper'>;
  readonly requests: Pick<OAuthRequestsRepository, 'findPending' | 'claim'>;
  readonly clients: Pick<OAuthClientsRepository, 'find' | 'markUsed'>;
  readonly grants: Pick<OAuthGrantsRepository, 'create' | 'revoke'>;
  /** The sessions: the one that approves is read again after the grant is made, so a session revoked meanwhile leaves no grant. */
  readonly sessions: Pick<SessionsRepository, 'findById'>;
  /** The redirect URIs the configuration allows now: a pending request whose URI is no longer allowed is refused. */
  readonly redirects: RedirectPolicy;
  readonly users: Pick<UsersRepository, 'findLoginRecordById'>;
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  /** The security policy in memory: `mcpTokens` must be `enabled`. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly activityLog: ActivityLog;
  /** The issuer, carried by every redirect (RFC 9207). */
  readonly issuer: string;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The URL the browser goes to: the redirect URI the client presented, with the parameters of the answer. Built with `URL`, never by joining strings. */
function answerUrl(request: Pick<OAuthRequest, 'redirectUri' | 'state'>, issuer: string, parameters: Readonly<Record<string, string>>): string {
  const url = new URL(request.redirectUri);
  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }
  if (request.state !== null) {
    url.searchParams.set('state', request.state);
  }
  url.searchParams.set('iss', issuer);
  return url.toString();
}

/**
 * Builds the service of the consent. A group administrator (`SA`) with `stats:read` (the route requires it) and the security policy `mcpTokens` enabled is the only one who can see or decide a request; the request id comes from the address of the page and is looked up by its hash. Approving
 * creates the grant (at most ten live per user, held by the database; with the scope of the customer trends only if the user chose it, explicitly, and holds the permission for it), with the code (`fc_mac_…`, 60 seconds, once) that goes to the redirect URI, and records `mcp.oauthGrantCreated`; refusing records `mcp.oauthConsentDenied`.
 *
 * @param deps Repositories, readers of the user, policy, activity log, issuer and clock.
 */
export function createOAuthConsentService(deps: OAuthConsentServiceDeps): OAuthConsentService {
  const { config, requests, clients, grants, sessions, users, credentials, policy, activityLog } = deps;
  const date = (): Date => new Date(deps.now());
  const idHash = (id: string): string => hashSecret(id);
  const entry = (principal: AuthPrincipal, client: ClientContext) => ({
    category: 'security' as const,
    outcome: 'success' as const,
    actor: actorOf(principal),
    ...(principal.groupId === null ? {} : { groupId: principal.groupId }),
    requestId: client.requestId,
    ...(client.ip === null ? {} : { ip: client.ip }),
  });
  /** The switch and the role: the same for the page and the decision. */
  const requireAllowed = async (principal: AuthPrincipal): Promise<void> => {
    if ((await policy.get()).mcpTokens !== 'enabled') {
      throw new AppError('FEATURE_DISABLED', { message: 'MCP access is not enabled on this platform' });
    }
    if (principal.role !== 'SA') {
      throw new AppError('FORBIDDEN');
    }
  };
  return {
    describe: async (principal, id) => {
      await requireAllowed(principal);
      const now = date();
      const request = await requests.findPending(idHash(id), now);
      const known = request === null ? null : await clients.find(request.clientId, now);
      if (request === null || known === null) {
        throw new AppError('NOT_FOUND');
      }
      return {
        clientName: known.clientName,
        redirect: describeRedirect(request.redirectUri),
        scope: request.scope,
        customerTrendsRequested: hasCustomerTrends(request.scope),
        customerTrendsAvailable: canUseCustomerTrends(principal),
        grantDays: OAUTH_GRANT_TTL_DAYS,
        startedAt: request.createdAt.toISOString(),
        expiresAt: request.expiresAt.toISOString(),
      };
    },

    decide: async (principal, sessionId, id, body, client) => {
      if ((await policy.get()).mcpTokens !== 'enabled') {
        throw new AppError('FEATURE_DISABLED', { message: 'MCP access is not enabled on this platform' });
      }
      const pending = await requests.findPending(idHash(id), date());
      if (pending === null) {
        throw new AppError('NOT_FOUND');
      }
      let fingerprint = '';
      if (body.decision === 'approve') {
        const record = await users.findLoginRecordById(principal.userId);
        if (record === null) {
          throw new AppError('NOT_FOUND');
        }
        const stored = await credentials.find(principal.userId);
        const verification = await verifyUserPassword({
          password: body.password!,
          legacyHash: record.legacyPasswordHash,
          credentials: stored?.passwordHash ? { passwordHash: stored.passwordHash, legacyHashFingerprint: stored.legacyHashFingerprint } : null,
          pepper: config.legacyPasswordPepper,
        });
        if (!verification.ok) {
          await activityLog.record({ ...entry(principal, client), outcome: 'failure', action: 'auth.passwordCheckFailed', resource: { type: 'user', id: principal.userId.toHexString() } });
          throw new AppError('FORBIDDEN');
        }
        fingerprint = credentialFingerprint(record.legacyPasswordHash, stored?.passwordHash ?? null);
      }
      // A role that is not a group administrator and a wrong password are the same answer (checked after the password, so the time does not tell them apart either).
      if (principal.role !== 'SA') {
        throw new AppError('FORBIDDEN');
      }
      // The choice of the customer trends is the user's own and explicit, and only a user who holds the permission to read that area may make it: a scope he could never use is not given (checked before the request is taken, so he can correct and decide again).
      const customerTrends = body.decision === 'approve' && body.customerTrends === true;
      // The scope given never exceeds the scope asked (RFC 6749 section 3.3): the choice is made only if the client asked for the customer trends (the page shows it only then).
      if (customerTrends && !hasCustomerTrends(pending.scope)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'customerTrends', issue: 'notRequested' }] });
      }
      if (customerTrends && !canUseCustomerTrends(principal)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'customerTrends', issue: 'notAllowed' }] });
      }
      // The request is single use: of two decisions at once exactly one gets it.
      const now = date();
      const request = await requests.claim(idHash(id), now);
      const known = request === null ? null : await clients.find(request.clientId, now);
      if (request === null || known === null) {
        throw new AppError('NOT_FOUND');
      }
      if (!isAllowedRedirect(request.redirectUri, deps.redirects)) {
        throw new AppError('NOT_FOUND');
      }
      const redirect = describeRedirect(request.redirectUri);
      if (body.decision === 'deny') {
        await activityLog.record({ ...entry(principal, client), outcome: 'denied', action: 'mcp.oauthConsentDenied', resource: { type: 'mcpOAuthClient', id: known.clientId }, metadata: { clientName: known.clientName, redirectHost: redirect.host } });
        return { redirectUrl: answerUrl(request, deps.issuer, { error: 'access_denied' }) };
      }
      const code = generateSecret('fc_mac_');
      const grant = await grants.create({
        userId: principal.userId,
        clientId: known.clientId,
        clientName: known.clientName,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        resource: request.resource,
        scope: scopeOf(customerTrends),
        createdAt: now,
        expiresAt: new Date(now.getTime() + OAUTH_GRANT_TTL_DAYS * DAY_MS),
        codeHash: hashSecret(code),
        codeExpiresAt: new Date(now.getTime() + OAUTH_CODE_TTL_SECONDS * 1000),
        createdBySessionId: sessionId,
        credentialFingerprint: fingerprint,
      });
      if (grant === null) {
        throw new AppError('CONFLICT', { message: 'A user can have at most 10 connected apps: disconnect one first' });
      }
      const session = await sessions.findById(sessionId);
      if (session === null || session.revokedAt !== null) {
        // The session that approved was revoked while the grant was being made (a logout, a password change): the grant never lives.
        await grants.revoke(grant.id, 'sessionRevoked', now);
        throw new AppError('UNAUTHENTICATED');
      }
      await clients.markUsed(known.clientId, now);
      await activityLog.record({ ...entry(principal, client), action: 'mcp.oauthGrantCreated', resource: { type: 'mcpOAuthGrant', id: grant.id.toHexString() }, metadata: { clientName: known.clientName, redirectHost: redirect.host, expiresInDays: OAUTH_GRANT_TTL_DAYS, customerTrends } });
      return { redirectUrl: answerUrl(request, deps.issuer, { code }) };
    },
  };
}
