import type { ActivityLog } from '../activity-log/activity-log.ts';
import { actorOf } from '../activity-log/actor.ts';
import type { ClientContext } from '../http/client-context.ts';
import { AppError } from '../http/errors.ts';
import type { CredentialsRepository } from '../../modules/users/credentials.repository.ts';
import type { UsersRepository } from '../../modules/users/users.repository.ts';
import { verifyUserPassword } from './password-verifier.ts';
import type { Secret } from './secret.ts';
import type { AuthPrincipal } from './scope/principal.ts';

/** Collaborators of {@link createPasswordRecheck}. */
export interface PasswordRecheckDeps {
  readonly users: Pick<UsersRepository, 'findLoginRecordById'>;
  readonly credentials: Pick<CredentialsRepository, 'find'>;
  readonly activityLog: ActivityLog;
  /** The pepper of the legacy password hashes (`LEGACY_PASSWORD_PEPPER`). */
  readonly pepper: Secret;
}

/**
 * Asks again for the password of the user who makes a sensitive operation. It resolves when the password is right.
 *
 * @param principal The authenticated user.
 * @param password The password sent with the request.
 * @param client Request context, for the event of a wrong password.
 * @throws {AppError} `NOT_FOUND` when the user no longer exists; `FORBIDDEN` (the same fixed answer for every refusal) when the password is wrong, after recording `auth.passwordCheckFailed`.
 */
export type PasswordRecheck = (principal: Pick<AuthPrincipal, 'userId' | 'role' | 'groupId'>, password: string, client: ClientContext) => Promise<void>;

/**
 * Builds the check of the current password of a user that the sensitive operations (the management of the platform integrators) ask for on top of the session: a stolen session is not enough to give an integrator access.
 * It is the check of the creation of an MCP token, shared: a wrong password is recorded (`auth.passwordCheckFailed`, never the password) and refused with the fixed `403`.
 *
 * @param deps User and credential readers, activity log and the pepper.
 * @returns The check.
 */
export function createPasswordRecheck(deps: PasswordRecheckDeps): PasswordRecheck {
  const { users, credentials, activityLog, pepper } = deps;
  return async (principal, password, client) => {
    const record = await users.findLoginRecordById(principal.userId);
    if (record === null) {
      throw new AppError('NOT_FOUND');
    }
    const stored = await credentials.find(principal.userId);
    const verification = await verifyUserPassword({
      password,
      legacyHash: record.legacyPasswordHash,
      credentials: stored?.passwordHash ? { passwordHash: stored.passwordHash, legacyHashFingerprint: stored.legacyHashFingerprint } : null,
      pepper,
    });
    if (!verification.ok) {
      await activityLog.record({
        category: 'security',
        outcome: 'failure',
        action: 'auth.passwordCheckFailed',
        actor: actorOf(principal),
        ...(principal.groupId === null ? {} : { groupId: principal.groupId }),
        resource: { type: 'user', id: principal.userId.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
      });
      throw new AppError('FORBIDDEN');
    }
  };
}
