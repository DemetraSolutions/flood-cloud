import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { PUBLIC_KEY_INDEX, PUBLIC_KEY_INDEX_RETRY_MS, PUBLIC_UPDATES_INDEX, createPublicKeyIndexGuard, createPublicKeyIndexes, isPublicKeyTaken } from '../../shared/security/scope/public-key-index.ts';
import type { PublicKeyIndexTarget } from '../../shared/security/scope/public-key-index.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';

/** The unique index that makes an order of the public API one per key, point of sale and reference (`floodCloud.publicKey`): the one every collection of the public API has, here on `integration_orders`, where the orders of the providers and of the till have no key and are never blocked by it. */
export const PUBLIC_ORDERS_KEY_INDEX = PUBLIC_KEY_INDEX;

/** The supporting index of the reads of the orders of a key by the instant of their last change (`updatedSince`, the lists with a cursor). Partial on the orders that have a key. */
export const PUBLIC_ORDERS_UPDATES_INDEX = PUBLIC_UPDATES_INDEX;

/** The shortest time before a failed creation of the indexes is tried again. */
export const PUBLIC_ORDERS_INDEX_RETRY_MS = PUBLIC_KEY_INDEX_RETRY_MS;

/** The collection of the orders and how it is called in the log. */
const TARGET: PublicKeyIndexTarget = Object.freeze({ open: (db: Db) => db.collection('integration_orders'), label: 'orders' });

export { isPublicKeyTaken };

/**
 * Creates the indexes of the orders of the public API in a group database and reports how it went in the log, never failing: the creation of an order goes on only if the unique index is there.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key as it must be.
 */
export const createPublicOrdersIndexes = (db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> => createPublicKeyIndexes(db, groupId, logger, TARGET);

/**
 * Builds the guard of the indexes of the orders of the public API: whoever creates an order calls `ensure` **before** opening its transaction and answers `503` when it is `false`, saving nothing.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export const createPublicOrdersIndexGuard = (databases: Databases, logger: Logger, now: () => number = Date.now): KeyIndexGuard => createPublicKeyIndexGuard(databases, logger, TARGET, now);
