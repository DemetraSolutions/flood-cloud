import { MongoServerError } from 'mongodb';
import type { ClientSession, Collection, ObjectId } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import type { Databases } from '../../db/databases.ts';
import { MAX_MCP_OAUTH_GRANTS_PER_USER, MAX_REFRESH_HASHES_PER_GRANT, MCP_OAUTH_GRANT_RETENTION_DAYS } from '../../db/mcp-oauth-schema.ts';

const DAY_MS = 86_400_000;

/** Minimum interval between two updates of `lastUsedAt` of a grant, in milliseconds. */
export const OAUTH_LAST_USED_RESOLUTION_MS = 60_000;

/** What a user consented to, as the repository hands it out. The hashes are for the checks of the server alone: no response, log or event ever carries them. */
export interface OAuthGrant {
  readonly id: ObjectId;
  /** The user who consented. The group is never stored: every request reads the user again. */
  readonly userId: ObjectId;
  readonly clientId: string;
  /** The name the client declared when the grant was made (a copy: the client may be gone). */
  readonly clientName: string;
  /** The redirect URI of the authorization request: the token request must present exactly it. */
  readonly redirectUri: string;
  readonly codeChallenge: string;
  /** The resource the tokens are for (checked again on every request to `/mcp`). */
  readonly resource: string;
  readonly scope: string;
  readonly createdAt: Date;
  /** The absolute end of the grant. */
  readonly expiresAt: Date;
  readonly codeHash: string;
  readonly codeExpiresAt: Date;
  /** When the code was exchanged, `null` while it was not (a code seen again is a replay). */
  readonly codeUsedAt: Date | null;
  /** SHA-256 of the current access token, `null` until the code is exchanged. */
  readonly accessHash: string | null;
  readonly accessExpiresAt: Date | null;
  /** SHA-256 of the current refresh token, `null` until the code is exchanged. */
  readonly refreshHash: string | null;
  /** When the pair of tokens was last rotated, `null` for a grant never refreshed. */
  readonly rotatedAt: Date | null;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
  /** The session of the user that approved the grant (a trace for the support). */
  readonly createdBySessionId: ObjectId;
  /** Fingerprint of the password the user had at the consent: a different one now means the password changed without a hook seeing it. Never in a response. */
  readonly credentialFingerprint: string;
}

/** Input of {@link OAuthGrantsRepository.create}. */
export type NewOAuthGrant = Pick<OAuthGrant, 'userId' | 'clientId' | 'clientName' | 'redirectUri' | 'codeChallenge' | 'resource' | 'scope' | 'createdAt' | 'expiresAt' | 'codeHash' | 'codeExpiresAt' | 'createdBySessionId' | 'credentialFingerprint'>;

/** The tokens a grant is given when its code is exchanged or its refresh token rotated. */
export interface OAuthTokenHashes {
  readonly accessHash: string;
  readonly accessExpiresAt: Date;
  readonly refreshHash: string;
  readonly now: Date;
}

/** What a refresh token hash is: the current one, or one already rotated (and whether it is the latest of those). */
export type RefreshLookup =
  | { readonly kind: 'current'; readonly grant: OAuthGrant }
  | { readonly kind: 'rotated'; readonly grant: OAuthGrant; readonly latest: boolean };

