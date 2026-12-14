import { isDeepStrictEqual } from 'node:util';
import type { Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { createKeyIndexGuard, indexFailureFields, isIndexAlreadyThere } from '../../shared/security/scope/key-index-guard.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import { STORE_EVENTS_TTL_SECONDS } from './store-events.document.ts';

/** The unique index that makes the number of an event unique inside a point of sale: no two events may share a `seq`. Created at run time and at the onboarding of a group (never declared in the registry). */
export const STORE_EVENTS_SEQ_INDEX = Object.freeze({ key: Object.freeze({ placeId: 1 as const, seq: 1 as const }), options: Object.freeze({ name: 'placeId_1_seq_1', unique: true }) });

/** The TTL index that removes an event 14 days after it happened. */
export const STORE_EVENTS_TTL_INDEX = Object.freeze({ key: Object.freeze({ occurredAt: 1 as const }), options: Object.freeze({ name: 'occurredAt_1', expireAfterSeconds: STORE_EVENTS_TTL_SECONDS }) });

/** The shortest time before a failed creation of the indexes is tried again. */
export const STORE_EVENTS_INDEX_RETRY_MS = 10 * 60 * 1000;

/** The failure fields of the log: the group and the kind of failure, never the text of the server's message. */
const failedFields = (error: unknown, groupId: ObjectId) => ({ groupId: groupId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });

/** The two indexes as they must be, with what is checked of the ones the server lists. */
const EXPECTED = Object.freeze([
  Object.freeze({ index: STORE_EVENTS_SEQ_INDEX, isRight: (found: Document) => found['unique'] === true && found['partialFilterExpression'] === undefined }),
  Object.freeze({ index: STORE_EVENTS_TTL_INDEX, isRight: (found: Document) => found['expireAfterSeconds'] === STORE_EVENTS_TTL_SECONDS && found['partialFilterExpression'] === undefined }),
]);

/** Creates one index; a failure is logged (an index that is there already is only information) and never stops the other one. */
async function createOne(db: Db, groupId: ObjectId, logger: Logger, index: (typeof EXPECTED)[number]['index']): Promise<void> {
  try {
    await db.collection('store_events').createIndex({ ...index.key }, { ...index.options });
  } catch (error) {
    const fields = { ...indexFailureFields(error, groupId), index: index.options.name };
    if (isIndexAlreadyThere(error)) {
      logger.info('an index of the events of the stores exists already or is being built', fields);
    } else {
      logger.error('an index of the events of the stores could not be created', fields);
    }
  }
}

/**
 * Creates the indexes of the events of the stores in a group database, each on its own, and checks them as the server lists them. It never fails: what is missing or different is an `error` in the log, without the server's message. Only the unique index decides the
 * answer, because the numbers depend on it; a TTL index that is wrong only changes how long the events are kept, and is reported.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` only when `listIndexes` shows the unique index of `{ placeId, seq }` as it must be.
 */
export async function createStoreEventsIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  for (const { index } of EXPECTED) {
    await createOne(db, groupId, logger, index);
  }
  let listed: Document[];
  try {
    listed = await db.collection('store_events').listIndexes().toArray();
  } catch (error) {
    logger.error('the indexes of the events of the stores could not be checked', failedFields(error, groupId));
    return false;
  }
  const wrong = EXPECTED.filter(({ index, isRight }) => !listed.some((found) => found['name'] === index.options.name && isDeepStrictEqual(found['key'], { ...index.key }) && isRight(found)));
  for (const { index } of wrong) {
    logger.error('an index of the events of the stores is not there as it must be', { groupId: groupId.toHexString(), index: index.options.name });
  }
  return !wrong.some(({ index }) => index === STORE_EVENTS_SEQ_INDEX);
}

/**
 * Builds the guard of the indexes of the events: whoever records events calls `ensure` **before** opening its transaction (an index is not created inside one) and answers `503` when it is `false`.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createStoreEventsIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): KeyIndexGuard {
  return createKeyIndexGuard({
    databases,
    now,
    retryMs: STORE_EVENTS_INDEX_RETRY_MS,
    create: (db, groupId) => createStoreEventsIndexes(db, groupId, logger),
    failed: (error, groupId) => logger.error('checking the indexes of the events of the stores failed', failedFields(error, groupId)),
  });
}
