import type { IndexSpec } from './collections.ts';

/** Most keys (not revoked, not expired) an integrator may have at the same time: two, so a key can be rotated without a gap. */
export const MAX_ACTIVE_INTEGRATOR_KEYS = 2;

/** Longest life of an integrator key: two years. */
export const MAX_INTEGRATOR_KEY_LIFETIME_DAYS = 730;

/** Seconds an integrator access token lives. */
export const INTEGRATOR_TOKEN_TTL_SECONDS = 300;

/**
 * Indexes of `common.integrators` (the platform integrators, third parties that integrate through `/partner/v1`):
 * the unique lowercase name (two integrators cannot be told apart by a group administrator) and the registry, newest first.
 */
export const INTEGRATORS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'nameKey_1', key: { nameKey: 1 }, unique: true },
  { name: 'status_1_createdAt_-1', key: { status: 1, createdAt: -1 } },
]);

/**
 * Indexes of `common.integratorGrants` (what a group granted to an integrator):
 * - **one active grant per integrator and group, guaranteed by the database** (partial unique index on the active ones; a revoked grant stays for the history and a new one can be made);
 * - the grants of a group, newest first (the list of the group administrator);
 * - the active grants of an integrator (`GET /partner/v1/me`).
 */
export const INTEGRATOR_GRANTS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'integratorId_1_groupId_1_active', key: { integratorId: 1, groupId: 1 }, unique: true, partialFilterExpression: Object.freeze({ status: 'active' }) },
  { name: 'groupId_1_createdAt_-1', key: { groupId: 1, createdAt: -1 } },
  { name: 'integratorId_1_status_1', key: { integratorId: 1, status: 1 } },
]);

/**
 * Indexes of `common.integratorTokens` (access tokens as SHA-256 hashes in `_id`): the TTL on `expiresAt` and the tokens of an integrator (the clean-up when a key is revoked).
 */
export const INTEGRATOR_TOKENS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  { name: 'integratorId_1_kid_1', key: { integratorId: 1, kid: 1 } },
]);

/**
 * Indexes of `common.integratorProofJtis` (`_id` is `integratorId|jti` of a DPoP proof of a write on `/partner/v1`, so a proof works once per integrator): the TTL on `expiresAt`, the end of the window in which the proof could still be accepted plus a margin.
 * The purge is global (the TTL of MongoDB), never per group.
 */
export const INTEGRATOR_PROOF_JTIS_INDEXES: readonly IndexSpec[] = Object.freeze([{ name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);

/** Indexes of `common.integratorAssertionJtis` (`_id` is `integratorId|jti`, so an assertion works once): the TTL on `expiresAt`. */
export const INTEGRATOR_ASSERTION_JTIS_INDEXES: readonly IndexSpec[] = Object.freeze([{ name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);
