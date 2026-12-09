import type { ObjectId } from 'mongodb';
import type { Config } from '../../config.ts';
import { MAX_MCP_TOKENS_PER_USER } from '../../db/mcp-tokens-schema.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { canUseCustomerTrends } from '../../shared/security/rbac/customer-trends.ts';
import { hasCustomerTrends, scopeOf } from '../mcp-oauth/oauth.constants.ts';
import { verifyUserPassword } from '../../shared/security/password-verifier.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { generateSecret, hashSecret } from '../../shared/security/secrets.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { credentialFingerprint } from './credential-fingerprint.ts';
import { MCP_TOKEN_HINT_LENGTH } from './mcp-tokens.repository.ts';
import type { McpToken, McpTokensRepository } from './mcp-tokens.repository.ts';
import { MCP_TOKEN_DEFAULT_DAYS } from './mcp-tokens.schemas.ts';
import type { CreateMcpTokenBody } from './mcp-tokens.schemas.ts';

const DAY_MS = 86_400_000;

/** The prefix every MCP token starts with. */
export const MCP_TOKEN_PREFIX = 'fc_mcp_';

/** A token as its owner sees it: never the secret and never the hash. */
export interface McpTokenView {
  readonly id: string;
  readonly name: string;
  /** `fc_mcp_` and four characters of the secret: enough to tell the tokens apart. */
  readonly prefix: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** `null` for a token never used. Written at most once a minute. */
  readonly lastUsedAt: string | null;
  /** Whether the token also gives access to the aggregated trends of the customers (`mcp:customer-trends`). `false` for every token made before the scope existed. */
  readonly customerTrends: boolean;
}

/** A token just created: its view and the secret, which is shown this once and never again. */
export interface CreatedMcpToken extends McpTokenView {
  readonly token: string;
}

/** The personal tokens of a group administrator for the MCP server of the statistics. */
export interface McpTokensService {
  /**
   * Lists the live tokens of the user (never the secret): always allowed to the owner, whatever the policy and his role, so he can see and revoke what he has.
   *
   * @param principal The authenticated user.
   * @returns At most ten tokens, newest first.
   */
  list(principal: AuthPrincipal): Promise<McpTokenView[]>;
  /**
   * Creates a token. Only a group administrator (`SA`) with `stats:read` (the route requires it), only while the security policy has `mcpTokens` enabled, and only with the password of the user, asked again.
   * A wrong password is recorded as `auth.passwordCheckFailed` and answered with the same fixed `403` as every other refusal.
   *
   * @param principal The authenticated user.
   * @param sessionId The session of the request (kept with the token as a trace).
   * @param body Name, lifetime in days, the password and the choice of the customer trends.
   * @param client Request context.
   * @returns The token with its secret, shown once.
   * @throws {AppError} `FEATURE_DISABLED` (403) when the policy is off; `FORBIDDEN` (the same 403, the same fixed message) when the user is not a group administrator or the password is wrong; `VALIDATION_ERROR` when he chose the customer trends without the permission to read the customers' area; `CONFLICT` when the user already has ten live tokens; `UNAUTHENTICATED` (401) when his session was revoked while the token was made; `NOT_FOUND` if the user disappeared.
   */
  create(principal: AuthPrincipal, sessionId: ObjectId, body: CreateMcpTokenBody, client: ClientContext): Promise<CreatedMcpToken>;
  /**
   * Revokes one of the user's own tokens, always allowed to the owner (whatever the policy and his role).
   *
   * @param principal The authenticated user.
   * @param tokenId The token to revoke.
   * @param client Request context.
   * @throws {AppError} `NOT_FOUND` when it does not exist, is not his, or is already revoked or expired (the same answer for all of them).
   */
  revoke(principal: AuthPrincipal, tokenId: ObjectId, client: ClientContext): Promise<void>;
}

