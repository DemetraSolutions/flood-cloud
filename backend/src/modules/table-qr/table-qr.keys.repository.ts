import { ObjectId, MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import { MAX_TABLE_QR_GENERATIONS } from '../../db/table-qr-schema.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import type { SealedTableQrSecret } from './table-qr.cipher.ts';
import type { NewTableQrKey, TableQrActor, TableQrKey } from './table-qr.types.ts';

/** `E11000`: a document with the same unique key already exists. */
const DUPLICATE_KEY = 11000;

/** The outcome of {@link TableQrKeysRepository.createIfAbsent}. */
export interface CreatedKey {
  readonly key: TableQrKey;
  /** `true` when this call made the key, `false` when the place had one already. */
  readonly created: boolean;
}

/** The outcome of {@link TableQrKeysRepository.rotate}. */
export interface RotatedKey {
  readonly previous: TableQrKey;
  readonly key: TableQrKey;
}

/** The outcome of {@link TableQrKeysRepository.bumpGeneration}: the new generation, or why nothing changed. */
export type GenerationBump = { readonly kind: 'bumped'; readonly gen: number } | { readonly kind: 'gone' } | { readonly kind: 'full' };

/** Reads and writes `common.tableQrKeys`: the keys of the QR codes of the tables. The secret leaves this repository only encrypted. */
export interface TableQrKeysRepository {
  /**
   * The active key of a place.
   *
   * @param groupId The group of the place (from a verified access or a verified key).
   * @param placeId The place.
   * @returns The key, or `null` when the place has none.
   */
  findActiveByPlace(groupId: ObjectId, placeId: ObjectId): Promise<TableQrKey | null>;
  /**
   * The active key with an identifier: the read of every resolution of a code (a revoked key is never found, so a rotation takes effect at the next request).
   *
   * @param kid The identifier, base64url.
   * @returns The key, or `null` when there is none that is active.
   */
  findActiveByKid(kid: string): Promise<TableQrKey | null>;
  /**
   * Makes the key of a place when it has none, atomically: two calls at the same time make one key and both get it. The unique partial index is the guarantee, not the read.
   *
   * @param key The key to make, whole.
   * @returns The key of the place and whether this call made it.
   * @throws {Error} The database error when the identifier is taken by another key (the chance is nil) or the write fails.
   */
  createIfAbsent(key: NewTableQrKey): Promise<CreatedKey>;
  /**
   * Revokes the active key of a place and makes the next one, in one transaction.
   *
   * @param groupId The group of the place.
   * @param placeId The place.
   * @param next The new key, whole.
   * @param revokedBy Who rotates.
   * @param at When.
   * @returns Both keys, or `null` when the place has no active key (nothing is written).
   */
  rotate(groupId: ObjectId, placeId: ObjectId, next: NewTableQrKey, revokedBy: TableQrActor, at: Date): Promise<RotatedKey | null>;
  /**
   * Adds one to the generation of a table of an active key, atomically: a table that has none starts from 0 and goes to 1. The key holds at most {@link MAX_TABLE_QR_GENERATIONS} tables.
   *
   * @param kid The identifier of the key.
   * @param tableId The table (a text of letters, digits, dash and underscore: it is a field name).
   * @returns The new generation, `gone` when the key is no longer active, `full` when it already holds the most tables and this one is not among them.
   */
  bumpGeneration(kid: string, tableId: string): Promise<GenerationBump>;
  /**
   * Notes that the secret of a key was given to the server of a point of sale, the first time only.
   *
   * @param kid The identifier of the key.
   * @param at When.
   */
  markSecretDelivered(kid: string, at: Date): Promise<void>;
  /**
   * Replaces the encrypted secret of an active key with the same secret encrypted under another KEK, only if the stored one is still the one that was read (`kekId`): two requests that re-encrypt at once do no harm.
   *
   * @param kid The identifier of the key.
   * @param from The `kekId` the stored secret had when it was read.
   * @param secret The secret encrypted under the current KEK.
   * @returns `true` when this call replaced it.
   */
  resealSecret(kid: string, from: string, secret: SealedTableQrSecret): Promise<boolean>;
}

/** The numbers of a stored `gens` object: whole non-negative numbers only, anything else is read as absent. */
function gensOf(value: unknown): Record<string, number> {
  // No prototype: a table called `__proto__`, `constructor` or `toString` is a name like any other, and nothing is ever read from `Object.prototype`.
  const gens: Record<string, number> = Object.create(null) as Record<string, number>;
  if (typeof value === 'object' && value !== null) {
    for (const [table, gen] of Object.entries(value)) {
      if (typeof gen === 'number' && Number.isSafeInteger(gen) && gen >= 0) {
        gens[table] = gen;
      }
    }
  }
  return gens;
}

/**
 * The generation of a table: its own entry in the `gens` of a key, 0 when it has none. Never reads the prototype chain.
 *
 * @param gens The `gens` of a key.
 * @param tableId The table.
 */
export function genOf(gens: Readonly<Record<string, number>>, tableId: string): number {
  return Object.hasOwn(gens, tableId) ? gens[tableId]! : 0;
}

const actorOf = (value: unknown): TableQrActor | null => {
  const { kind, id } = (value ?? {}) as { kind?: unknown; id?: unknown };
  return (kind === 'user' || kind === 'store') && id instanceof ObjectId ? { kind, id } : null;
};

/** The key of a stored document. */
export function keyFromDocument(document: Document): TableQrKey {
  return {
    id: document['_id'] as ObjectId,
    kid: document['kid'] as string,
    groupId: document['groupId'] as ObjectId,
    placeId: document['placeId'] as ObjectId,
    secret: document['secret'] as SealedTableQrSecret,
    gens: gensOf(document['gens']),
    status: document['status'] === 'active' ? 'active' : 'revoked',
    createdAt: document['createdAt'] as Date,
    createdBy: actorOf(document['createdBy'])!,
    rotatedAt: (document['rotatedAt'] as Date | null | undefined) ?? null,
    secretDelivered: (document['secretDelivered'] as Date | null | undefined) ?? null,
    revokedAt: (document['revokedAt'] as Date | null | undefined) ?? null,
    revokedBy: actorOf(document['revokedBy']),
  };
}

/** The document of a key to insert. */
const documentOf = (key: NewTableQrKey): Document => ({ ...key });

/**
 * Builds the repository of the keys of the QR codes. Every read has a time limit, and every filter names the status or the key it wants: a revoked key can only be read through the history, never by a request.
 *
 * @param databases Database accessor.
 */
export function createTableQrKeysRepository(databases: Databases): TableQrKeysRepository {
  const keys = () => databases.common().collection('tableQrKeys');
  const findActive = async (groupId: ObjectId, placeId: ObjectId): Promise<TableQrKey | null> => {
    const found = await bounded(() => keys().findOne({ groupId, placeId, status: 'active' }, { maxTimeMS: LIST_MAX_TIME_MS }));
    return found === null ? null : keyFromDocument(found);
  };
  return {
    findActiveByPlace: findActive,

    findActiveByKid: async (kid) => {
      const found = await bounded(() => keys().findOne({ kid, status: 'active' }, { maxTimeMS: LIST_MAX_TIME_MS }));
      return found === null ? null : keyFromDocument(found);
    },

    createIfAbsent: async (key) => {
      try {
        const result = await keys().findOneAndUpdate({ groupId: key.groupId, placeId: key.placeId, status: 'active' }, { $setOnInsert: documentOf(key) }, { upsert: true, returnDocument: 'after', includeResultMetadata: true });
        return { key: keyFromDocument(result.value!), created: (result.lastErrorObject as Document)['updatedExisting'] !== true };
      } catch (error) {
        // Two calls upserted at the same time and the other one committed first: the key is there now.
        if (!(error instanceof MongoServerError) || error.code !== DUPLICATE_KEY) {
          throw error;
        }
        const existing = await findActive(key.groupId, key.placeId);
        if (existing === null) {
          throw error;
        }
        return { key: existing, created: false };
      }
    },

    rotate: (groupId, placeId, next, revokedBy, at) =>
      databases.transaction(async (session) => {
        const previous = await keys().findOneAndUpdate({ groupId, placeId, status: 'active' }, { $set: { status: 'revoked', revokedAt: at, revokedBy } }, { returnDocument: 'before', session });
        if (previous === null) {
          return null;
        }
        const id = new ObjectId();
        await keys().insertOne({ _id: id, ...documentOf(next) }, { session });
        return { previous: keyFromDocument(previous), key: { ...next, id } };
      }),

    bumpGeneration: async (kid, tableId) => {
      const path = `gens.${tableId}`;
      // The key is changed only when it is active and either already counts this table or has room for one more.
      const bumped = await keys().findOneAndUpdate(
        { kid, status: 'active', $or: [{ [path]: { $exists: true } }, { $expr: { $lt: [{ $size: { $objectToArray: { $ifNull: ['$gens', {}] } } }, MAX_TABLE_QR_GENERATIONS] } }] },
        { $inc: { [path]: 1 } },
        { returnDocument: 'after', projection: { [path]: 1 }, maxTimeMS: LIST_MAX_TIME_MS },
      );
      if (bumped !== null) {
        return { kind: 'bumped', gen: genOf(gensOf(bumped['gens']), tableId) };
      }
      return (await keys().countDocuments({ kid, status: 'active' }, { limit: 1, maxTimeMS: LIST_MAX_TIME_MS })) === 0 ? { kind: 'gone' } : { kind: 'full' };
    },

    markSecretDelivered: async (kid, at) => {
      await keys().updateOne({ kid, status: 'active', $or: [{ secretDelivered: null }, { secretDelivered: { $exists: false } }] }, { $set: { secretDelivered: at } });
    },

    resealSecret: async (kid, from, secret) => (await keys().updateOne({ kid, status: 'active', 'secret.kekId': from }, { $set: { secret } })).modifiedCount === 1,
  };
}
