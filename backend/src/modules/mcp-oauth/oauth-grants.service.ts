import type { ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { OAuthGrant, OAuthGrantsRepository } from './oauth-grants.repository.ts';
import { hasCustomerTrends } from './oauth.constants.ts';
import { describeRedirect } from './oauth.redirects.ts';
import type { RedirectDescription } from './oauth.redirects.ts';

/** A connected app as its owner sees it: never a token, a hash or a code. */
export interface OAuthGrantView {
  readonly id: string;
  /** The name the client declared, cleaned: **not verified** by Flood. */
  readonly clientName: string;
  /** Where the answers of the authorization went: a site, or a program on the computer of the user. */
  readonly redirect: RedirectDescription;
  readonly createdAt: string;
  /** `null` for an app that never used its access token. Written at most once a minute. */
  readonly lastUsedAt: string | null;
  /** The absolute end of the connection. */
  readonly expiresAt: string;
  /** Whether the user also gave the app the aggregated trends of the customers (`mcp:customer-trends`). `false` for every connection made before the scope existed. */
  readonly customerTrends: boolean;
}

/** The apps a user connected to the MCP server (OAuth grants). */
export interface OAuthGrantsService {
  /**
   * Lists the live connections of the user: always allowed to the owner, whatever the policy and his role, so he can see and end what he has.
   *
   * @param principal The authenticated user.
   * @returns At most ten, newest first.
   */
  list(principal: AuthPrincipal): Promise<OAuthGrantView[]>;
  /**
   * Ends one of the own connections: its access token and its refresh token stop working at once. Always allowed to the owner.
   *
   * @param principal The authenticated user.
   * @param grantId The grant.
   * @param client Request context.
   * @throws {AppError} `NOT_FOUND` when it does not exist, is not his, or is already revoked or expired (the same answer for all of them).
   */
  revoke(principal: AuthPrincipal, grantId: ObjectId, client: ClientContext): Promise<void>;
}

/** Collaborators of {@link createOAuthGrantsService}. */
export interface OAuthGrantsServiceDeps {
  readonly grants: Pick<OAuthGrantsRepository, 'listLive' | 'revokeOwned'>;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const toView = (grant: OAuthGrant): OAuthGrantView => ({
  id: grant.id.toHexString(),
  clientName: grant.clientName,
  redirect: describeRedirect(grant.redirectUri),
  createdAt: grant.createdAt.toISOString(),
  lastUsedAt: grant.lastUsedAt === null ? null : grant.lastUsedAt.toISOString(),
  expiresAt: grant.expiresAt.toISOString(),
  customerTrends: hasCustomerTrends(grant.scope),
});

/**
 * Builds the service of the connected apps of the profile.
 *
 * @param deps Repository, activity log and clock.
 */
export function createOAuthGrantsService(deps: OAuthGrantsServiceDeps): OAuthGrantsService {
  const { grants, activityLog } = deps;
  return {
    list: async (principal) => (await grants.listLive(principal.userId, new Date(deps.now()))).map(toView),

    revoke: async (principal, grantId, client) => {
      const revoked = await grants.revokeOwned(principal.userId, grantId, 'revokedByOwner', new Date(deps.now()));
      if (revoked === null) {
        throw new AppError('NOT_FOUND');
      }
      await activityLog.record({
        category: 'security',
        outcome: 'success',
        actor: actorOf(principal),
        ...(principal.groupId === null ? {} : { groupId: principal.groupId }),
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        action: 'mcp.oauthGrantRevoked',
        resource: { type: 'mcpOAuthGrant', id: revoked.id.toHexString() },
        metadata: { reason: 'revokedByOwner', clientName: revoked.clientName },
      });
    },
  };
}
