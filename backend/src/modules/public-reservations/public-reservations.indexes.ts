import type { Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import { PUBLIC_KEY_INDEX, PUBLIC_KEY_INDEX_RETRY_MS, PUBLIC_UPDATES_INDEX, createPublicKeyIndexGuard, createPublicKeyIndexes } from '../../shared/security/scope/public-key-index.ts';
import type { PublicKeyIndexTarget } from '../../shared/security/scope/public-key-index.ts';

/** The unique index that makes a reservation of the public API one per key, point of sale and reference (`floodCloud.publicKey`), here on `table_reservation`. */
export const PUBLIC_RESERVATIONS_KEY_INDEX = PUBLIC_KEY_INDEX;

/** The supporting index of the reads of the reservations of a key by the instant of their last change. */
export const PUBLIC_RESERVATIONS_UPDATES_INDEX = PUBLIC_UPDATES_INDEX;

/** The shortest time before a failed creation of the indexes is tried again. */
export const PUBLIC_RESERVATIONS_INDEX_RETRY_MS = PUBLIC_KEY_INDEX_RETRY_MS;

/** The collection of the table reservations and how it is called in the log. The unique partial index of `floodCloud.publicKey` and the supporting one of the reads of a key by its last change are the same as the ones of the orders (`shared/security/scope/public-key-index.ts`): the reservations of the legacy and of the providers have no key and are never blocked by it. */
const TARGET: PublicKeyIndexTarget = Object.freeze({ open: (db: Db) => db.collection('table_reservation'), label: 'table reservations' });

/**
 * Creates the indexes of the table reservations of the public API in a group database (the unique partial one on `floodCloud.publicKey` and the supporting one) and reports how it went in the log, never failing: the creation of a reservation goes on only if the unique index is there.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique partial index of the key as it must be.
 */
export const createPublicReservationsIndexes = (db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> => createPublicKeyIndexes(db, groupId, logger, TARGET);

/**
 * Builds the guard of the indexes of the table reservations of the public API: whoever creates a reservation calls `ensure` **before** opening its transaction and answers `503` when it is `false`, saving nothing.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export const createPublicReservationsIndexGuard = (databases: Databases, logger: Logger, now: () => number = Date.now): KeyIndexGuard => createPublicKeyIndexGuard(databases, logger, TARGET, now);
