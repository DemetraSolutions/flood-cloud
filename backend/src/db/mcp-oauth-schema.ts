import type { IndexSpec } from './collections.ts';

/** Most live OAuth grants (not revoked, not expired) one user may have at the same time, apart from his personal tokens; the slots of the unique index below are numbered `0` to this value minus one. */
export const MAX_MCP_OAUTH_GRANTS_PER_USER = 10;

/** Days a revoked or expired grant is kept for the support before the TTL removes it. */
export const MCP_OAUTH_GRANT_RETENTION_DAYS = 90;

/** Most refresh hashes of a grant that are kept for the detection of the reuse of a rotated token (one an hour for the 30 days of a grant is 720). */
export const MAX_REFRESH_HASHES_PER_GRANT = 1000;

/**
 * Indexes of `common.mcpOAuthClients` (the clients Claude registered dynamically, RFC 7591; public clients, no secret is ever stored):
 * - the unique `clientId`, the lookup of every authorization and token request;
 * - the TTL on `purgeAt`: a client never used goes after 24 hours, a used one 90 days after its last use.
 */
export const MCP_OAUTH_CLIENTS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'clientId_1', key: { clientId: 1 }, unique: true },
  { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
]);

/**
 * Indexes of `common.mcpOAuthRequests` (the authorization requests waiting for the consent of the user, ten minutes at most, single use):
 * - the unique hash of the request id, the lookup of the consent page;
 * - the TTL on `purgeAt`.
 */
export const MCP_OAUTH_REQUESTS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'idHash_1', key: { idHash: 1 }, unique: true },
  { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
]);

/**
 * Indexes of `common.mcpOAuthGrants` (what a user consented to: the code, the access token and the rotating refresh token of a client, hashes only):
 * - the unique hashes of the code, of the access token and of the current refresh token (partial: a grant has them only once they exist), the lookups of the token endpoint and of `/mcp`;
 * - the multikey index of the refresh tokens already rotated, which tells a replayed token from an unknown one;
 * - the grants of a user (`userId`, `revokedAt`, `expiresAt`): the list, the revocation of all of them and the count of the live ones;
 * - **at most {@link MAX_MCP_OAUTH_GRANTS_PER_USER} live grants per user, guaranteed by the database**: a live grant holds a `slot` and the partial unique index `userId` + `slot` refuses an eleventh, however many consents run at the same time;
 * - the TTL on `purgeAt`, the end of the retention.
 */
export const MCP_OAUTH_GRANTS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'codeHash_1', key: { codeHash: 1 }, unique: true },
  { name: 'accessHash_1', key: { accessHash: 1 }, unique: true, partialFilterExpression: Object.freeze({ accessHash: Object.freeze({ $type: 'string' }) }) },
  { name: 'refreshHash_1', key: { refreshHash: 1 }, unique: true, partialFilterExpression: Object.freeze({ refreshHash: Object.freeze({ $type: 'string' }) }) },
  { name: 'previousRefreshHashes_1', key: { previousRefreshHashes: 1 } },
  { name: 'userId_1_revokedAt_1_expiresAt_1', key: { userId: 1, revokedAt: 1, expiresAt: 1 } },
  { name: 'userId_1_slot_1', key: { userId: 1, slot: 1 }, unique: true, partialFilterExpression: Object.freeze({ slot: Object.freeze({ $exists: true }) }) },
  { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
]);
