import { MongoBulkWriteError, MongoServerError, ObjectId } from 'mongodb';
import type { AnyBulkWriteOperation, ClientSession, Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/** MongoDB duplicate key error code. */
const DUPLICATE_KEY = 11000;

/** The most documents of a tag or a segment list: the caps are 200 and 100, so one more is read to tell a group that went over. */
const LIST_LIMIT = 201;

/** The assignments one pass of a deletion removes. */
export const DELETE_CHUNK = 1000;

/** The customers one transaction of a manual tagging holds. */
export const TAGGING_CHUNK = 100;

/** The most tags of a customer that were set by hand (the earned ones do not count, see `doc/Technical-Guide.md`). */
export const MAX_MANUAL_TAGS_PER_CUSTOMER = 50;

/** The result of a write that can meet the unique name of another document. */
export type WriteOutcome = 'done' | 'conflict' | 'taken';

/** What a manual tagging of some customers did. */
export interface ManualOutcome {
  /** The customers the tags were applied to. */
  readonly applied: number;
  /** The customers left alone because they would have gone over the cap of manual tags. */
  readonly skipped: number;
}

/** What {@link CrmRepository.applyManual} is given. */
export interface ManualTagging {
  /** The customers, already known to be inside the perimeter and eligible. */
  readonly customerIds: readonly ObjectId[];
  /** When `true` a customer that would go over the cap of manual tags aborts the whole transaction (the removals roll back) with `VALIDATION_ERROR` (`add`, `tooMany`) instead of being left alone: the single tagging of a customer. */
  readonly abortOnSkip?: boolean;
  /** Called after every chunk is committed (and its rows checked again), with what that chunk did: it lets a caller report the partial work of a request that fails on a later chunk. */
  readonly onChunk?: (outcome: ManualOutcome) => void;
  readonly add: readonly ObjectId[];
  readonly remove: readonly ObjectId[];
  /** The user who tags. */
  readonly by: ObjectId;
  readonly at: Date;
}

/** The collections of the CRM tags of a group database, as seen by a caller. The definitions are written only by the group administrator; the assignments by the manual tagging and by the earned writer; the statistics service only reads the assignments. */
export interface CrmRepository {
  listTags(principal: ScopeHolder, access: GroupAccess): Promise<Document[]>;
  findTag(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  /** The tags among some ids that exist (at most the ids asked for). */
  findTags(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  insertTag(principal: ScopeHolder, access: GroupAccess, document: Document): Promise<'done' | 'taken'>;
  /** Applies a change only if the tag still has the revision it was read with, and raises the revision. */
  updateTag(principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number, set: Document): Promise<WriteOutcome>;
  /** Deletes the tag only if it still has the revision it was read with. */
  deleteTag(principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number): Promise<boolean>;
  /**
   * Removes the assignments of a tag (the ones left behind by a deleted tag), in chunks, until none is left or `until` passes.
   *
   * @param until Epoch milliseconds after which no new chunk starts.
   * @returns How many were removed, and whether some are left.
   */
  deleteAssignments(principal: ScopeHolder, access: GroupAccess, tagId: ObjectId, until: number, now: () => number): Promise<{ readonly removed: number; readonly more: boolean }>;
  /** Removes assignments by their own ids, in chunks: the rows one earned write inserted (and no others) when it has to take them back. Returns how many were removed. */
  deleteRows(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<number>;
  /**
   * Looks again at the contacts of some customers that were just tagged and removes the rows of the ones that are no longer eligible: a contact that is gone, deleted or that opposes profiling loses every row; a contact in the trash loses only the rows of `tagIds` (the ones just
   * written: what it had before stays hidden until it is restored). It closes the race with the opposition to profiling and with the deletion, which write their flag first and delete the rows after, while the writers insert first and check after.
   *
   * @param tagIds The tags the caller just wrote.
   * @returns How many rows were removed.
   */
  purgeIneligible(principal: ScopeHolder, access: GroupAccess, customerIds: readonly ObjectId[], tagIds: readonly ObjectId[]): Promise<number>;
  /**
   * Runs `work` in a transaction that first touches the lock document of `scope` of the group, so that two definitions written at the same time (the check of a cap and the insert that follows it) can never both pass: the second one meets a write conflict and runs again. `work` gets a
   * repository whose reads and writes are part of the transaction; it may run more than once, so it must be repeatable, and whatever it throws aborts the transaction.
   */
  serialized<T>(principal: ScopeHolder, access: GroupAccess, scope: 'tags' | 'segments', work: (repository: CrmRepository) => Promise<T>): Promise<T>;
  listSegments(principal: ScopeHolder, access: GroupAccess): Promise<Document[]>;
  findSegment(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  insertSegment(principal: ScopeHolder, access: GroupAccess, document: Document): Promise<'done' | 'taken'>;
  updateSegment(principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number, set: Document): Promise<WriteOutcome>;
  deleteSegment(principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number): Promise<boolean>;
  /** Which of some places (hexadecimal ids) are not a place of the group, or are in the trash. */
  missingPlaces(principal: ScopeHolder, access: GroupAccess, ids: readonly string[]): Promise<Set<string>>;
  /** Which of some products (hexadecimal ids) do not exist in the group, or are in the trash. */
  missingProducts(principal: ScopeHolder, access: GroupAccess, ids: readonly string[]): Promise<Set<string>>;
  /** The tags a customer holds that were set by hand (hexadecimal ids), only the ones whose tag still exists. */
  manualTagsOf(principal: ScopeHolder, access: GroupAccess, customerId: ObjectId): Promise<string[]>;
  /**
   * Applies a manual tagging in transactions of at most {@link TAGGING_CHUNK} customers: the removals, then the additions of the customers that stay within the cap of manual tags (only the rows whose tag still exists count). The cap holds against concurrent writers: every transaction
   * that adds touches the lock document of each customer first, so two of them on the same customer conflict and the second runs again on the committed state. After every chunk the contacts are read again and the rows of the ones no longer eligible are removed.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`add`, `tooMany`) when `abortOnSkip` is set and a customer would go over the cap.
   */
  applyManual(principal: ScopeHolder, access: GroupAccess, tagging: ManualTagging): Promise<ManualOutcome>;
  /** Stores the earned tag for customers (`$setOnInsert`, unordered, a duplicate is a success): the ids of the rows this call inserted (and only those: a row that was there already is not listed), so a writer can take back exactly its own. */
  insertEarned(principal: ScopeHolder, access: GroupAccess, tagId: ObjectId, customerIds: readonly ObjectId[], at: Date): Promise<ObjectId[]>;
}

/** Whether a failure is the answer of a unique index that already holds the value. */
const isDuplicate = (error: unknown): boolean => error instanceof MongoServerError && error.code === DUPLICATE_KEY;

/** The ids of the documents an unordered bulk write inserted. */
const upsertedOf = (result: { readonly upsertedIds: Readonly<Record<number, unknown>> }): ObjectId[] => Object.values(result.upsertedIds) as ObjectId[];

/** The partial result of a bulk write whose every failure is a duplicate key (the rows were there already), or `null` for any other failure. */
function onlyDuplicates(error: unknown): MongoBulkWriteError | null {
  if (error instanceof MongoBulkWriteError) {
    const failures = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors];
    return failures.every((failure) => failure.code === DUPLICATE_KEY) ? error : null;
  }
  return null;
}

/**
 * Builds the repository of the CRM tags. Every collection is the one of the group database opened from the verified access, so another group is never reachable.
 *
 * @param databases Database accessor.
 */
export function createCrmRepository(databases: Databases): CrmRepository {
  const tags = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('crm_tags');
  const segments = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('crm_segments');
  const assignments = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('crm_customer_tags');
  const locks = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection<{ _id: string | ObjectId; n: number }>('crm_locks');
  /** Makes sure the lock documents exist (outside a transaction: inside one, two creations of the same `_id` could end in a duplicate key that is not retried). A duplicate is a success. */
  const ensureLocks = async (principal: ScopeHolder, access: GroupAccess, ids: ReadonlyArray<string | ObjectId>): Promise<void> => {
    try {
      await locks(principal, access).bulkWrite(
        ids.map((id) => ({ updateOne: { filter: { _id: id }, update: { $setOnInsert: { n: 0 } }, upsert: true } })),
        { ordered: false },
      );
    } catch (error) {
      if (onlyDuplicates(error) === null) {
        throw error;
      }
    }
  };
  /** The ids of the manual tags that exist (at most the cap of the tags plus one). Rows whose tag is gone (a deletion that was not finished) are not counted nor shown. */
  const liveManualTags = async (principal: ScopeHolder, access: GroupAccess, session?: ClientSession): Promise<ObjectId[]> =>
    (await bounded(() => tags(principal, access).find({ kind: 'manual' }, { projection: { _id: 1 }, limit: LIST_LIMIT, maxTimeMS: LIST_MAX_TIME_MS, ...(session === undefined ? {} : { session }) }).toArray())).map((document) => document['_id'] as ObjectId);
  /** The common part of the writes of a definition: insert, guarded update, guarded delete. */
  const definitions = (collection: (principal: ScopeHolder, access: GroupAccess) => ReturnType<typeof tags>) => ({
    insert: async (principal: ScopeHolder, access: GroupAccess, document: Document): Promise<'done' | 'taken'> => {
      try {
        await collection(principal, access).insertOne(document);
        return 'done';
      } catch (error) {
        if (isDuplicate(error)) {
          return 'taken';
        }
        throw error;
      }
    },
    update: async (principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number, set: Document): Promise<WriteOutcome> => {
      try {
        // The revision of the rule goes up only when the rule is in the change (a tag has `rule`; a segment never does).
        return (await collection(principal, access).updateOne({ _id: id, revision }, { $set: set, $inc: { revision: 1, ...(Object.hasOwn(set, 'rule') ? { ruleRevision: 1 } : {}) } })).matchedCount === 1 ? 'done' : 'conflict';
      } catch (error) {
        if (isDuplicate(error)) {
          return 'taken';
        }
        throw error;
      }
    },
    remove: async (principal: ScopeHolder, access: GroupAccess, id: ObjectId, revision: number): Promise<boolean> => (await collection(principal, access).deleteOne({ _id: id, revision })).deletedCount === 1,
  });
  const tagWrites = definitions(tags);
  const segmentWrites = definitions(segments);
  /** The ids among `ids` that are not in a result (hexadecimal). */
  const missingOf = (ids: readonly string[], found: readonly Document[]): Set<string> => {
    const present = new Set(found.map((document) => (document['_id'] as ObjectId).toHexString()));
    return new Set(ids.filter((id) => !present.has(id)));
  };
  const purge: CrmRepository['purgeIneligible'] = async (principal, access, customerIds, tagIds) => {
    const found = await bounded(() =>
      groupDatabaseFor(principal, access, databases)
        .collection('contacts')
        .find({ _id: { $in: [...customerIds] } }, { projection: { trash: 1, deleted: 1, profilingOptOut: 1 }, limit: customerIds.length, maxTimeMS: LIST_MAX_TIME_MS })
        .toArray(),
    );
    const contacts = new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), document] as const));
    const forgotten: ObjectId[] = [];
    const hidden: ObjectId[] = [];
    for (const id of customerIds) {
      const contact = contacts.get(id.toHexString());
      if (contact === undefined || contact['deleted'] === true || contact['profilingOptOut'] === true) {
        forgotten.push(id);
      } else if (contact['trash'] === true) {
        hidden.push(id);
      }
    }
    let removed = 0;
    if (forgotten.length > 0) {
      removed += (await assignments(principal, access).deleteMany({ customerId: { $in: forgotten } })).deletedCount;
    }
    if (hidden.length > 0) {
      removed += (await assignments(principal, access).deleteMany({ customerId: { $in: hidden }, tagId: { $in: [...tagIds] } })).deletedCount;
    }
    return removed;
  };
  return {
    listTags: (principal, access) => bounded(() => tags(principal, access).find({}, { sort: { nameLower: 1 }, limit: LIST_LIMIT, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),
    findTag: (principal, access, id) => bounded(() => tags(principal, access).findOne({ _id: id }, { maxTimeMS: LIST_MAX_TIME_MS })),
    findTags: (principal, access, ids) => bounded(() => tags(principal, access).find({ _id: { $in: [...ids] } }, { limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),
    insertTag: tagWrites.insert,
    updateTag: tagWrites.update,
    deleteTag: tagWrites.remove,

    deleteAssignments: async (principal, access, tagId, until, now) => {
      const collection = assignments(principal, access);
      let removed = 0;
      for (;;) {
        const ids = (await collection.find({ tagId }, { projection: { _id: 1 }, limit: DELETE_CHUNK, maxTimeMS: LIST_MAX_TIME_MS }).toArray()).map((document) => document['_id']);
        if (ids.length === 0) {
          return { removed, more: false };
        }
        removed += (await collection.deleteMany({ _id: { $in: ids } })).deletedCount;
        if (ids.length < DELETE_CHUNK) {
          return { removed, more: false };
        }
        if (now() >= until) {
          return { removed, more: true };
        }
      }
    },

    deleteRows: async (principal, access, ids) => {
      let removed = 0;
      for (let start = 0; start < ids.length; start += DELETE_CHUNK) {
        removed += (await assignments(principal, access).deleteMany({ _id: { $in: ids.slice(start, start + DELETE_CHUNK) } })).deletedCount;
      }
      return removed;
    },

    purgeIneligible: purge,

    serialized: async (principal, access, scope, work) => {
      await ensureLocks(principal, access, [scope]);
      return inGroupTransaction(principal, access, databases, async (session) => {
        await locks(principal, access).updateOne({ _id: scope }, { $inc: { n: 1 } }, { session });
        return work(createCrmRepository(sessionDatabases(databases, session, access.groupId)));
      });
    },

    listSegments: (principal, access) => bounded(() => segments(principal, access).find({}, { sort: { nameLower: 1 }, limit: LIST_LIMIT, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),
    findSegment: (principal, access, id) => bounded(() => segments(principal, access).findOne({ _id: id }, { maxTimeMS: LIST_MAX_TIME_MS })),
    insertSegment: segmentWrites.insert,
    updateSegment: segmentWrites.update,
    deleteSegment: segmentWrites.remove,

    missingPlaces: async (principal, access, ids) => {
      const found = await groupMirror(principal, access, databases, 'places').find({ _id: { $in: ids.map((id) => ObjectId.createFromHexString(id)) }, trash: { $ne: true } }, { projection: { _id: 1 }, limit: ids.length });
      return missingOf(ids, found);
    },

    missingProducts: async (principal, access, ids) => {
      const found = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('products')
          .find({ _id: { $in: ids.map((id) => ObjectId.createFromHexString(id)) }, trash: { $ne: true } }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return missingOf(ids, found);
    },

    manualTagsOf: async (principal, access, customerId) =>
      (
        await bounded(async () =>
          assignments(principal, access)
            .find({ customerId, origin: 'manual', tagId: { $in: await liveManualTags(principal, access) } }, { projection: { _id: 0, tagId: 1 }, limit: MAX_MANUAL_TAGS_PER_CUSTOMER + 1, maxTimeMS: LIST_MAX_TIME_MS })
            .toArray(),
        )
      ).map((row) => (row['tagId'] as ObjectId).toHexString()),

    applyManual: async (principal, access, tagging) => {
      let applied = 0;
      let skipped = 0;
      if (tagging.add.length > 0) {
        await ensureLocks(principal, access, tagging.customerIds);
      }
      for (let start = 0; start < tagging.customerIds.length; start += TAGGING_CHUNK) {
        const chunk = tagging.customerIds.slice(start, start + TAGGING_CHUNK);
        const outcome = await inGroupTransaction(principal, access, databases, async (session) => {
          const collection = assignments(principal, access);
          if (tagging.add.length > 0) {
            // The lock of each customer first: a concurrent transaction on the same customer conflicts here and runs again on the committed state, so the cap below cannot be passed by two writers at once.
            await locks(principal, access).updateMany({ _id: { $in: [...chunk] } }, { $inc: { n: 1 } }, { session });
          }
          if (tagging.remove.length > 0) {
            // Only what was set by hand: an earned row is never removed by a person.
            await collection.deleteMany({ customerId: { $in: [...chunk] }, tagId: { $in: [...tagging.remove] }, origin: 'manual' }, { session });
          }
          if (tagging.add.length === 0) {
            return { applied: chunk.length, skipped: 0 };
          }
          const live = await liveManualTags(principal, access, session);
          const held = await collection
            .aggregate<{ _id: ObjectId; total: number; same: number }>(
              [
                { $match: { customerId: { $in: [...chunk] }, origin: 'manual', tagId: { $in: live } } },
                { $group: { _id: '$customerId', total: { $sum: 1 }, same: { $sum: { $cond: [{ $in: ['$tagId', { $literal: [...tagging.add] }] }, 1, 0] } } } },
              ],
              { session, maxTimeMS: LIST_MAX_TIME_MS },
            )
            .toArray();
          const counts = new Map(held.map((row) => [row._id.toHexString(), row]));
          const allowed = chunk.filter((id) => {
            const row = counts.get(id.toHexString());
            return (row?.total ?? 0) + tagging.add.length - (row?.same ?? 0) <= MAX_MANUAL_TAGS_PER_CUSTOMER;
          });
          if (tagging.abortOnSkip === true && allowed.length < chunk.length) {
            throw new AppError('VALIDATION_ERROR', { details: [{ field: 'add', issue: 'tooMany' }] });
          }
          const operations: AnyBulkWriteOperation<Document>[] = allowed.flatMap((customerId) =>
            tagging.add.map((tagId) => ({ updateOne: { filter: { customerId, tagId }, update: { $setOnInsert: { customerId, tagId, origin: 'manual', assignedAt: tagging.at, assignedBy: tagging.by } }, upsert: true } })),
          );
          if (operations.length > 0) {
            await collection.bulkWrite(operations, { session, ordered: false });
          }
          return { applied: allowed.length, skipped: chunk.length - allowed.length };
        });
        if (tagging.add.length > 0) {
          // A contact that opposed profiling, was deleted or trashed while the chunk was written does not keep the rows just made.
          await purge(principal, access, chunk, tagging.add);
        }
        applied += outcome.applied;
        skipped += outcome.skipped;
        tagging.onChunk?.(outcome);
      }
      return { applied, skipped };
    },

    insertEarned: async (principal, access, tagId, customerIds, at) => {
      if (customerIds.length === 0) {
        return [];
      }
      const operations: AnyBulkWriteOperation<Document>[] = customerIds.map((customerId) => ({ updateOne: { filter: { customerId, tagId }, update: { $setOnInsert: { customerId, tagId, origin: 'earned', assignedAt: at } }, upsert: true } }));
      try {
        return upsertedOf(await assignments(principal, access).bulkWrite(operations, { ordered: false }));
      } catch (error) {
        // Two reads that found the same customer at once: the one that lost the race has nothing to do for that row, and the row is there.
        const duplicates = onlyDuplicates(error);
        if (duplicates === null) {
          throw error;
        }
        return upsertedOf(duplicates.result);
      }
    },
  };
}
