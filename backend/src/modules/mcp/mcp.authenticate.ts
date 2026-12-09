import type { RequestHandler } from 'express';
import type { ObjectId } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { safeEqual } from '../../shared/security/compare.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { isRole } from '../../shared/security/rbac/permissions.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { ComputeScopeDeps } from '../../shared/security/scope/scope.ts';
import { hashSecret, parseSecret } from '../../shared/security/secrets.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import type { McpCredentialsRevoker } from '../mcp-oauth/mcp-credentials.ts';
import type { OAuthGrant, OAuthGrantsRepository } from '../mcp-oauth/oauth-grants.repository.ts';
import { OAUTH_LAST_USED_RESOLUTION_MS } from '../mcp-oauth/oauth-grants.repository.ts';
import { MCP_OAUTH_SCOPE, hasCustomerTrends } from '../mcp-oauth/oauth.constants.ts';
import { MCP_LAST_USED_RESOLUTION_MS } from '../mcp-tokens/mcp-tokens.repository.ts';
import type { McpTokensRepository } from '../mcp-tokens/mcp-tokens.repository.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import { auditMcpTokensRevoked } from '../mcp-tokens/mcp-tokens.audit.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { checkMcpUser } from './mcp.user.ts';

const BEARER = /^Bearer (\S+)$/i;

/** `WWW-Authenticate` of every refusal of a token: the same for all, so it says nothing of what was wrong. */
export const MCP_CHALLENGE = 'Bearer error="invalid_token"';

/**
 * The `WWW-Authenticate` of a refusal on `/mcp`. Without the OAuth server it is the fixed {@link MCP_CHALLENGE}; with it, the metadata of the protected resource is announced (RFC 9728): `Bearer error="invalid_token", resource_metadata="<url>"` for a credential that was refused and
 * `Bearer resource_metadata="<url>"` for a request that came with none.
 *
 * @param metadataUrl The URL of the metadata of the resource, or `undefined` when the OAuth server is not configured.
 * @param invalid Whether a credential was presented and refused (the default); `false` for a request with no credential.
 */
export function mcpChallenge(metadataUrl: string | undefined, invalid = true): string {
  return metadataUrl === undefined ? MCP_CHALLENGE : `Bearer ${invalid ? 'error="invalid_token", ' : ''}resource_metadata="${metadataUrl}"`;
}

/** `WWW-Authenticate` of the refusal of a token that lacks the permission of the statistics. */
export const MCP_SCOPE_CHALLENGE = 'Bearer error="insufficient_scope", scope="stats:read"';

/** Most `mcp.tokenRejected` events one token may write an hour. */
export const MCP_REJECTION_EVENTS_PER_HOUR = 10;

const HOUR_SECONDS = 3600;

/** What the authentication of `/mcp` needs to accept the OAuth access tokens (`fc_moa_…`) next to the personal tokens: present only when the OAuth server is configured. */
export interface AuthenticateMcpOAuthDeps {
  readonly grants: Pick<OAuthGrantsRepository, 'findByAccessHash'>;
  /** Records the use of a grant and keeps its client alive (called at most once a minute per grant, off the response path). */
  readonly touch: (grant: OAuthGrant, at: Date) => Promise<void>;
  /** The resource the access tokens must be for (`<base>/mcp`): a grant made for another one is refused. */
  readonly resource: string;
  /** The URL of the metadata of the protected resource, announced in every `WWW-Authenticate` (RFC 9728). */
  readonly metadataUrl: string;
}

/** Collaborators of {@link createAuthenticateMcp}. */
export interface AuthenticateMcpDeps {
  readonly tokens: Pick<McpTokensRepository, 'findByHash' | 'touch' | 'revokeAllOfUser'>;
  /** What ends the credentials of a user whose password changed behind the hooks (the legacy): every personal token and every OAuth grant. Absent: the personal tokens alone (`tokens`). */
  readonly revoker?: Pick<McpCredentialsRevoker, 'revokeAllOfUser'>;
  readonly users: Pick<UsersRepository, 'findAuthRecord' | 'findLegacyPasswordHash'>;
  /** The scrypt credentials: the fingerprint of the password and the flag of the provisional one. */
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  readonly groups: Pick<GroupsRepository, 'findAvailability'>;
  /** Dealer groups and company places, for the scope computed on every request. */
  readonly scope: ComputeScopeDeps;
  /** The security policy: `mcpTokens` must be `enabled`. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly activityLog: ActivityLog;
  /** Bounds the `mcp.tokenRejected` and `mcp.oauthGrantRejected` events to ten an hour for a credential. */
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** The OAuth access tokens. Absent: only the personal tokens are accepted, and every refusal carries the plain `WWW-Authenticate` of the personal tokens. */
  readonly oauth?: AuthenticateMcpOAuthDeps;
}

