import { isDeepStrictEqual } from 'node:util';
import { MongoServerError } from 'mongodb';
import type { Collection, Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../../db/databases.ts';
import type { Logger } from '../../logging/logger.ts';
import { createKeyIndexGuard, indexFailureFields, isIndexAlreadyThere } from './key-index-guard.ts';
import type { KeyIndexGuard } from './key-index-guard.ts';

/**
 * The unique index that makes a document of the public API one per key, point of sale and reference (`floodCloud.publicKey`, written only by this backend). It is partial because the documents of the providers and of the till have no `floodCloud.publicKey` and are written by
 * the legacy `ms-integration-service`, which must never be blocked by it. It is the same on every collection that receives documents from the public API (the orders and the table reservations); created at run time and at the onboarding of a group (never declared in the registry).
 */
export const PUBLIC_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.publicKey': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.publicKey_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.publicKey': Object.freeze({ $type: 'string' }) }) }),
});

/**
 * The supporting index of the reads of the documents of a key by the instant of their last change (`updatedSince`, the lists with a cursor). Partial on the documents that have a key. Every filter that wants it must also state `{ 'floodCloud.apiKeyId': { $type: 'objectId' } }`,
 * or the planner does not use it.
 */
export const PUBLIC_UPDATES_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.apiKeyId': 1 as const, updateDate: 1 as const, _id: 1 as const }),
  options: Object.freeze({ name: 'floodCloud.apiKeyId_1_updateDate_1__id_1', partialFilterExpression: Object.freeze({ 'floodCloud.apiKeyId': Object.freeze({ $type: 'objectId' }) }) }),
});

/** The shortest time before a failed creation of the indexes is tried again. */
export const PUBLIC_KEY_INDEX_RETRY_MS = 10 * 60 * 1000;

/** What differs between the collections that have these indexes: the collection and how the documents are called in the log. */
export interface PublicKeyIndexTarget {
  /** Opens the collection of the group database: the module that owns it names it, so the name stays a literal the registry of the collections is checked against. */
  readonly open: (db: Db) => Collection;
  /** The documents in the text of the log (`orders`, `table reservations`). */
  readonly label: string;
}

/** Whether a listed partial filter is `{ 'floodCloud.publicKey': { $type: 'string' } }`, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.publicKey': { $type: 'string' } }, { 'floodCloud.publicKey': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/**
 * Whether a failure is the refusal of a duplicate `floodCloud.publicKey`: a duplicate key error of that index (by the pattern of the key the server reports, or, when it reports none, by the name of the index in its message). Any other duplicate key error is something else
 * and the caller rethrows it.
 *
 * @param error What a write rejected with.
 */
export function isPublicKeyTaken(error: unknown): boolean {
  if (!(error instanceof MongoServerError) || error.code !== 11000) {
    return false;
  }
  const pattern = (error as { readonly keyPattern?: unknown }).keyPattern;
  return pattern === undefined ? error.message.includes(PUBLIC_KEY_INDEX.options.name) : isDeepStrictEqual(pattern, { 'floodCloud.publicKey': 1 });
}

/**
 * Whether the unique index of the key is really there as it must be: the right name, key, unique and partial on the text keys. It never rejects: a listing that fails is logged without the server's message and counts as "not there", so the guard tries again after
 * its pause instead of keeping a rejected promise that would refuse every creation of the group until a restart.
 */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger, target: PublicKeyIndexTarget): Promise<boolean> {
  let listed: Document[];
  try {
    listed = await target.open(db).listIndexes().toArray();
  } catch (error) {
    logger.error(`the unique index of the ${target.label} of the public API could not be checked`, { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });
    return false;
  }
  const found = listed.find((index) => index['name'] === PUBLIC_KEY_INDEX.options.name);
  if (found?.['unique'] === true && isDeepStrictEqual(found['key'], { ...PUBLIC_KEY_INDEX.key }) && isKeyFilter(found['partialFilterExpression'])) {
    return true;
  }
  logger.error(`the unique index of the ${target.label} of the public API is not there as it must be`, { groupId: groupId.toHexString() });
  return false;
}

/**
 * Creates the two indexes of the documents of the public API in a collection of a group database and reports how it went in the log, never failing: the creation of a document goes on only if the unique index is there. Another failure is `error` with the group and
 * the kind of failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @param target The collection and how its documents are called in the log.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key as it must be.
 */
export async function createPublicKeyIndexes(db: Db, groupId: ObjectId, logger: Logger, target: PublicKeyIndexTarget): Promise<boolean> {
  try {
    const collection = target.open(db);
    await collection.createIndex({ ...PUBLIC_KEY_INDEX.key }, { name: PUBLIC_KEY_INDEX.options.name, unique: true, partialFilterExpression: { 'floodCloud.publicKey': { $type: 'string' } } });
    await collection.createIndex({ ...PUBLIC_UPDATES_INDEX.key }, { name: PUBLIC_UPDATES_INDEX.options.name, partialFilterExpression: { 'floodCloud.apiKeyId': { $type: 'objectId' } } });
    return await uniquenessIsThere(db, groupId, logger, target);
  } catch (error) {
    const fields = indexFailureFields(error, groupId);
    if (isIndexAlreadyThere(error)) {
      logger.info(`an index of the ${target.label} of the public API exists already or is being built`, fields);
      return uniquenessIsThere(db, groupId, logger, target);
    }
    logger.error(`an index of the ${target.label} of the public API could not be created`, fields);
    return false;
  }
}

/**
 * Builds the guard of the indexes of a collection of the public API: whoever creates a document calls `ensure` **before** opening its transaction (an index is not created inside one) and answers `503` when it is `false`, saving nothing.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param target The collection and how its documents are called in the log.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createPublicKeyIndexGuard(databases: Databases, logger: Logger, target: PublicKeyIndexTarget, now: () => number = Date.now): KeyIndexGuard {
  return createKeyIndexGuard({
    databases,
    now,
    retryMs: PUBLIC_KEY_INDEX_RETRY_MS,
    create: (db, groupId) => createPublicKeyIndexes(db, groupId, logger, target),
    failed: (error, groupId) => logger.error(`checking the indexes of the ${target.label} of the public API failed`, { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) }),
  });
}
