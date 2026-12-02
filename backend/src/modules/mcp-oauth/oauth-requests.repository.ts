import type { Collection, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';

/** One hour past its end an authorization request is removed by the TTL; until then it only stays for the support. */
const RETENTION_MS = 3_600_000;

/** An authorization request waiting for the consent of the user (or already decided). */
export interface OAuthRequest {
  readonly id: ObjectId;
  readonly clientId: string;
  /** The redirect URI the client presented: the code goes back to it and to nothing else. */
  readonly redirectUri: string;
  /** The `state` of the client, echoed at the redirect; `null` when it sent none. */
  readonly state: string | null;
  /** The PKCE challenge (S256). */
  readonly codeChallenge: string;
  readonly scope: string;
  /** The resource (RFC 8707) the tokens are for. */
  readonly resource: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** Input of {@link OAuthRequestsRepository.create}. */
export type NewOAuthRequest = Omit<OAuthRequest, 'id'> & {
  /** SHA-256 of the identifier given to the browser (the identifier itself is never stored). */
  readonly idHash: string;
};

/** The authorization requests of the OAuth server (`common.mcpOAuthRequests`). */
export interface OAuthRequestsRepository {
  /**
   * Stores a pending request.
   *
   * @param request The request with the hash of its identifier.
   */
  create(request: NewOAuthRequest): Promise<void>;
  /**
   * @param idHash SHA-256 of the identifier.
   * @param now Current time.
   * @returns The request when it is still pending and not expired, otherwise `null` (unknown, decided and expired are the same answer).
   */
  findPending(idHash: string, now: Date): Promise<OAuthRequest | null>;
  /**
   * Takes the request for good, atomically: the one caller that moves it from pending to decided gets it, any other (a double click, a replay) gets `null`.
   *
   * @param idHash SHA-256 of the identifier.
   * @param now Current time.
   */
  claim(idHash: string, now: Date): Promise<OAuthRequest | null>;
}

interface RequestDocument extends Omit<OAuthRequest, 'id'> {
  _id: ObjectId;
  idHash: string;
  status: 'pending' | 'decided';
  purgeAt: Date;
}

const toRequest = (document: RequestDocument): OAuthRequest => ({
  id: document._id,
  clientId: document.clientId,
  redirectUri: document.redirectUri,
  state: document.state,
  codeChallenge: document.codeChallenge,
  scope: document.scope,
  resource: document.resource,
  createdAt: document.createdAt,
  expiresAt: document.expiresAt,
});

/**
 * Creates the repository of the authorization requests over `common.mcpOAuthRequests`.
 *
 * @param databases Database accessor.
 */
export function createOAuthRequestsRepository(databases: Databases): OAuthRequestsRepository {
  const requests = (): Collection<Omit<RequestDocument, '_id'>> => databases.common().collection<Omit<RequestDocument, '_id'>>('mcpOAuthRequests');
  const pending = (idHash: string, now: Date) => ({ idHash, status: 'pending' as const, expiresAt: { $gt: now } });
  return {
    create: async (request) => {
      await requests().insertOne({ ...request, status: 'pending', purgeAt: new Date(request.expiresAt.getTime() + RETENTION_MS) });
    },

    findPending: async (idHash, now) => {
      const document = await requests().findOne(pending(idHash, now));
      return document === null ? null : toRequest(document as RequestDocument);
    },

    claim: async (idHash, now) => {
      const document = await requests().findOneAndUpdate(pending(idHash, now), { $set: { status: 'decided' } }, { returnDocument: 'before' });
      return document === null ? null : toRequest(document as RequestDocument);
    },
  };
}
