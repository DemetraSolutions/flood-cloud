import { ObjectId } from 'mongodb';
import type { ManagedGroupsRepository } from '../groups/groups.repository.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import { buildPrincipal } from '../../shared/security/scope/principal.ts';
import type { ComputeScopeDeps } from '../../shared/security/scope/scope.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import { isUmActive } from '../../shared/security/um-elevation.ts';
import { checkAccount } from '../auth/account-state.ts';
import type { McpTokensRepository } from '../mcp-tokens/mcp-tokens.repository.ts';
import type { OAuthGrantsRepository } from '../mcp-oauth/oauth-grants.repository.ts';
import { hasCustomerTrends } from '../mcp-oauth/oauth.constants.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';
import { readCredentialState } from '../mcp-tokens/credential-fingerprint.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { perimeterOf } from './stats.service.ts';
import type { StatsRevalidate } from './stats.service.ts';

/** Collaborators of {@link createStatsRevalidate}: the same ones the authentication of `/v1` reads. */
export interface StatsRevalidationDeps {
  readonly sessions: Pick<SessionsRepository, 'findById'>;
  /** The MCP tokens, read again for a request authenticated with one. */
  readonly mcpTokens: Pick<McpTokensRepository, 'findById'>;
  /** The OAuth grants, read again for a request authenticated with one. */
  readonly oauthGrants: Pick<OAuthGrantsRepository, 'findById'>;
  /** The security policy: a request of an MCP token or grant needs `mcpTokens` enabled. */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly users: Pick<UsersRepository, 'findAuthRecord' | 'findLegacyPasswordHash'>;
  /** The scrypt credentials, for the fingerprint of the password an MCP token was issued under. */
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  readonly groups: Pick<GroupsRepository, 'findAvailability' | 'findAccess' | 'resolveCluster'>;
  /** The group as the domain reads it, for the profiling window of the CRM a token was signed with. */
  readonly managedGroups: Pick<ManagedGroupsRepository, 'findById'>;
  /** Dealer groups and company places, for the scope. */
  readonly scope: ComputeScopeDeps;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the question a long statistics request asks again before its answer goes out, with the code paths of every other request: the credential is read (a session: revoked or expired ones are refused; an MCP token: revoked or expired ones, one of another user, and the policy turned off are refused, and only a group administrator keeps one), the account is checked as
 * the authentication does (`checkAccount`: the user active and allowed, the group available), the principal and its scope are rebuilt from the stored user (`buildPrincipal`), the group is resolved for him (`groupAccessFor`, which also says no
 * to a group out of his perimeter, and to a user whose scope is empty) and the statistics perimeter ({@link perimeterOf}) is compared with the places of the token. It changes nothing: it does not revoke the session, the next request of the user does.
 *
 * A credential that is not a session is also refused when the token says `customerData: 'full'`, in every family: only a session may be answered with the data of single customers. The permission asked again is the one of the family of the token: `stats:read` for a token of the statistics, `crm:read` for one of the CRM (R3). A CRM token of a credential that is not a backoffice session (the aggregated trends of the customers, the only thing
 * an MCP credential may ask of it) is also refused when the credential does not hold the scope `mcp:customer-trends`; every CRM token is refused when the profiling window of the group is no longer the one signed, and when what it includes exceeds what the caller holds now: contact-derived data without `contacts:read`, the margin without `stats:read`.
 *
 * @param deps Repositories, scope readers and the clock.
 * @returns The check: `true` only when the user may still have what the token asked for.
 */
export function createStatsRevalidate(deps: StatsRevalidationDeps): StatsRevalidate {
  const { sessions, mcpTokens, oauthGrants, policy, users, credentials, groups, managedGroups, scope } = deps;
  return async ({ credential, userId, token }) => {
    const now = deps.now();
    // The data of the customers is for the backoffice sessions alone: a credential that is not a session is never given a token that says `full`, whatever the family (the service would then answer with names and figures of single customers).
    if (credential.kind !== 'session' && token.customerData !== 'aggregate') {
      return false;
    }
    if (credential.kind !== 'session') {
      const found = credential.kind === 'mcp' ? await mcpTokens.findById(credential.id) : await oauthGrants.findById(credential.grantId);
      // The tokens never carry the UM modality, whatever the token of the call says; an expired one is as dead as a revoked one.
      if (found === null || found.revokedAt !== null || !found.userId.equals(userId) || found.expiresAt.getTime() <= now || token.um || (await policy.get()).mcpTokens !== 'enabled') {
        return false;
      }
      // The aggregated trends of the customers are for the credentials whose owner chose that scope, and only for them (the scope is part of the stored credential and never changes: ending it is revoking the credential).
      if (token.family === 'crm' && !hasCustomerTrends(found.scope)) {
        return false;
      }
      // The password changed since the token was made (also through the legacy), or is provisional now: the next request revokes the tokens, this answer is not given.
      const state = await readCredentialState(users, credentials, userId);
      if (state.mustChangePassword || state.fingerprint !== found.credentialFingerprint) {
        return false;
      }
    } else {
      const session = await sessions.findById(credential.id);
      // An expired session is as dead as a revoked one: the absolute lifetime of its family and its idle refresh window.
      if (session === null || session.revokedAt !== null || !session.userId.equals(userId) || session.familyExpiresAt.getTime() <= now || session.refreshExpiresAt.getTime() <= now) {
        return false;
      }
      if (token.um && !isUmActive(session.statsUmUntil, now)) {
        return false;
      }
    }
    const record = await users.findAuthRecord(userId);
    if ((await checkAccount(record?.user ?? null, groups)) !== null) {
      return false;
    }
    const { principal } = await buildPrincipal(record!.stored, scope);
    const required = token.family === 'crm' ? 'crm:read' : 'stats:read';
    if (principal.role !== token.actor.role || (credential.kind !== 'session' && principal.role !== 'SA') || !hasPermission(principal, required) || (await groupAccessFor(groups, principal, token.groupId)) === null) {
      return false;
    }
    if (token.crm !== undefined && ((token.crm.contactData && !hasPermission(principal, 'contacts:read')) || (token.crm.margin && !hasPermission(principal, 'stats:read')))) {
      return false;
    }
    // The window of the profiling is part of the question: if the group changed it while the call ran, the answer was computed on another window and is not given.
    if (token.crm !== undefined && (await managedGroups.findById(ObjectId.createFromHexString(token.groupId)))?.group.statsSettings.crmProfilingMonths !== token.crm.profilingMonths) {
      return false;
    }
    const perimeter = perimeterOf(principal.scope);
    if (perimeter === 'all') {
      return true;
    }
    const inside = new Set(perimeter);
    return token.places !== 'all' && token.places.every((place) => inside.has(place));
  };
}