/** The grants of the OAuth server (`common.mcpOAuthGrants`). */
export interface OAuthGrantsRepository {
  /**
   * Stores a new grant if the user has fewer than {@link MAX_MCP_OAUTH_GRANTS_PER_USER} live ones. The cap is held by the database (a live grant takes a slot, a unique partial index refuses an eleventh), so it holds under any number of concurrent consents. The slots
   * of the grants that ended (expired, or never exchanged within the life of their code) are freed first.
   *
   * @param input The grant, with the hash of its code.
   * @returns The stored grant, or `null` when the user already has the maximum number of live grants.
   */
  create(input: NewOAuthGrant): Promise<OAuthGrant | null>;
  /** @param hash SHA-256 of an authorization code. @returns The grant in any state, or `null`. */
  findByCodeHash(hash: string): Promise<OAuthGrant | null>;
  /** @param hash SHA-256 of an access token. @returns The grant in any state, or `null`. */
  findByAccessHash(hash: string): Promise<OAuthGrant | null>;
  /** @param hash SHA-256 of a refresh token. @returns The grant it belongs to, told apart as current or already rotated; `null` when unknown. */
  findByRefreshHash(hash: string): Promise<RefreshLookup | null>;
  /** @param id Id of a grant. @returns The grant in any state, or `null` (a long request asks again whether its grant is still good). */
  findById(id: ObjectId): Promise<OAuthGrant | null>;
  /**
   * @param userId Owner.
   * @param now Current time.
   * @returns The live grants (not revoked, not expired, code exchanged) of the user, newest first: at most {@link MAX_MCP_OAUTH_GRANTS_PER_USER}.
   */
  listLive(userId: ObjectId, now: Date): Promise<OAuthGrant[]>;
  /**
   * Exchanges the code of a grant, atomically: only the one call that finds the code unused, not expired and the grant live gets it, and the first pair of tokens is stored with it.
   *
   * @param id The grant.
   * @param codeHash SHA-256 of the code.
   * @param tokens The hashes of the first pair of tokens.
   * @returns The grant as it is now, or `null` when the code was not exchangeable (used, expired, revoked: a concurrent exchange loses here).
   */
  exchangeCode(id: ObjectId, codeHash: string, tokens: OAuthTokenHashes): Promise<OAuthGrant | null>;
  /**
   * Rotates the tokens of a grant, atomically, only if `currentRefreshHash` is still its current refresh token and the grant is live: the previous access token stops working at once, and the refresh token just used is kept for the detection of its reuse.
   *
   * @param id The grant.
   * @param currentRefreshHash The refresh token being exchanged.
   * @param tokens The hashes of the new pair.
   * @returns The grant as it is now, or `null` when it was not rotatable (a concurrent rotation won).
   */
  rotate(id: ObjectId, currentRefreshHash: string, tokens: OAuthTokenHashes): Promise<OAuthGrant | null>;
  /**
   * Revokes a live grant.
   *
   * @param id The grant.
   * @param reason Reason code.
   * @param now Revocation time.
   * @returns Whether this call revoked it (`false` when it already was).
   */
  revoke(id: ObjectId, reason: string, now: Date): Promise<boolean>;
  /**
   * Revokes one live grant of a user, only if it is his.
   *
   * @returns The grant as it was, or `null` when it does not exist, is not the user's or is already revoked or expired.
   */
  revokeOwned(userId: ObjectId, id: ObjectId, reason: string, now: Date): Promise<OAuthGrant | null>;
  /** Revokes every live grant of a user (the moment his sessions are revoked). @returns How many grants were revoked. */
  revokeAllOfUser(userId: ObjectId, reason: string, now: Date, session?: ClientSession): Promise<number>;
  /** Revokes every live grant of several users at once (the whole group of a suspended or trashed group, in batches). @returns How many grants were revoked. */
  revokeAllOfUsers(userIds: readonly ObjectId[], reason: string, now: Date, session: ClientSession): Promise<number>;
  /** Deletes every grant of a user (the user was deleted for good). @returns How many documents were deleted. */
  deleteAllOfUser(userId: ObjectId, session?: ClientSession): Promise<number>;
  /** Sets `lastUsedAt`. The caller throttles it ({@link OAUTH_LAST_USED_RESOLUTION_MS}). */
  touch(id: ObjectId, at: Date): Promise<void>;
}

interface GrantDocument extends Omit<OAuthGrant, 'id' | 'codeUsedAt' | 'accessHash' | 'accessExpiresAt' | 'refreshHash' | 'rotatedAt' | 'lastUsedAt' | 'revokedAt' | 'revokedReason'> {
  _id: ObjectId;
  codeUsedAt: Date | null;
  accessHash: string | null;
  accessExpiresAt: Date | null;
  refreshHash: string | null;
  /** Every refresh hash the grant had before the current one (oldest first), kept for the detection of replays. */
  previousRefreshHashes: string[];
  rotatedAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  /** Held while the grant is live (see `MCP_OAUTH_GRANTS_INDEXES`); removed on revocation. */
  slot?: number;
  purgeAt: Date;
}

