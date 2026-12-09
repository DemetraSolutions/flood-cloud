import type { Collection, CreateIndexesOptions, Db, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { GroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';

/**
 * The index the table of the documents is read with when no company or place is asked for (the group administrators, the dealers and the platform administrator): the type, then the date and the id, newest first, which is the order of the table, so a page is a
 * short scan of the index and never a sort. The legacy has `{ type, placeId, date }` (the statistics) and the ones of the numbering (`{ companyId, type, prefixSuffix, date }`, `{ companyId, date }`), which serve a company or a place; none serves the whole group. The legacy
 * owns the collection: this is one more index the new backend creates on it (step DOC1, the same exception as the ones of the numbering and of the statistics). Not unique, it holds no data of its own.
 */
export const DOCUMENTS_LIST_INDEX = Object.freeze({
  key: Object.freeze({ type: 1 as const, date: -1 as const, _id: -1 as const }),
  options: Object.freeze({ name: 'type_1_date_-1__id_-1' }),
});

/**
 * The index the documents of a customer are read with (the filter `contactId`, which needs no period): the id of the customer copied in the document, then the date, newest first. The legacy has none on `counterpart._id`. Not unique, same exception as
 * {@link DOCUMENTS_LIST_INDEX}.
 */
export const DOCUMENTS_CUSTOMER_INDEX = Object.freeze({
  key: Object.freeze({ 'counterpart._id': 1 as const, date: -1 as const }),
  options: Object.freeze({ name: 'counterpart._id_1_date_-1' }),
});

/**
 * The unique index of the idempotency of the credit notes (step DOC5): `floodCloud.idempotencyId`, the digest of the group, the owner and the key of the request, is written in a credit note and only there (a partial index on the documents that have it as a string), so a repeated request is refused by
 * the database and finds the note it made. Created before the first credit note of a group in this process (`createIdempotencyIndex`), because the uniqueness is what the idempotency rests on.
 */
export const DOCUMENTS_IDEMPOTENCY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.idempotencyId': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.idempotencyId_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.idempotencyId': Object.freeze({ $type: 'string' }) }) }),
});

/**
 * The unique index of the duplicates of the passive invoices (step DOC6): `floodCloud.passive.key` (company, supplier, number and year) is written in a passive invoice and only there (a partial index on the documents that have it as a string), so two uploads of the same invoice at the same
 * moment cannot both be registered. Created before the first one of a group in this process (`createPassiveIndexes`).
 */
export const DOCUMENTS_PASSIVE_KEY_INDEX = Object.freeze({
  key: Object.freeze({ 'floodCloud.passive.key': 1 as const }),
  options: Object.freeze({ name: 'floodCloud.passive.key_1', unique: true, partialFilterExpression: Object.freeze({ 'floodCloud.passive.key': Object.freeze({ $type: 'string' }) }) }),
});

/** The unique index of the original files of the passive invoices (`passive_invoice_files`): one file per document. */
export const PASSIVE_FILES_INDEX = Object.freeze({
  key: Object.freeze({ documentId: 1 as const }),
  options: Object.freeze({ name: 'documentId_1', unique: true }),
});

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** Creates one index: `true` when it is there (made now, before, with another name, or being built), `false` after logging the failure (the name and code of the error, never the text of the server's message). */
async function createOne(target: Collection, spec: { readonly key: Readonly<Record<string, 1 | -1>>; readonly options: CreateIndexesOptions & { readonly name: string } }, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await target.createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), index: spec.options.name, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('an index of the documents exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the documents could not be created', fields);
    return false;
  }
}

/**
 * Creates the two indexes the table of the documents reads with in a group database, and reports how it went in the log, never failing: the read that asked for them goes on with its own time limit. Both are always tried, whatever happens to the first.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when both are there, `false` when a creation failed for a reason other than the index being there already or being built (the guard tries again later).
 */
export async function createDocumentsIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const list = await createOne(db.collection('documents'), DOCUMENTS_LIST_INDEX, groupId, logger);
  const customer = await createOne(db.collection('documents'), DOCUMENTS_CUSTOMER_INDEX, groupId, logger);
  return list && customer;
}

/**
 * Creates the unique index of the idempotency of the credit notes in a group database, and reports how it went in the log, never throwing.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when it is there (made now, before, or being built), `false` after logging the failure: no credit note is made without it.
 */
export const createIdempotencyIndex = (db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> => createOne(db.collection('documents'), DOCUMENTS_IDEMPOTENCY_INDEX, groupId, logger);

/**
 * Creates the two unique indexes of the passive invoices in a group database (the key of the duplicates on the documents and the one of the files), and reports how it went in the log, never throwing. Both are always tried.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when both are there, `false` after logging a failure: no passive invoice is registered without them.
 */
export async function createPassiveIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  const key = await createOne(db.collection('documents'), DOCUMENTS_PASSIVE_KEY_INDEX, groupId, logger);
  const file = await createOne(db.collection('passive_invoice_files'), PASSIVE_FILES_INDEX, groupId, logger);
  return key && file;
}

/** Makes sure a group has the indexes of the table of the documents, the first time this process reads them. */
export type DocumentsIndexGuard = GroupIndexGuard;

/** The shortest time before a failed creation of the indexes is tried again. */
export const DOCUMENTS_INDEX_RETRY_MS = GROUP_INDEX_RETRY_MS;

/**
 * Builds the guard of the indexes: once per group and process, never waited for by the request (the promise never rejects), a failure tried again only after {@link DOCUMENTS_INDEX_RETRY_MS}.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createDocumentsIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): DocumentsIndexGuard {
  return createGroupIndexGuard(databases, (db, groupId) => createDocumentsIndexes(db, groupId, logger), DOCUMENTS_INDEX_RETRY_MS, now);
}