/** A credential found for the presented secret, whatever its kind: what the checks that are the same for both need. */
interface Found {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly revokedAt: Date | null;
  /** When it stops working: the expiry of the token, or the earlier of the access token and the end of the grant. */
  readonly expiresAt: Date;
  /** `true` for a grant made for another resource than this server's. */
  readonly misdirected: boolean;
  readonly fingerprint: string | null;
  readonly lastUsedAt: Date | null;
  readonly oauth: boolean;
  /** What the event of a refusal says to tell it from the others: the four characters of a personal token, the declared name of an OAuth client. */
  readonly label: string;
  /** Whether the credential holds the scope of the aggregated trends of the customers. */
  readonly customerTrends: boolean;
  readonly resolution: number;
  readonly touch: (at: Date) => Promise<void>;
}

/**
 * Builds the authentication of `/mcp` (`Authorization: Bearer fc_mcp_…` or `Bearer fc_moa_…` and nothing else: no cookie, no query parameter, no other scheme, no `DPoP`, no `X-Api-Key`; a store key, a refresh token, an authorization code, an access token of `/v1` or a public API key is simply not a
 * credential of this surface: `401` with no lookup).
 *
 * The credential is checked on every request, in this order: the exact format (else `401` and no query); the SHA-256 against the unique index and again in constant time; then, for a credential that exists, is not revoked, is not expired (for an OAuth one also the end of its grant) and was made for this resource,
 * the checks of the user ({@link checkMcpUser}: the policy `mcpTokens` enabled, the user read again, active, not in the trash, his group available, a group administrator (`SA`) now, no provisional password, the password the credential was made under, `stats:read`). His principal and scope are rebuilt from the stored user.
 * Every one of these failures is the same `401 UNAUTHENTICATED` with `WWW-Authenticate: Bearer error="invalid_token"` (with the `resource_metadata` of RFC 9728 when the OAuth server is configured, which also answers a request with no credential at all with `Bearer resource_metadata=…`); a refusal of a credential that
 * exists is also recorded (`mcp.tokenRejected` or `mcp.oauthGrantRejected`, at most ten an hour each); an unknown one leaves no trace. A user who no longer has `stats:read` gets `403` with `insufficient_scope`. Then the frozen principal goes in `res.locals.mcp` (its id is the one of the personal token or of the OAuth
 * grant: the limits of a grant survive the rotation of its tokens; it also says whether the credential holds the scope of the customer trends) and the user's in `res.locals.auth` (never both for a `/v1` request). `lastUsedAt` is refreshed at most once a minute, off the response path: a failure is logged and never fails the request. The failed authentications
 * count in the per-IP limit of the router (`guardAuthentication`).
 *
 * @param deps Repositories, policy, activity log, counters, logger and clock.
 * @returns The middleware of `/mcp`.
 */
