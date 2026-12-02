import type { ClientSession, ObjectId } from 'mongodb';
import type { McpTokensRepository } from '../mcp-tokens/mcp-tokens.repository.ts';
import type { OAuthGrantsRepository } from './oauth-grants.repository.ts';

/**
 * The one revoker of every credential of the MCP surface: the personal tokens (`fc_mcp_`) and the OAuth grants (`fc_moa_`, `fc_mor_`). Every place that ends the sessions of a user (the change or reset of the password, the change of role, scope, status or permissions, the trash, the logout of every
 * session, the suspension or the trash of a group, the permanent delete of a user or of a group) takes this and not the repositories, so a new kind of credential is never forgotten by one of them: `composition.ts` builds it once and the unit test of the call sites checks that no service is given a repository instead.
 */
export interface McpCredentialsRevoker {
  /**
   * Revokes every live token and grant of a user.
   *
   * @param userId Owner.
   * @param reason Reason code, the one of the sessions that were revoked at the same time.
   * @param now Revocation time.
   * @param session Transaction the writes belong to, if any.
   * @returns How many credentials were revoked, tokens and grants together.
   */
  revokeAllOfUser(userId: ObjectId, reason: string, now: Date, session?: ClientSession): Promise<number>;
  /**
   * Revokes every live token and grant of several users at once (one batch of a suspended or trashed group).
   *
   * @param userIds Owners, at most one batch.
   * @param reason Reason code.
   * @param now Revocation time.
   * @param session Transaction the writes belong to.
   * @returns How many credentials were revoked.
   */
  revokeAllOfUsers(userIds: readonly ObjectId[], reason: string, now: Date, session: ClientSession): Promise<number>;
  /**
   * Deletes every token and grant of a user (the user was deleted for good).
   *
   * @param userId Owner.
   * @param session Transaction the writes belong to, if any.
   * @returns How many documents were deleted.
   */
  deleteAllOfUser(userId: ObjectId, session?: ClientSession): Promise<number>;
}

/**
 * Builds the revoker over the two repositories.
 *
 * @param tokens The personal tokens.
 * @param grants The OAuth grants.
 */
export function createMcpCredentialsRevoker(tokens: Pick<McpTokensRepository, 'revokeAllOfUser' | 'revokeAllOfUsers' | 'deleteAllOfUser'>, grants: Pick<OAuthGrantsRepository, 'revokeAllOfUser' | 'revokeAllOfUsers' | 'deleteAllOfUser'>): McpCredentialsRevoker {
  return {
    revokeAllOfUser: async (userId, reason, now, session) => (await tokens.revokeAllOfUser(userId, reason, now, session)) + (await grants.revokeAllOfUser(userId, reason, now, session)),
    revokeAllOfUsers: async (userIds, reason, now, session) => (await tokens.revokeAllOfUsers(userIds, reason, now, session)) + (await grants.revokeAllOfUsers(userIds, reason, now, session)),
    deleteAllOfUser: async (userId, session) => (await tokens.deleteAllOfUser(userId, session)) + (await grants.deleteAllOfUser(userId, session)),
  };
}
