import type { Collection } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { OAUTH_CLIENT_IDLE_TTL_DAYS, OAUTH_CLIENT_UNUSED_TTL_HOURS } from './oauth.constants.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** A client registered dynamically (RFC 7591). Public clients only: there is no secret, so nothing to store or to leak. */
export interface OAuthClient {
  /** The public identifier given at the registration (random, at least 128 bits). */
  readonly clientId: string;
  /** The name the client declared, cleaned: shown to the user as "declared, not verified". */
  readonly clientName: string;
  /** The redirect URIs it registered, each judged by the allowlist at the time. */
  readonly redirectUris: readonly string[];
  readonly createdAt: Date;
  /** The last authorization, token or use of one of its grants; `null` for a client never used. */
  readonly lastUsedAt: Date | null;
}

/** The clients of the OAuth server (`common.mcpOAuthClients`). */
export interface OAuthClientsRepository {
  /**
   * Stores a new client. It lives {@link OAUTH_CLIENT_UNUSED_TTL_HOURS} hours unless it is used.
   *
   * @param client The client (the id is random and unique).
   */
  create(client: Pick<OAuthClient, 'clientId' | 'clientName' | 'redirectUris' | 'createdAt'>): Promise<void>;
  /**
   * @param clientId The identifier, untrusted.
   * @param now Current time: a client past its end is as gone as a deleted one (the TTL monitor runs about once a minute).
   * @returns The client, or `null` when it is unknown or expired.
   */
  find(clientId: string, now: Date): Promise<OAuthClient | null>;
  /**
   * Records a use and keeps the client for {@link OAUTH_CLIENT_IDLE_TTL_DAYS} more days.
   *
   * @param clientId The identifier.
   * @param at The time of the use.
   */
  markUsed(clientId: string, at: Date): Promise<void>;
}

interface ClientDocument {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: Date;
  lastUsedAt: Date | null;
  purgeAt: Date;
}

/**
 * Creates the repository of the OAuth clients over `common.mcpOAuthClients`.
 *
 * @param databases Database accessor.
 */
export function createOAuthClientsRepository(databases: Databases): OAuthClientsRepository {
  const clients = (): Collection<ClientDocument> => databases.common().collection<ClientDocument>('mcpOAuthClients');
  return {
    create: async (input) => {
      await clients().insertOne({
        clientId: input.clientId,
        clientName: input.clientName,
        redirectUris: Array.from(input.redirectUris),
        createdAt: input.createdAt,
        lastUsedAt: null,
        purgeAt: new Date(input.createdAt.getTime() + OAUTH_CLIENT_UNUSED_TTL_HOURS * HOUR_MS),
      });
    },

    find: async (clientId, now) => {
      const document = await clients().findOne({ clientId, purgeAt: { $gt: now } });
      return document === null ? null : { clientId: document.clientId, clientName: document.clientName, redirectUris: document.redirectUris, createdAt: document.createdAt, lastUsedAt: document.lastUsedAt };
    },

    markUsed: async (clientId, at) => {
      await clients().updateOne({ clientId }, { $set: { lastUsedAt: at, purgeAt: new Date(at.getTime() + OAUTH_CLIENT_IDLE_TTL_DAYS * DAY_MS) } });
    },
  };
}
