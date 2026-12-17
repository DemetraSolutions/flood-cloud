import { MongoServerError } from 'mongodb';
import type { Collection, Document, ObjectId } from 'mongodb';

/** A stored access token: the `_id` is the SHA-256 of the secret. */
interface TokenDocument extends Document {
  _id: string;
}

/** A stored used assertion: the `_id` is `integratorId|jti`. */
interface JtiDocument extends Document {
  _id: string;
}

import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { tokenFromDocument } from './integrators.mapper.ts';
import type { IntegratorToken } from './integrators.types.ts';

/** `E11000`: a document with the same key already exists. */
const DUPLICATE_KEY = 11000;

/** Reads and writes `common.integratorTokens` (access tokens as hashes), `common.integratorAssertionJtis` (the assertions already used) and `common.integratorProofJtis` (the DPoP proofs of the writes already used). */
export interface IntegratorTokensRepository {
  /**
   * Stores an access token.
   *
   * @param token The token, by the hash of its secret.
   */
  insert(token: IntegratorToken): Promise<void>;
  /**
   * Finds an access token by the SHA-256 of its secret, whether it expired or not (the TTL removes it some time after): the caller compares `expiresAt` with the clock.
   *
   * @param hash SHA-256 of the token, lower case hexadecimal.
   * @returns The token, or `null`.
   */
  findByHash(hash: string): Promise<IntegratorToken | null>;
  /**
   * Deletes the tokens issued for a key, so a revoked key leaves nothing behind.
   *
   * @param integratorId Id of the integrator.
   * @param kid The key.
   */
  deleteOfKey(integratorId: ObjectId, kid: string): Promise<void>;
  /**
   * Deletes every token of an integrator (a suspension or a revocation).
   *
   * @param integratorId Id of the integrator.
   */
  deleteOfIntegrator(integratorId: ObjectId): Promise<void>;
  /**
   * Records that an assertion was used, once: the second attempt for the same `jti` is refused by the unique `_id`.
   *
   * @param integratorId Id of the integrator.
   * @param jti The `jti` of the assertion.
   * @param expiresAt When the record can go: at the end of the life of the assertion.
   * @returns `true` when this call is the first use, `false` when the assertion was already used.
   */
  claimAssertion(integratorId: ObjectId, jti: string, expiresAt: Date): Promise<boolean>;
  /**
   * Records that a DPoP proof of a write was used, once per integrator (`common.integratorProofJtis`): the second use of the same `jti` is refused by the unique `_id`.
   *
   * @param integratorId Id of the integrator.
   * @param jti The `jti` of the proof.
   * @param expiresAt When the record can go: after the last moment the proof could still be accepted.
   * @returns `true` when this call is the first use, `false` when the proof was already used.
   */
  claimProof(integratorId: ObjectId, jti: string, expiresAt: Date): Promise<boolean>;
}

/**
 * Builds the repository of the access tokens and the used assertions of the integrators.
 *
 * @param databases Database accessor.
 */
export function createIntegratorTokensRepository(databases: Databases): IntegratorTokensRepository {
  const tokens = (): Collection<TokenDocument> => databases.common().collection<TokenDocument>('integratorTokens');
  const proofJtis = (): Collection<JtiDocument> => databases.common().collection<JtiDocument>('integratorProofJtis');
  const jtis = (): Collection<JtiDocument> => databases.common().collection<JtiDocument>('integratorAssertionJtis');
  const claim = async (collection: Collection<JtiDocument>, integratorId: ObjectId, jti: string, expiresAt: Date): Promise<boolean> => {
    try {
      await collection.insertOne({ _id: `${integratorId.toHexString()}|${jti}`, integratorId, expiresAt });
      return true;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
        return false;
      }
      throw error;
    }
  };
  return {
    insert: async (token) => {
      await tokens().insertOne({ _id: token.hash, integratorId: token.integratorId, kid: token.kid, jkt: token.jkt, createdAt: token.createdAt, expiresAt: token.expiresAt });
    },

    findByHash: async (hash) => {
      const document = await tokens().findOne({ _id: hash }, { maxTimeMS: LIST_MAX_TIME_MS });
      return document === null ? null : tokenFromDocument(document);
    },

    deleteOfKey: async (integratorId, kid) => {
      await tokens().deleteMany({ integratorId, kid });
    },

    deleteOfIntegrator: async (integratorId) => {
      await tokens().deleteMany({ integratorId });
    },

    claimAssertion: (integratorId, jti, expiresAt) => claim(jtis(), integratorId, jti, expiresAt),

    claimProof: (integratorId, jti, expiresAt) => claim(proofJtis(), integratorId, jti, expiresAt),
  };
}
