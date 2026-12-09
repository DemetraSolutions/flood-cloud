import { isDeepStrictEqual } from 'node:util';
import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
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

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** The shortest time before a failed creation of the indexes is tried again. */
export const INTEGRATION_ORDERS_INDEX_RETRY_MS = 10 * 60 * 1000;

/** Whether the partial filter is the one of the index, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.key': { $type: 'string' } }, { 'floodCloud.key': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/** Whether the unique index of the key is really there as it must be (the right name, key, unique and partial on the text keys). */
async function uniquenessIsThere(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const found = (await db.collection('integration_orders').listIndexes().toArray()).find((index) => index['name'] === INTEGRATION_ORDERS_KEY_INDEX.options.name);
  if (found?.['unique'] === true && isDeepStrictEqual(found['key'], INTEGRATION_ORDERS_KEY_INDEX.key) && isKeyFilter(found['partialFilterExpression'])) {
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
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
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
  const checked = new Map<string, { done: Promise<boolean>; retryAt: number | null }>();
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<boolean>; retryAt: number | null } = { done: Promise.resolve(false), retryAt: null };
      entry.done = createIntegrationOrdersIndexes(groupDatabaseFor(principal, access, databases), access.groupId, logger).then((created) => {
        entry.retryAt = created ? null : now() + INTEGRATION_ORDERS_INDEX_RETRY_MS;
        return created;
      });
      checked.set(key, entry);
      return entry.done;
    },
  };
}
