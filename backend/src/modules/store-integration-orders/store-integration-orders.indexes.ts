import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { createKeyIndexGuard, hasUniqueKeyIndex, indexFailureFields, isIndexAlreadyThere } from '../../shared/security/scope/key-index-guard.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/**
 * The unique index that makes the write of an order a replacement: one order per `floodCloud.key` (`<placeId>|<orderId>`, written only by this backend). It is partial because the orders of the providers have no `floodCloud` and are written by the legacy
 * `ms-integration-service`, which must never be blocked by it. Created at run time and at the onboarding of a group (never declared in the registry), like the one of the state of the tables.
 */
export const INTEGRATION_ORDERS_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.key': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.key_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.key': Object.freeze({ $type: 'string' }) }) }),
});

/** The supporting index of the reads of the orders of a point of sale by insertion date (not unique). */
export const INTEGRATION_ORDERS_PLACE_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, insertDate: -1 as const }), options: Object.freeze({ name: 'placeId_1_insertDate_-1' }) });

/** The supporting index of the list of a point of sale, which reads its orders in the order of their `_id` (not unique). */
export const INTEGRATION_ORDERS_LIST_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, _id: 1 as const }), options: Object.freeze({ name: 'placeId_1__id_1' }) });

/** The shortest time before a failed creation of the indexes is tried again. */
export const INTEGRATION_ORDERS_INDEX_RETRY_MS = 10 * 60 * 1000;

/**
 * Whether the unique index of the key is really there as it must be (the right name, key, unique and partial on the text keys). It never rejects: a listing that fails is logged without the server's message and counts as "not there", so the guard tries
 * again after its pause instead of keeping a rejected promise that would refuse every write of the group until a restart.
 */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  let there: boolean;
  try {
    there = await hasUniqueKeyIndex(db.collection('integration_orders'), INTEGRATION_ORDERS_KEY_INDEX.options.name);
  } catch (error) {
    logger.error('the unique index of the orders of the integrations could not be checked', { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });
    return false;
  }
  if (there) {
    return true;
  }
  logger.error('the unique index of the orders of the integrations is not there as it must be', { groupId: groupId.toHexString() });
  return false;
}

/**
 * Creates the indexes of the orders of the integrations in a group database and reports how it went in the log, never failing: the write that asked for it goes on only if the unique index is there. Another failure is `error` with the group and the kind of
 * failure, never the text of the server's message.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key as it must be.
 */
export async function createIntegrationOrdersIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await db.collection('integration_orders').createIndex({ ...INTEGRATION_ORDERS_KEY_INDEX.key }, { name: INTEGRATION_ORDERS_KEY_INDEX.options.name, unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } });
    await db.collection('integration_orders').createIndex({ ...INTEGRATION_ORDERS_PLACE_INDEX.key }, { name: INTEGRATION_ORDERS_PLACE_INDEX.options.name });
    await db.collection('integration_orders').createIndex({ ...INTEGRATION_ORDERS_LIST_INDEX.key }, { name: INTEGRATION_ORDERS_LIST_INDEX.options.name });
    return await uniquenessIsThere(db, groupId, logger);
  } catch (error) {
    const fields = indexFailureFields(error, groupId);
    if (isIndexAlreadyThere(error)) {
      logger.info('the unique index of the orders of the integrations exists already or is being built', fields);
      return uniquenessIsThere(db, groupId, logger);
    }
    logger.error('the unique index of the orders of the integrations could not be created', fields);
    return false;
  }
}

/** Makes sure a group has the indexes of the orders of the integrations before its first order is written by this process. */
export interface IntegrationOrdersIndexGuard {
  /**
   * Creates the indexes if this process has not checked the group yet (once per group and process; a failure is tried again only after {@link INTEGRATION_ORDERS_INDEX_RETRY_MS}). It never rejects and tells whether the unique index is there.
   */
  ensure(principal: ScopeHolder, access: GroupAccess): Promise<boolean>;
}

/**
 * Builds the guard of the indexes.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createIntegrationOrdersIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): IntegrationOrdersIndexGuard {
  return createKeyIndexGuard({
    databases,
    now,
    retryMs: INTEGRATION_ORDERS_INDEX_RETRY_MS,
    create: (db, groupId) => createIntegrationOrdersIndexes(db, groupId, logger),
    // The creation absorbs its own failures; what is left (the database of the group that cannot be opened) is logged the same way and tried again after the pause.
    failed: (error, groupId) => logger.error('checking the indexes of the orders of the integrations failed', { groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) }),
  });
}