/** Collaborators of {@link createMcpTokensService}. */
export interface McpTokensServiceDeps {
  readonly config: Pick<Config, 'legacyPasswordPepper'>;
  readonly tokens: McpTokensRepository;
  /** The sessions: the one that creates the token is read again after the token is made, so a session revoked meanwhile leaves no token. */
  readonly sessions: Pick<SessionsRepository, 'findById'>;
  readonly users: Pick<UsersRepository, 'findLoginRecordById'>;
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  /** The security policy in memory: `mcpTokens` must be `enabled` to create a token. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const toView = (token: McpToken): McpTokenView => ({
  id: token.id.toHexString(),
  name: token.name,
  prefix: token.prefix,
  createdAt: token.createdAt.toISOString(),
  expiresAt: token.expiresAt.toISOString(),
  lastUsedAt: token.lastUsedAt === null ? null : token.lastUsedAt.toISOString(),
  customerTrends: hasCustomerTrends(token.scope),
});

/** The characters of a prefix after `fc_mcp_`, for the activity log (which redacts text that starts like a token). */
const hintOf = (prefix: string): string => prefix.slice(MCP_TOKEN_PREFIX.length);

/**
 * Builds the service of the MCP tokens.
 *
 * @param deps Repository, user and credential readers, policy, activity log, configuration and clock.
 */
export function createMcpTokensService(deps: McpTokensServiceDeps): McpTokensService {
  const { config, tokens, sessions, users, credentials, policy, activityLog } = deps;
  const date = (): Date => new Date(deps.now());
  const entry = (principal: AuthPrincipal, client: ClientContext) => ({
    category: 'security' as const,
    outcome: 'success' as const,
    actor: actorOf(principal),
    ...(principal.groupId === null ? {} : { groupId: principal.groupId }),
    requestId: client.requestId,
    ...(client.ip === null ? {} : { ip: client.ip }),
  });
  return {
    list: async (principal) => (await tokens.listLive(principal.userId, date())).map(toView),

    create: async (principal, sessionId, body, client) => {
      if ((await policy.get()).mcpTokens !== 'enabled') {
        throw new AppError('FEATURE_DISABLED', { message: 'MCP tokens are not enabled on this platform' });
      }
      const record = await users.findLoginRecordById(principal.userId);
      if (record === null) {
        throw new AppError('NOT_FOUND');
      }
      const stored = await credentials.find(principal.userId);
      const verification = await verifyUserPassword({
        password: body.password,
        legacyHash: record.legacyPasswordHash,
        credentials: stored?.passwordHash ? { passwordHash: stored.passwordHash, legacyHashFingerprint: stored.legacyHashFingerprint } : null,
        pepper: config.legacyPasswordPepper,
      });
      if (!verification.ok) {
        await activityLog.record({ ...entry(principal, client), outcome: 'failure', action: 'auth.passwordCheckFailed', resource: { type: 'user', id: principal.userId.toHexString() } });
        throw new AppError('FORBIDDEN');
      }
      // A role that is not a group administrator and a wrong password are the same answer (checked after the password, so the time does not tell them apart either).
      if (principal.role !== 'SA') {
        throw new AppError('FORBIDDEN');
      }
      // The customer trends are the owner's explicit choice, and only one who holds the permission to read that area may make it: a scope he could never use is not given.
      const customerTrends = body.customerTrends === true;
      if (customerTrends && !canUseCustomerTrends(principal)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'customerTrends', issue: 'notAllowed' }] });
      }
      const secret = generateSecret(MCP_TOKEN_PREFIX);
      const now = date();
      const days = body.expiresInDays ?? MCP_TOKEN_DEFAULT_DAYS;
      const created = await tokens.create({
        userId: principal.userId,
        name: body.name,
        hash: hashSecret(secret),
        prefix: secret.slice(0, MCP_TOKEN_PREFIX.length + MCP_TOKEN_HINT_LENGTH),
        createdAt: now,
        expiresAt: new Date(now.getTime() + days * DAY_MS),
        createdBySessionId: sessionId,
        credentialFingerprint: credentialFingerprint(record.legacyPasswordHash, stored?.passwordHash ?? null),
        scope: scopeOf(customerTrends),
      });
      if (created === null) {
        throw new AppError('CONFLICT', { message: `A user can have at most ${String(MAX_MCP_TOKENS_PER_USER)} live MCP tokens: revoke one first` });
      }
      const session = await sessions.findById(sessionId);
      if (session === null || session.revokedAt !== null) {
        // The session that asked was revoked while the token was being made (a logout, a password change): the token never lives.
        await tokens.revokeOwned(principal.userId, created.id, 'sessionRevoked', date());
        throw new AppError('UNAUTHENTICATED');
      }
      await activityLog.record({
        ...entry(principal, client),
        action: 'mcp.tokenCreated',
        resource: { type: 'mcpToken', id: created.id.toHexString() },
        metadata: { name: created.name, expiresInDays: days, keyHint: hintOf(created.prefix), customerTrends },
      });
      return { ...toView(created), token: secret };
    },

    revoke: async (principal, tokenId, client) => {
      const revoked = await tokens.revokeOwned(principal.userId, tokenId, 'revokedByOwner', date());
      if (revoked === null) {
        throw new AppError('NOT_FOUND');
      }
      await activityLog.record({
        ...entry(principal, client),
        action: 'mcp.tokenRevoked',
        resource: { type: 'mcpToken', id: revoked.id.toHexString() },
        metadata: { name: revoked.name, keyHint: hintOf(revoked.prefix) },
      });
    },
  };
}
