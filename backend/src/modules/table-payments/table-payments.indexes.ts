import { isDeepStrictEqual } from 'node:util';
import type { Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { createKeyIndexGuard, indexFailureFields, isIndexAlreadyThere } from '../../shared/security/scope/key-index-guard.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';

/** One index of the payments of the tables: its key and options. */
interface PaymentIndex {
  readonly key: Readonly<Record<string, 1 | -1>>;
  readonly options: { readonly name: string; readonly unique?: true; readonly partialFilterExpression?: Readonly<Record<string, unknown>> };
}

/** The unique index that makes the reference of an integrator unique in a point of sale for ever: a hold is made once per reference. */
export const TABLE_PAYMENTS_REFERENCE_INDEX: PaymentIndex = Object.freeze({ key: Object.freeze({ integratorId: 1 as const, placeId: 1 as const, reference: 1 as const }), options: Object.freeze({ name: 'integratorId_1_placeId_1_reference_1', unique: true as const }) });

/** The unique index that makes the collection of a payment (the `providerReference` of its confirmation) belong to one payment of the integrator: the payments that were not confirmed have none and are not indexed. */
export const TABLE_PAYMENTS_PROVIDER_INDEX: PaymentIndex = Object.freeze({
  key: Object.freeze({ integratorId: 1 as const, providerReference: 1 as const }),
  options: Object.freeze({ name: 'integratorId_1_providerReference_1', unique: true as const, partialFilterExpression: Object.freeze({ providerReference: Object.freeze({ $type: 'string' }) }) }),
});

/** The supporting indexes: the payments of a bill that count, the reads of an integrator by the last change, the payments of a point of sale by state (the till's list of the pending ones and the release of its holds) and the holds that are still `held`. */
const SUPPORTING: readonly PaymentIndex[] = Object.freeze([
  Object.freeze({ key: Object.freeze({ ledgerId: 1 as const, status: 1 as const }), options: Object.freeze({ name: 'ledgerId_1_status_1' }) }),
  Object.freeze({ key: Object.freeze({ integratorId: 1 as const, placeId: 1 as const, updatedAt: 1 as const, _id: 1 as const }), options: Object.freeze({ name: 'integratorId_1_placeId_1_updatedAt_1__id_1' }) }),
  Object.freeze({ key: Object.freeze({ integratorId: 1 as const, placeId: 1 as const, status: 1 as const }), options: Object.freeze({ name: 'integratorId_1_placeId_1_status_1' }) }),
  Object.freeze({ key: Object.freeze({ placeId: 1 as const, status: 1 as const, _id: 1 as const }), options: Object.freeze({ name: 'placeId_1_status_1__id_1' }) }),
  Object.freeze({ key: Object.freeze({ status: 1 as const, integratorId: 1 as const }), options: Object.freeze({ name: 'held_integratorId_1', partialFilterExpression: Object.freeze({ status: 'held' }) }) }),
]);

/** The shortest time before a failed creation of the indexes is tried again. */
export const TABLE_PAYMENTS_INDEX_RETRY_MS = 10 * 60 * 1000;

const UNIQUE = [TABLE_PAYMENTS_REFERENCE_INDEX, TABLE_PAYMENTS_PROVIDER_INDEX];

/** Whether the server lists an index as it must be: the name, the key, unique, and the partial filter. */
const isRight = (found: Document, index: PaymentIndex): boolean =>
  found['name'] === index.options.name && isDeepStrictEqual(found['key'], { ...index.key }) && found['unique'] === true && isDeepStrictEqual(found['partialFilterExpression'], index.options.partialFilterExpression === undefined ? undefined : { ...index.options.partialFilterExpression });

/**
 * Creates the indexes of the payments of the tables in a group database, each on its own, and checks the unique ones as the server lists them. It never fails: what is missing is an `error` in the log, without the server's message. A hold is made only when both unique indexes are there.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows both unique indexes as they must be.
 */
export async function createTablePaymentsIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const collection = db.collection('table_payments');
  for (const index of [...UNIQUE, ...SUPPORTING]) {
    try {
      await collection.createIndex({ ...index.key }, { ...index.options, ...(index.options.partialFilterExpression === undefined ? {} : { partialFilterExpression: { ...index.options.partialFilterExpression } }) });
    } catch (error) {
      const fields = { ...indexFailureFields(error, groupId), index: index.options.name };
      if (isIndexAlreadyThere(error)) {
        logger.info('an index of the payments of the tables exists already or is being built', fields);
      } else {
        logger.error('an index of the payments of the tables could not be created', fields);
      }
    }
  }
  let listed: Document[];
  try {
    listed = await collection.listIndexes().toArray();
  } catch (error) {
    logger.error('the indexes of the payments of the tables could not be checked', indexFailureFields(error, groupId));
    return false;
  }
  const wrong = UNIQUE.filter((index) => !listed.some((found) => isRight(found, index)));
  for (const index of wrong) {
    logger.error('a unique index of the payments of the tables is not there as it must be', { groupId: groupId.toHexString(), index: index.options.name });
  }
  return wrong.length === 0;
}

/**
 * Builds the guard of the indexes of the payments of the tables: whoever makes a hold calls `ensure` **before** opening its transaction and answers `503` when it is `false`, saving nothing.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createTablePaymentsIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): KeyIndexGuard {
  return createKeyIndexGuard({
    databases,
    now,
    retryMs: TABLE_PAYMENTS_INDEX_RETRY_MS,
    create: (db, groupId) => createTablePaymentsIndexes(db, groupId, logger),
    failed: (error, groupId) => logger.error('checking the indexes of the payments of the tables failed', indexFailureFields(error, groupId)),
  });
}
