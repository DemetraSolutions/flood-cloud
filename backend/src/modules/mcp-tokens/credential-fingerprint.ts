import { createHash } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';

/**
 * The fingerprint of the password a user has now: SHA-256 (hex) of the legacy hash when there is one (while the legacy coexists it changes with every change of the password, by Flood Cloud or by the legacy: D-11),
 * otherwise of the scrypt hash. A token carries the fingerprint of the moment it was created: a different one now means the password changed behind the back of the hooks. Never stored apart from the token, never logged.
 *
 * @param legacyHash The legacy password hash, or `null`.
 * @param passwordHash The scrypt hash of `userCredentials`, or `null`.
 */
export function credentialFingerprint(legacyHash: string | null, passwordHash: string | null): string {
  return createHash('sha256').update(legacyHash !== null ? `legacy:${legacyHash}` : `scrypt:${passwordHash ?? ''}`, 'utf8').digest('hex');
}

/** What {@link readCredentialState} reads. */
export interface CredentialState {
  /** The fingerprint of the password the user has now. */
  readonly fingerprint: string;
  /** Whether the user still has to replace a provisional password. */
  readonly mustChangePassword: boolean;
}

/**
 * Reads, for a user, the fingerprint of his password and whether he must replace it.
 *
 * @param users Reader of the legacy hash.
 * @param credentials Reader of the scrypt credentials.
 * @param userId The user.
 */
export async function readCredentialState(users: Pick<UsersRepository, 'findLegacyPasswordHash'>, credentials: Pick<CredentialsRepository, 'find'>, userId: ObjectId): Promise<CredentialState> {
  const [legacy, stored] = await Promise.all([users.findLegacyPasswordHash(userId), credentials.find(userId)]);
  return { fingerprint: credentialFingerprint(legacy, stored?.passwordHash ?? null), mustChangePassword: stored?.mustChangePassword === true };
}
