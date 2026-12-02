import type { ObjectId } from 'mongodb';
import type { ActivityActor, ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { isRole } from '../../shared/security/rbac/permissions.ts';
import { auditMcpTokensRevoked } from '../mcp-tokens/mcp-tokens.audit.ts';
import type { McpCredentialsRevoker } from './mcp-credentials.ts';
import type { OAuthGrant, OAuthGrantsRepository } from './oauth-grants.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';

/** Collaborators of {@link createGrantEvents}. */
export interface GrantEventsDeps {
  readonly grants: Pick<OAuthGrantsRepository, 'revoke'>;
  readonly revoker: Pick<McpCredentialsRevoker, 'revokeAllOfUser'>;
  readonly users: Pick<UsersRepository, 'findAuthRecord'>;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** What ends a grant on the server's initiative, and the event that says so. */
export interface GrantEvents {
  /**
   * Revokes a grant (when it is still live) and records `mcp.oauthGrantRevoked` for the request that actually revoked it.
   *
   * @param grant The grant.
   * @param reason Reason code.
   * @param client Request context.
   * @returns Whether this call revoked it.
   */
  revoke(grant: OAuthGrant, reason: string, client: ClientContext): Promise<boolean>;
  /**
   * Revokes a grant because a credential of it was replayed (an authorization code seen twice, a refresh token rotated long ago) and records the alert `action` for the request that actually revoked it.
   *
   * @param action `mcp.oauthCodeReuse` or `mcp.oauthRefreshReuse`.
   */
  revokeForReuse(grant: OAuthGrant, action: 'mcp.oauthCodeReuse' | 'mcp.oauthRefreshReuse', client: ClientContext): Promise<void>;
  /**
   * Revokes every MCP credential of the user of a grant whose password changed behind the hooks (the legacy) and records the bulk event.
   *
   * @param grant One grant of the user.
   * @param client Request context.
   */
  revokeAllOfUserOf(grant: OAuthGrant, client: ClientContext): Promise<void>;
}

/**
 * Builds the revocations the OAuth server makes by itself. Every event is written by the one request that really revoked (a concurrent request that finds the grant already revoked writes nothing), carries the user as the actor (the replayer of a code or of a token is not known) and never carries a
 * token, a code or a hash.
 *
 * @param deps Repositories, revoker, activity log and clock.
 */
export function createGrantEvents(deps: GrantEventsDeps): GrantEvents {
  const { grants, revoker, users, activityLog } = deps;
  /** The user of a grant as the actor of an event, with the group he belongs to. */
  const ownerOf = async (userId: ObjectId): Promise<{ actor: ActivityActor; groupId?: ObjectId }> => {
    const record = await users.findAuthRecord(userId);
    return { actor: { kind: 'user', id: userId, ...(isRole(record?.user.role) ? { role: record.user.role } : {}) }, ...(record?.stored.groupId == null ? {} : { groupId: record.stored.groupId }) };
  };
  const request = (client: ClientContext) => ({ requestId: client.requestId, ...(client.ip === null ? {} : { ip: client.ip }) });
  return {
    revoke: async (grant, reason, client) => {
      if (!(await grants.revoke(grant.id, reason, new Date(deps.now())))) {
        return false;
      }
      await activityLog.record({ category: 'security', action: 'mcp.oauthGrantRevoked', outcome: 'success', ...(await ownerOf(grant.userId)), resource: { type: 'mcpOAuthGrant', id: grant.id.toHexString() }, ...request(client), metadata: { reason, clientName: grant.clientName } });
      return true;
    },

    revokeForReuse: async (grant, action, client) => {
      if (await grants.revoke(grant.id, action === 'mcp.oauthCodeReuse' ? 'codeReuse' : 'refreshReuse', new Date(deps.now()))) {
        await activityLog.record({ category: 'security', action, outcome: 'denied', ...(await ownerOf(grant.userId)), resource: { type: 'mcpOAuthGrant', id: grant.id.toHexString() }, ...request(client), metadata: { clientName: grant.clientName } });
      }
    },

    revokeAllOfUserOf: async (grant, client) => {
      const count = await revoker.revokeAllOfUser(grant.userId, 'passwordChanged', new Date(deps.now()));
      if (count > 0) {
        const { groupId } = await ownerOf(grant.userId);
        await auditMcpTokensRevoked(activityLog, { actor: { kind: 'system' }, ...(groupId === undefined ? {} : { groupId }), resource: { type: 'user', id: grant.userId }, reason: 'passwordChanged', count, client });
      }
    },
  };
}