export function createAuthenticateMcp(deps: AuthenticateMcpDeps): RequestHandler {
  const { tokens, users, credentials, groups, scope, policy, activityLog, rateLimiter, logger, oauth } = deps;
  const revoker = deps.revoker ?? tokens;
  const unauthenticated = (invalid = true): AppError => new AppError('UNAUTHENTICATED', { headers: { 'WWW-Authenticate': mcpChallenge(oauth?.metadataUrl, invalid) } });
  return async (req, res, next) => {
    const presented = BEARER.exec(req.get('authorization') ?? '')?.[1];
    const personalSecret = parseSecret(presented, 'fc_mcp_');
    const accessSecret = oauth === undefined ? null : parseSecret(presented, 'fc_moa_');
    let found: Found | null = null;
    if (personalSecret !== null) {
      const hash = hashSecret(personalSecret);
      const token = await tokens.findByHash(hash);
      if (token !== null && safeEqual(token.hash, hash)) {
        found = {
          id: token.id,
          userId: token.userId,
          revokedAt: token.revokedAt,
          expiresAt: token.expiresAt,
          misdirected: false,
          fingerprint: token.credentialFingerprint,
          lastUsedAt: token.lastUsedAt,
          oauth: false,
          label: token.prefix.slice('fc_mcp_'.length),
          customerTrends: hasCustomerTrends(token.scope),
          resolution: MCP_LAST_USED_RESOLUTION_MS,
          touch: (at) => tokens.touch(token.id, at),
        };
      }
    } else if (accessSecret !== null) {
      const hash = hashSecret(accessSecret);
      const grant = await oauth!.grants.findByAccessHash(hash);
      if (grant !== null && grant.accessHash !== null && safeEqual(grant.accessHash, hash)) {
        found = {
          id: grant.id,
          userId: grant.userId,
          revokedAt: grant.revokedAt,
          expiresAt: new Date(Math.min(grant.accessExpiresAt!.getTime(), grant.expiresAt.getTime())),
          misdirected: grant.resource !== oauth!.resource,
          fingerprint: grant.credentialFingerprint,
          lastUsedAt: grant.lastUsedAt,
          oauth: true,
          label: grant.clientName,
          customerTrends: hasCustomerTrends(grant.scope),
          resolution: OAUTH_LAST_USED_RESOLUTION_MS,
          touch: (at) => oauth!.touch(grant, at),
        };
      }
    }
    if (found === null) {
      throw unauthenticated(presented !== undefined);
    }
    const credential = found;
    const now = new Date(deps.now());
    const record = await users.findAuthRecord(credential.userId);
    /** Records the refusal of an existing credential (bounded) and answers it. */
    const refuse = async (reason: string, error: AppError): Promise<never> => {
      if ((await rateLimiter.consume(credential.oauth ? 'mcpRejected:grant' : 'mcpRejected:token', credential.id.toHexString(), MCP_REJECTION_EVENTS_PER_HOUR, HOUR_SECONDS)).allowed) {
        const client = clientContextOf(req, res);
        await activityLog.record({
          category: 'security',
          action: credential.oauth ? 'mcp.oauthGrantRejected' : 'mcp.tokenRejected',
          outcome: 'denied',
          actor: { kind: 'user', id: credential.userId, ...(isRole(record?.user.role) ? { role: record.user.role } : {}) },
          ...(record?.stored.groupId == null ? {} : { groupId: record.stored.groupId }),
          resource: { type: credential.oauth ? 'mcpOAuthGrant' : 'mcpToken', id: credential.id.toHexString() },
          requestId: client.requestId,
          ...(client.ip === null ? {} : { ip: client.ip }),
          metadata: credential.oauth ? { reason, clientName: credential.label } : { reason, keyHint: credential.label },
        });
      }
      throw error;
    };
    if (credential.revokedAt !== null) {
      return refuse('revoked', unauthenticated());
    }
    if (credential.expiresAt.getTime() <= now.getTime()) {
      return refuse('expired', unauthenticated());
    }
    if (credential.misdirected) {
      return refuse('wrongResource', unauthenticated());
    }
    const checked = await checkMcpUser({ users, credentials, groups, scope, policy, logger }, record, credential.userId, credential.fingerprint);
    switch (checked.denial) {
      case 'policyDisabled':
      case 'userDenied':
      case 'roleNotAllowed':
      case 'passwordChangeRequired':
        return refuse(checked.denial, unauthenticated());
      case 'passwordChanged': {
        // The password changed without a hook seeing it (the legacy, while it coexists, D-11): every credential of the user goes, as with a change made here.
        const count = await revoker.revokeAllOfUser(credential.userId, 'passwordChanged', now);
        if (count > 0) {
          await auditMcpTokensRevoked(activityLog, { actor: { kind: 'system' }, ...(record!.stored.groupId === null ? {} : { groupId: record!.stored.groupId }), resource: { type: 'user', id: credential.userId }, reason: 'passwordChanged', count, client: clientContextOf(req, res) });
        }
        return refuse('passwordChanged', unauthenticated());
      }
      case 'scopeMissing':
        return refuse('scopeMissing', new AppError('FORBIDDEN', { headers: { 'WWW-Authenticate': credential.oauth ? `Bearer error="insufficient_scope", scope="${MCP_OAUTH_SCOPE}", resource_metadata="${oauth!.metadataUrl}"` : MCP_SCOPE_CHALLENGE } }));
      case null:
        break;
    }
    res.locals.auth = checked.principal!;
    res.locals.mcp = Object.freeze({ kind: 'mcp' as const, tokenId: credential.id, userId: credential.userId, customerTrends: credential.customerTrends, ...(credential.oauth ? { via: 'oauth' as const } : {}) });
    if (credential.lastUsedAt === null || now.getTime() - credential.lastUsedAt.getTime() >= credential.resolution) {
      credential.touch(now).catch((error: unknown) => {
        logger.error(credential.oauth ? 'updating the last use of an MCP grant failed' : 'updating the last use of an MCP token failed', { error });
      });
    }
    next();
  };
}
