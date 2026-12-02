import type { ObjectId } from 'mongodb';
import type { ActivityActor, ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';

/** What {@link auditMcpTokensRevoked} records. */
export interface McpTokensRevoked {
  /** Who caused the revocation: the user himself, an administrator, or the system. */
  readonly actor: ActivityActor;
  /** Group of the owner, for the activity log scope. */
  readonly groupId?: ObjectId | null;
  /** What the tokens belong to, the resource of the entry: the user, or the group when the tokens of all its users were revoked. */
  readonly resource: { readonly type: 'user' | 'group'; readonly id: ObjectId };
  /** Reason code: the one of the sessions that were revoked at the same time (`passwordChanged`, `passwordReset`, `roleChanged`, `scopeChanged`, `statusChanged`, `permissionsChanged`, `userTrashed`, `logoutAll`, `groupSuspended`, `groupTrashed`...). */
  readonly reason: string;
  /** How many tokens were revoked (more than zero: nothing is written for none). */
  readonly count: number;
  readonly client: ClientContext;
}

/**
 * Writes the security event `mcp.tokensRevoked`: the tokens of a user were revoked together with his sessions. Nothing of the tokens is in it, only how many.
 *
 * @param activityLog The log.
 * @param event What happened.
 */
export async function auditMcpTokensRevoked(activityLog: ActivityLog, event: McpTokensRevoked): Promise<void> {
  const { requestId, ip } = event.client;
  await activityLog.record({
    category: 'security',
    action: 'mcp.tokensRevoked',
    outcome: 'success',
    actor: event.actor,
    ...(event.groupId == null ? {} : { groupId: event.groupId }),
    resource: { type: event.resource.type, id: event.resource.id.toHexString() },
    requestId,
    ...(ip === null ? {} : { ip }),
    metadata: { reason: event.reason, count: event.count },
  });
}
