import { MongoServerError } from 'mongodb';
import type { ClientSession, Collection, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { MAX_MCP_TOKENS_PER_USER, MCP_TOKEN_RETENTION_DAYS } from '../../db/mcp-tokens-schema.ts';
import { MCP_OAUTH_SCOPE } from '../mcp-oauth/oauth.constants.ts';

/** Minimum interval between two updates of `lastUsedAt`, in milliseconds. */
export const MCP_LAST_USED_RESOLUTION_MS = 60_000;

const DAY_MS = 86_400_000;

/** Characters of a token shown to its owner and written in the activity log after the `fc_mcp_` prefix. */
export const MCP_TOKEN_HINT_LENGTH = 4;

/** A personal token of the MCP server, as the repository hands it out. The hash is for the authentication alone: no response, log or event ever carries it. */
export interface McpToken {
  readonly id: ObjectId;
  /** The owner. The group is never stored: every request reads the user again. */
  readonly userId: ObjectId;
  readonly name: string;
  /** SHA-256 of the token (lowercase hex). */
  readonly hash: string;
  /** `fc_mcp_` and the first characters of the secret, for the owner to tell his tokens apart (not a secret). */
  readonly prefix: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
  /** The session of the user that created the token (a trace for the support). */
  readonly createdBySessionId: ObjectId | null;
  /** Fingerprint of the password the user had when the token was created (`credentialFingerprint`): a different one now means the password changed without a hook seeing it. `null` for a token that has none. Never in a response. */
  readonly credentialFingerprint: string | null;
  /** What the token gives access to, as a space-delimited scope: `mcp:stats` and, when its owner chose it when he created the token, `mcp:customer-trends`. A token made before the scope existed has none stored and reads as `mcp:stats`. */
  readonly scope: string;
}

/** Input of {@link McpTokensRepository.create}. */
export interface NewMcpToken {
  readonly userId: ObjectId;
  readonly name: string;
  readonly hash: string;
  readonly prefix: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly createdBySessionId: ObjectId;
  /** The fingerprint of the password of the user now. */
  readonly credentialFingerprint: string;
  /** The scope the owner chose (see {@link McpToken.scope}); absent means the base scope. */
  readonly scope?: string;
}

/** The personal tokens of the MCP server (`common.mcpTokens`). */
export interface McpTokensRepository {
  /**
   * Stores a new token if the user has fewer than {@link MAX_MCP_TOKENS_PER_USER} live ones. The cap is held by the database (a live token takes a slot, a unique partial index refuses an eleventh), so it holds under any number of concurrent
   * creations. The slots of the tokens that expired are freed first.
   *
   * @param input The token, with the hash of the secret.
   * @returns The stored token, or `null` when the user already has the maximum number of live tokens.
   */
  create(input: NewMcpToken): Promise<McpToken | null>;
  /**
   * @param hash SHA-256 of a token.
   * @returns The token with that hash in any state (revoked and expired included), or `null`.
   */
  findByHash(hash: string): Promise<McpToken | null>;
  /**
   * @param id Id of a token.
   * @returns The token in any state, or `null` (a long request asks again whether its token is still good).
   */
  findById(id: ObjectId): Promise<McpToken | null>;
  /**
   * @param userId Owner.
   * @param now Current time.
   * @returns The live tokens (not revoked, not expired) of the user, newest first: at most {@link MAX_MCP_TOKENS_PER_USER}.
   */
  listLive(userId: ObjectId, now: Date): Promise<McpToken[]>;
  /**
   * Revokes one live token of a user, only if it is his.
   *
   * @param userId Owner.
   * @param id Token id.
   * @param reason Reason code.
   * @param now Revocation time.
   * @returns The token as it was, or `null` when it does not exist, is not the user's, or is already revoked or expired.
   */
  revokeOwned(userId: ObjectId, id: ObjectId, reason: string, now: Date): Promise<McpToken | null>;
  /**
   * Revokes every live token of a user (the moment his sessions are revoked).
   *
   * @param userId Owner.
   * @param reason Reason code.
   * @param now Revocation time.
   * @param session Transaction the write belongs to, if any.
   * @returns How many tokens were revoked.
   */
  revokeAllOfUser(userId: ObjectId, reason: string, now: Date, session?: ClientSession): Promise<number>;
  /**
   * Revokes every live token of several users at once (the whole group of a suspended or trashed group, in batches).
   *
   * @param userIds Owners, at most one batch.
   * @param reason Reason code.
   * @param now Revocation time.
   * @param session Transaction the write belongs to.
   * @returns How many tokens were revoked.
   */
  revokeAllOfUsers(userIds: readonly ObjectId[], reason: string, now: Date, session: ClientSession): Promise<number>;
  /**
   * Deletes every token of a user (the user was deleted for good).
   *
   * @param userId Owner.
   * @param session Transaction the write belongs to, if any.
   * @returns How many documents were deleted.
   */
  deleteAllOfUser(userId: ObjectId, session?: ClientSession): Promise<number>;
  /**
   * Sets `lastUsedAt`. The caller throttles it ({@link MCP_LAST_USED_RESOLUTION_MS}).
   *
   * @param id Token id.
   * @param at The time of the use.
   */
  touch(id: ObjectId, at: Date): Promise<void>;
}

interface McpTokenDocument {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  hash: string;
  prefix: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdBySessionId: ObjectId | null;
  credentialFingerprint?: string | null;
  /** Absent in the tokens made before the scope of the customer trends existed: they read as the base scope. */
  scope?: string;
  /** Held while the token is live (see `MCP_TOKENS_INDEXES`); removed on revocation. */
  slot?: number;
  purgeAt: Date;
}

const toToken = (document: McpTokenDocument): McpToken => ({
  id: document._id,
  userId: document.userId,
  name: document.name,
  hash: document.hash,
  prefix: document.prefix,
  createdAt: document.createdAt,
  expiresAt: document.expiresAt,
  lastUsedAt: document.lastUsedAt,
  revokedAt: document.revokedAt,
  revokedReason: document.revokedReason,
  createdBySessionId: document.createdBySessionId,
  credentialFingerprint: document.credentialFingerprint ?? null,
  scope: document.scope ?? MCP_OAUTH_SCOPE,
});

/** Whether a write failed on the unique index of the slots (another creation took the slot first). */
const isSlotTaken = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000 && /userId_1_slot_1/.test(error.message);

/**
 * Creates the repository of the MCP tokens over `common.mcpTokens`.
 *
 * @param databases Database accessor.
 */
export function createMcpTokensRepository(databases: Databases): McpTokensRepository {
  const tokens = (): Collection<McpTokenDocument> => databases.common().collection<McpTokenDocument>('mcpTokens');
  const live = (now: Date) => ({ revokedAt: null, expiresAt: { $gt: now } });
  const revocation = (reason: string, now: Date) => ({
    $set: { revokedAt: now, revokedReason: reason, purgeAt: new Date(now.getTime() + MCP_TOKEN_RETENTION_DAYS * DAY_MS) },
    $unset: { slot: '' as const },
  });
  return {
    create: async (input) => {
      // The tokens that expired still hold their slot: free them, so the user is not blocked by tokens that no longer work.
      await tokens().updateMany({ userId: input.userId, slot: { $exists: true }, expiresAt: { $lte: input.createdAt } }, { $unset: { slot: '' } });
      for (;;) {
        const taken = new Set((await tokens().find({ userId: input.userId, slot: { $exists: true } }, { projection: { slot: 1 }, limit: MAX_MCP_TOKENS_PER_USER }).toArray()).map((document) => document.slot));
        const slot = Array.from({ length: MAX_MCP_TOKENS_PER_USER }, (_, index) => index).find((index) => !taken.has(index));
        if (slot === undefined) {
          return null;
        }
        const document: Omit<McpTokenDocument, '_id'> = {
          userId: input.userId,
          name: input.name,
          hash: input.hash,
          prefix: input.prefix,
          createdAt: input.createdAt,
          expiresAt: input.expiresAt,
          lastUsedAt: null,
          revokedAt: null,
          revokedReason: null,
          createdBySessionId: input.createdBySessionId,
          credentialFingerprint: input.credentialFingerprint,
          scope: input.scope ?? MCP_OAUTH_SCOPE,
          slot,
          purgeAt: new Date(input.expiresAt.getTime() + MCP_TOKEN_RETENTION_DAYS * DAY_MS),
        };
        try {
          const { insertedId } = await tokens().insertOne(document as McpTokenDocument);
          return toToken({ ...document, _id: insertedId });
        } catch (error) {
          // Another creation took the same slot between the read and the write: read the slots again.
          if (!isSlotTaken(error)) {
            throw error;
          }
        }
      }
    },

    findByHash: async (hash) => {
      const document = await tokens().findOne({ hash });
      return document === null ? null : toToken(document);
    },

    findById: async (id) => {
      const document = await tokens().findOne({ _id: id });
      return document === null ? null : toToken(document);
    },

    listLive: async (userId, now) => (await tokens().find({ userId, ...live(now) }, { sort: { createdAt: -1 }, limit: MAX_MCP_TOKENS_PER_USER }).toArray()).map(toToken),

    revokeOwned: async (userId, id, reason, now) => {
      const document = await tokens().findOneAndUpdate({ _id: id, userId, ...live(now) }, revocation(reason, now), { returnDocument: 'before' });
      return document === null ? null : toToken(document);
    },

    revokeAllOfUser: async (userId, reason, now, session) => (await tokens().updateMany({ userId, ...live(now) }, revocation(reason, now), session === undefined ? {} : { session })).modifiedCount,

    revokeAllOfUsers: async (userIds, reason, now, session) => (await tokens().updateMany({ userId: { $in: [...userIds] }, ...live(now) }, revocation(reason, now), { session })).modifiedCount,

    deleteAllOfUser: async (userId, session) => (await tokens().deleteMany({ userId }, session === undefined ? {} : { session })).deletedCount,

    touch: async (id, at) => {
      await tokens().updateOne({ _id: id }, { $set: { lastUsedAt: at } });
    },
  };
}
