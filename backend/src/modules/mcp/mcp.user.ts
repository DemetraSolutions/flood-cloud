import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import { buildPrincipal } from '../../shared/security/scope/principal.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ComputeScopeDeps } from '../../shared/security/scope/scope.ts';
import type { SecurityPolicyProvider } from '../../shared/security/security-policy.ts';
import { checkAccount } from '../auth/account-state.ts';
import { readCredentialState } from '../mcp-tokens/credential-fingerprint.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';

/** Why a user may not have what an MCP credential (a personal token or an OAuth grant) gives right now. */
export type McpUserDenial = 'policyDisabled' | 'userDenied' | 'roleNotAllowed' | 'passwordChangeRequired' | 'passwordChanged' | 'scopeMissing';

/** The stored user and his credentials, as the authentication of the backoffice reads them. */
export type McpUserRecord = Awaited<ReturnType<UsersRepository['findAuthRecord']>>;

/** Collaborators of {@link checkMcpUser}. */
export interface McpUserDeps {
  readonly users: Pick<UsersRepository, 'findLegacyPasswordHash'>;
  /** The scrypt credentials: the fingerprint of the password and the flag of the provisional one. */
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  readonly groups: Pick<GroupsRepository, 'findAvailability'>;
  /** Dealer groups and company places, for the scope computed on every request. */
  readonly scope: ComputeScopeDeps;
  /** The security policy: `mcpTokens` must be `enabled` (the one switch that governs the personal tokens and the OAuth connections). */
  readonly policy: Pick<SecurityPolicyProvider, 'get'>;
  readonly logger: Logger;
}

/** What {@link checkMcpUser} found. */
export interface McpUserCheck {
  /** `null` when the user may use the credential. */
  readonly denial: McpUserDenial | null;
  /** The principal rebuilt from the stored user (present when the user exists and his account is allowed). */
  readonly principal: AuthPrincipal | null;
}

/**
 * The one question every MCP credential asks again, on every use: the policy `mcpTokens` is enabled, the user still exists, is active, is not in the trash and has his group available (`checkAccount`), is a group administrator (`SA`) now, has no provisional
 * password, has the password the credential was made under (the fingerprint: the legacy may change a password without any hook seeing it) and still has `stats:read`. The checks run in this order and the first failure is the answer; the principal and the scope are rebuilt from the stored user
 * (never from the credential). Used by `/mcp` for the personal tokens and the OAuth access tokens and by the token endpoint of the OAuth server for the code and the refresh token, so the same credential is never judged by two different rules.
 *
 * @param deps Readers, policy and logger.
 * @param record The stored user, already read by the caller (`null` when it does not exist).
 * @param userId The user the credential belongs to.
 * @param fingerprint The fingerprint of the password the credential was made under (`null` for a credential that has none: it never matches).
 * @returns The denial, or `null`, and the principal.
 */
export async function checkMcpUser(deps: McpUserDeps, record: McpUserRecord, userId: Parameters<typeof readCredentialState>[2], fingerprint: string | null): Promise<McpUserCheck> {
  if ((await deps.policy.get()).mcpTokens !== 'enabled') {
    return { denial: 'policyDisabled', principal: null };
  }
  if ((await checkAccount(record?.user ?? null, deps.groups)) !== null) {
    return { denial: 'userDenied', principal: null };
  }
  const { principal, anomalies } = await buildPrincipal(record!.stored, deps.scope);
  if (anomalies.length > 0) {
    deps.logger.warn('scope anomaly', { userId: userId.toHexString(), anomalies });
  }
  if (principal.role !== 'SA') {
    return { denial: 'roleNotAllowed', principal };
  }
  const credential = await readCredentialState(deps.users, deps.credentials, userId);
  if (credential.mustChangePassword) {
    // A provisional password is not a password a credential may outlive (defence in depth: such a user cannot create one).
    return { denial: 'passwordChangeRequired', principal };
  }
  if (credential.fingerprint !== fingerprint) {
    return { denial: 'passwordChanged', principal };
  }
  return { denial: principal.permissions.has('stats:read') ? null : 'scopeMissing', principal };
}
