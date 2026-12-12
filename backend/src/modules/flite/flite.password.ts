import { legacyPasswordHash } from '../../shared/security/legacy-password.ts';
import type { Secret } from '../../shared/security/secret.ts';

/**
 * The hash of the password of an fLite account, in the format the legacy fLite server verifies at login: HMAC-SHA512 of the password with one global pepper, in lowercase hexadecimal.
 *
 * SECURITY NOTE: this is a weak, legacy format (a fast keyed hash with a single pepper shared by every account, no per-account salt, no work factor). It is kept ONLY for compatibility, because the fLite app keeps logging in
 * against the legacy server, which reads this very field. It must never be used for anything else, and it goes away with the legacy server (the new accounts of the backoffice use scrypt). The pepper is `FLITE_PASSWORD_PEPPER`
 * and is never logged.
 *
 * @param password The plain-text password, as typed (it is not normalized: the legacy server hashes it as received).
 * @param pepper The pepper of the fLite password hashes.
 * @returns 128 lowercase hexadecimal characters.
 */
export function fliteLegacyPasswordHash(password: string, pepper: Secret): string {
  return legacyPasswordHash(password, pepper);
}
