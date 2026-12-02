import type { IndexSpec } from './collections.ts';

/** Most live tokens (not revoked, not expired) one user may have at the same time; the slots of the unique index below are numbered `0` to this value minus one. */
export const MAX_MCP_TOKENS_PER_USER = 10;

/** Days a revoked or expired MCP token document is kept for the support (the TTL runs on `purgeAt`, which is the end of the token or its revocation plus this retention). */
export const MCP_TOKEN_RETENTION_DAYS = 90;

/**
 * Indexes of `common.mcpTokens` (the personal tokens of the MCP server of the statistics, hashes only):
 * - the unique hash, the lookup of every request to `/mcp`;
 * - the tokens of a user (`userId`, `revokedAt`, `expiresAt`): the list, the revocation of all of them and the count of the live ones;
 * - **at most {@link MAX_MCP_TOKENS_PER_USER} live tokens per user, guaranteed by the database**: a live token holds a `slot` (0 to 9) and the partial unique index `userId` + `slot` refuses an eleventh,
 *   however many creations run at the same time; a revoked token loses its slot, and so does an expired one when the next token is created;
 * - the TTL on `purgeAt`, the end of the retention.
 */
export const MCP_TOKENS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'hash_1', key: { hash: 1 }, unique: true },
  { name: 'userId_1_revokedAt_1_expiresAt_1', key: { userId: 1, revokedAt: 1, expiresAt: 1 } },
  { name: 'userId_1_slot_1', key: { userId: 1, slot: 1 }, unique: true, partialFilterExpression: Object.freeze({ slot: Object.freeze({ $exists: true }) }) },
  { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
]);