const toGrant = (document: GrantDocument): OAuthGrant => ({
  id: document._id,
  userId: document.userId,
  clientId: document.clientId,
  clientName: document.clientName,
  redirectUri: document.redirectUri,
  codeChallenge: document.codeChallenge,
  resource: document.resource,
  scope: document.scope,
  createdAt: document.createdAt,
  expiresAt: document.expiresAt,
  codeHash: document.codeHash,
  codeExpiresAt: document.codeExpiresAt,
  codeUsedAt: document.codeUsedAt,
  accessHash: document.accessHash,
  accessExpiresAt: document.accessExpiresAt,
  refreshHash: document.refreshHash,
  rotatedAt: document.rotatedAt,
  lastUsedAt: document.lastUsedAt,
  revokedAt: document.revokedAt,
  revokedReason: document.revokedReason,
  createdBySessionId: document.createdBySessionId,
  credentialFingerprint: document.credentialFingerprint,
});

/** Whether a write failed on the unique index of the slots (another consent took the slot first). */
const isSlotTaken = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000 && /userId_1_slot_1/.test(error.message);

/**
 * Creates the repository of the OAuth grants over `common.mcpOAuthGrants`. The hashes never leave it except in the grant it returns.
 *
 * @param databases Database accessor.
 */
export function createOAuthGrantsRepository(databases: Databases): OAuthGrantsRepository {
  const grants = (): Collection<GrantDocument> => databases.common().collection<GrantDocument>('mcpOAuthGrants');
  /** A grant that works: not revoked, not past its end and whose code was exchanged. */
  const live = (now: Date) => ({ revokedAt: null, expiresAt: { $gt: now }, codeUsedAt: { $ne: null } });
  const revocation = (reason: string, now: Date) => ({
    $set: { revokedAt: now, revokedReason: reason, purgeAt: new Date(now.getTime() + MCP_OAUTH_GRANT_RETENTION_DAYS * DAY_MS) },
    $unset: { slot: '' as const },
  });
  /** What a grant that is not revoked and not past its end can still be asked: a code not exchanged yet counts (it is revoked at once when its code expired). */
  const notEnded = (now: Date) => ({ revokedAt: null, expiresAt: { $gt: now } });
  const tokenFields = (tokens: OAuthTokenHashes) => ({ accessHash: tokens.accessHash, accessExpiresAt: tokens.accessExpiresAt, refreshHash: tokens.refreshHash, lastUsedAt: tokens.now });
  return {
    create: async (input) => {
      // The grants that ended still hold their slot, and so do the ones whose code nobody exchanged in time: free them, so the user is not blocked by consents that no longer work.
      await grants().updateMany({ userId: input.userId, slot: { $exists: true }, $or: [{ expiresAt: { $lte: input.createdAt } }, { codeUsedAt: null, codeExpiresAt: { $lte: input.createdAt } }] }, { $unset: { slot: '' } });
      for (;;) {
        const taken = new Set((await grants().find({ userId: input.userId, slot: { $exists: true } }, { projection: { slot: 1 }, limit: MAX_MCP_OAUTH_GRANTS_PER_USER }).toArray()).map((document) => document.slot));
        const slot = Array.from({ length: MAX_MCP_OAUTH_GRANTS_PER_USER }, (_, index) => index).find((index) => !taken.has(index));
        if (slot === undefined) {
          return null;
        }
        const document: Omit<GrantDocument, '_id'> = {
          ...input,
          codeUsedAt: null,
          accessHash: null,
          accessExpiresAt: null,
          refreshHash: null,
          previousRefreshHashes: [],
          rotatedAt: null,
          lastUsedAt: null,
          revokedAt: null,
          revokedReason: null,
          slot,
          purgeAt: new Date(input.expiresAt.getTime() + MCP_OAUTH_GRANT_RETENTION_DAYS * DAY_MS),
        };
        try {
          const { insertedId } = await grants().insertOne(document as GrantDocument);
          return toGrant({ ...document, _id: insertedId });
        } catch (error) {
          // Another consent took the same slot between the read and the write: read the slots again.
          if (!isSlotTaken(error)) {
            throw error;
          }
        }
      }
    },

    findByCodeHash: async (hash) => {
      const document = await grants().findOne({ codeHash: hash }, { projection: { previousRefreshHashes: 0 } });
      return document === null ? null : toGrant(document);
    },

    findByAccessHash: async (hash) => {
      const document = await grants().findOne({ accessHash: indexedText(hash) }, { projection: { previousRefreshHashes: 0 } });
      return document === null ? null : toGrant(document);
    },

    findByRefreshHash: async (hash) => {
      const document = await grants().findOne({ $or: [{ refreshHash: indexedText(hash) }, { previousRefreshHashes: hash }] });
      if (document === null) {
        return null;
      }
      return document.refreshHash === hash ? { kind: 'current', grant: toGrant(document) } : { kind: 'rotated', grant: toGrant(document), latest: document.previousRefreshHashes.at(-1) === hash };
    },

    findById: async (id) => {
      const document = await grants().findOne({ _id: id }, { projection: { previousRefreshHashes: 0 } });
      return document === null ? null : toGrant(document);
    },

    listLive: async (userId, now) => (await grants().find({ userId, ...live(now) }, { sort: { createdAt: -1 }, limit: MAX_MCP_OAUTH_GRANTS_PER_USER, projection: { previousRefreshHashes: 0 } }).toArray()).map(toGrant),

    exchangeCode: async (id, codeHash, tokens) => {
      const document = await grants().findOneAndUpdate(
        { _id: id, codeHash, codeUsedAt: null, codeExpiresAt: { $gt: tokens.now }, ...notEnded(tokens.now) },
        { $set: { codeUsedAt: tokens.now, ...tokenFields(tokens) } },
        { returnDocument: 'after', projection: { previousRefreshHashes: 0 } },
      );
      return document === null ? null : toGrant(document);
    },

    rotate: async (id, currentRefreshHash, tokens) => {
      const document = await grants().findOneAndUpdate(
        { _id: id, refreshHash: currentRefreshHash, ...notEnded(tokens.now) },
        { $set: { ...tokenFields(tokens), rotatedAt: tokens.now }, $push: { previousRefreshHashes: { $each: [currentRefreshHash], $slice: -MAX_REFRESH_HASHES_PER_GRANT } } },
        { returnDocument: 'after', projection: { previousRefreshHashes: 0 } },
      );
      return document === null ? null : toGrant(document);
    },

    revoke: async (id, reason, now) => (await grants().updateOne({ _id: id, revokedAt: null }, revocation(reason, now))).modifiedCount === 1,

    revokeOwned: async (userId, id, reason, now) => {
      const document = await grants().findOneAndUpdate({ _id: id, userId, ...live(now) }, revocation(reason, now), { returnDocument: 'before', projection: { previousRefreshHashes: 0 } });
      return document === null ? null : toGrant(document);
    },

    revokeAllOfUser: async (userId, reason, now, session) => (await grants().updateMany({ userId, ...notEnded(now) }, revocation(reason, now), session === undefined ? {} : { session })).modifiedCount,

    revokeAllOfUsers: async (userIds, reason, now, session) => (await grants().updateMany({ userId: { $in: [...userIds] }, ...notEnded(now) }, revocation(reason, now), { session })).modifiedCount,

    deleteAllOfUser: async (userId, session) => (await grants().deleteMany({ userId }, session === undefined ? {} : { session })).deletedCount,

    touch: async (id, at) => {
      await grants().updateOne({ _id: id }, { $set: { lastUsedAt: at } });
    },
  };
}
