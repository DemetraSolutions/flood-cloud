import { isDeepStrictEqual } from 'node:util';
import { MongoServerError } from 'mongodb';
import type { Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { createKeyIndexGuard, indexFailureFields, isIndexAlreadyThere } from '../../shared/security/scope/key-index-guard.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';

/**
 * The unique index that makes an order of the public API one per key, point of sale and reference (`floodCloud.publicKey`, written only by this backend). It is partial because the orders of the providers and of the till have no `floodCloud.publicKey` and are written by
 * the legacy `ms-integration-service`, which must never be blocked by it. Created at run time and at the onboarding of a group (never declared in the registry).
 */
export const PUBLIC_ORDERS_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.publicKey': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.publicKey_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.publicKey': Object.freeze({ $type: 'string' }) }) }),
});

/** The supporting index of the reads of the orders of a key by the instant of their last change (`updatedSince`, the lists with a cursor). Partial on the orders that have a key. */
export const PUBLIC_ORDERS_UPDATES_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.apiKeyId': 1 as const, updateDate: 1 as const, _id: 1 as const }),
  options: Object.freeze({ name: 'floodCloud.apiKeyId_1_updateDate_1__id_1', partialFilterExpression: Object.freeze({ 'floodCloud.apiKeyId': Object.freeze({ $type: 'objectId' }) }) }),
});

/** The shortest time before a failed creation of the indexes is tried again. */
export const PUBLIC_ORDERS_INDEX_RETRY_MS = 10 * 60 * 1000;

/** The name of the index the server names in a duplicate key error that comes from the unique `publicKey`. */
const PUBLIC_KEY_INDEX_NAME = PUBLIC_ORDERS_KEY_INDEX.options.name;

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
  return pattern === undefined ? error.message.includes(PUBLIC_KEY_INDEX_NAME) : isDeepStrictEqual(pattern, { 'floodCloud.publicKey': 1 });
}

/**
 * Whether the unique index of the key is really there as it must be: the right name, key, unique and partial on the text keys. It never rejects: a listing that fails is logged without the server's message and counts as "not there", so the guard tries again after
 * its pause instead of keeping a rejected promise that would refuse every creation of the group until a restart.
 */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  let listed: Document[];
  try {
    listed = await db.collection('integration_orders').listIndexes().toArray();
  } catch (error) {
    logger.error('the unique index of the orders of the public API could not be checked', { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });
    return false;
  }
  const found = listed.find((index) => index['name'] === PUBLIC_KEY_INDEX_NAME);
  if (found?.['unique'] === true && isDeepStrictEqual(found['key'], { ...PUBLIC_ORDERS_KEY_INDEX.key }) && isKeyFilter(found['partialFilterExpression'])) {
    return true;
  }
  logger.error('the unique index of the orders of the public API is not there as it must be', { groupId: groupId.toHexString() });
  return false;
}

/**
 * Creates the indexes of the orders of the public API in a group database and reports how it went in the log, never failing: the creation of an order goes on only if the unique index is there. Another failure is `error` with the group and the kind of failure, never the
 * text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key as it must be.
 */
export async function createPublicOrdersIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('integration_orders').createIndex({ ...PUBLIC_ORDERS_KEY_INDEX.key }, { name: PUBLIC_KEY_INDEX_NAME, unique: true, partialFilterExpression: { 'floodCloud.publicKey': { $type: 'string' } } });
    await db.collection('integration_orders').createIndex({ ...PUBLIC_ORDERS_UPDATES_INDEX.key }, { name: PUBLIC_ORDERS_UPDATES_INDEX.options.name, partialFilterExpression: { 'floodCloud.apiKeyId': { $type: 'objectId' } } });
    return await uniquenessIsThere(db, groupId, logger);
  } catch (error) {
    const fields = indexFailureFields(error, groupId);
    if (isIndexAlreadyThere(error)) {
      logger.info('an index of the orders of the public API exists already or is being built', fields);
      return uniquenessIsThere(db, groupId, logger);
    }
    logger.error('an index of the orders of the public API could not be created', fields);
    return false;
  }
}

/**
 * Builds the guard of the indexes of the orders of the public API: whoever creates an order calls `ensure` **before** opening its transaction (an index is not created inside one) and answers `503` when it is `false`, saving nothing.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createPublicOrdersIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): KeyIndexGuard {
  return createKeyIndexGuard({
    databases,
    now,
    retryMs: PUBLIC_ORDERS_INDEX_RETRY_MS,
    create: (db, groupId) => createPublicOrdersIndexes(db, groupId, logger),
    failed: (error, groupId) => logger.error('checking the indexes of the orders of the public API failed', { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) }),
  });
}
