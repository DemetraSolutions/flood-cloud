import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { claimLease, releaseLease, renewLease } from '../../shared/jobs/job-lease.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { readPlaceCashStorages } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { StorageRef } from '../stock/stock.repository.ts';

/** The longest a count of the work of a reset may take: it is an estimate for the progress bar, never worth failing the job for. */
const COUNT_MAX_TIME_MS = 60_000;

/** The most documents a count of the work of a reset reads. */
const COUNT_LIMIT = 50_000_000;

/** Fields of a job the reads show (the lease and the internal cursor stay inside). */
const PUBLIC_PROJECTION: Document = Object.freeze({ lease: 0, stockCursor: 0 });

/** What a job of reset is made of when it is created: the storage, who asked, and the empty progress. */
export interface NewReset {
  readonly _id: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  readonly companyId: ObjectId;
  readonly storageName: string;
  readonly requestedBy: ObjectId;
  readonly requestedByRole: string;
  readonly createdAt: Date;
}

/** The fields a running job changes, always together with the lease of its owner. */
export interface ResetProgress {
  readonly state?: 'running';
  readonly phase?: 'movements' | 'stock';
  readonly cutoff?: Date;
  readonly startedAt?: Date;
  readonly movementsTotal?: number | null;
  readonly productsTotal?: number | null;
  readonly stockCursor?: ObjectId | null;
  /** Added to the count of the movements deleted. */
  readonly movementsDeleted?: number;
  /** Added to the count of the products rewritten. */
  readonly productsProcessed?: number;
  /** Added to the count of the serial numbers that were not put back (the product would have had more than the most it keeps). */
  readonly serialsDropped?: number;
}

/** How a job ends. */
export interface ResetEnd {
  readonly state: 'completed' | 'failed';
  readonly finishedAt: Date;
  /** The generic code of a failure; `null` when it completed. */
  readonly error: string | null;
}

/** The jobs that reset a storage, the movements they delete and the products they count, as the module sees them. Every read and write is scoped to the group of the verified access. */
export interface ResetRepository {
  /** The name of a storage of a point of sale, as the copy of the point of sale in the common database says; `null` when the point of sale has no such storage. */
  readStorageName(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, storageId: ObjectId): Promise<string | null>;
  /**
   * Inserts a queued job. `null` when the storage already has an active one (the unique index on `storageId` while `active`): the caller answers `409`.
   *
   * @throws {Error} Any other failure of the database.
   */
  insert(principal: ScopeHolder, access: GroupAccess, reset: NewReset): Promise<boolean>;
  /** One job as the reads show it, in the perimeter of the caller. */
  findOne(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /** The active job of a storage (the pair `(placeId, storageId)`: a duplicated point of sale has storages with the same ids), `null` when there is none. */
  findActive(principal: ScopeHolder, access: GroupAccess, storage: StorageRef): Promise<Document | null>;
  /** One page of the jobs, newest first (`_id` descending). */
  list(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /** The end of the last completed reset of a storage, `null` when it never completed one. */
  lastCompletedAt(principal: ScopeHolder, access: GroupAccess, storage: StorageRef): Promise<Date | null>;
  /** The job with its internal fields, for the executor. */
  findForRun(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  /** Takes the lease of an active job; the job as it is now, or `null` when it is not active or another instance holds the lease. */
  claim(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, leaseMs: number): Promise<Document | null>;
  /** Moves the lease forward; `false` when it is lost. */
  renew(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, leaseMs: number): Promise<boolean>;
  /** Gives the lease back. */
  release(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string): Promise<void>;
  /** Saves progress, only if `owner` still holds the lease; `false` when it does not (the executor must stop). */
  save(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, progress: ResetProgress): Promise<boolean>;
  /** Ends a job (state, `finishedAt`, the generic error; the phase becomes `done` only for a job that completed, a failed one keeps the phase it stopped in), clears `active` so the storage is free, and gives the lease back; only if `owner` still holds it. */
  end(principal: ScopeHolder, access: GroupAccess, id: ObjectId, owner: string, end: ResetEnd): Promise<boolean>;
  /** How many movements of the storage the reset will delete (before the cutoff), `null` when the count took too long. */
  countMovements(principal: ScopeHolder, access: GroupAccess, storage: StorageRef, before: ObjectId): Promise<number | null>;
  /**
   * Deletes the next block of the movements of the storage that are older than the cutoff: reads at most `limit` ids (`placeId` and `storageId` as ids or as the text the legacy wrote, `_id` before the cutoff as a condition on the keys of the index `(placeId, storageId, date, _id)`, so in index order and with no sort: the order of the deletion does not matter) and deletes exactly those, with one `deleteMany` on
   * their ids. The movements that are not older than the cutoff are never touched.
   *
   * @returns How many movements were deleted; `0` when none is left.
   */
  deleteMovementBlock(principal: ScopeHolder, access: GroupAccess, storage: StorageRef, before: ObjectId, limit: number): Promise<number>;
  /** How many products keep a stock in the storage, `null` when the count took too long. */
  countStockedProducts(principal: ScopeHolder, access: GroupAccess, placeId: ObjectId, storageId: ObjectId): Promise<number | null>;
}

/** `E11000`: a document with the same key exists already. */
const DUPLICATE_KEY = 11000;

/** Whether a failure is the duplicate key of the unique index of the active job. */
const isDuplicate = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === DUPLICATE_KEY;

/**
 * Builds the repository of the resets over a database accessor.
 *
 * @param databases Database accessor.
 */
export function createResetRepository(databases: Databases): ResetRepository {
  const resets = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('warehouse_storage_resets');
  const movements = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('warehouse');
  /** The documents of the legacy may have the ids as text. */
  const either = (id: ObjectId): { $in: (ObjectId | string)[] } => ({ $in: [id, id.toHexString()] });
  /** The condition on the movements of a storage: the pair, never the storage id alone (a duplicated point of sale has storages with the same ids). */
  const inStorage = (storage: StorageRef): Document => ({ placeId: either(storage.placeId), storageId: either(storage.storageId) });
  return {
    readStorageName: async (principal, access, placeId, storageId) => {
      const place = await bounded(() => readPlaceCashStorages(principal, access, databases, placeId));
      const found = (Array.isArray(place?.['storages']) ? (place['storages'] as unknown[]) : []).find((entry): entry is Document => typeof entry === 'object' && entry !== null && (entry as Document)['id'] instanceof ObjectId && ((entry as Document)['id'] as ObjectId).equals(storageId));
      return found === undefined ? null : typeof found['name'] === 'string' ? found['name'] : '';
    },

    insert: async (principal, access, reset) => {
      try {
        await resets(principal, access).insertOne({
          ...reset,
          v: 1,
          active: true,
          state: 'queued',
          phase: 'queued',
          cutoff: null,
          movementsTotal: null,
          movementsDeleted: 0,
          productsTotal: null,
          productsProcessed: 0,
          serialsDropped: 0,
          stockCursor: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: reset.createdAt,
          error: null,
          lease: null,
        });
        return true;
      } catch (error) {
        if (isDuplicate(error)) {
          return false;
        }
        throw error;
      }
    },

    findOne: (principal, access, filter) => bounded(() => resets(principal, access).findOne(filter, { projection: { ...PUBLIC_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    findActive: (principal, access, storage) => bounded(() => resets(principal, access).findOne({ placeId: storage.placeId, storageId: storage.storageId, active: true }, { projection: { ...PUBLIC_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS })),

    list: (principal, access, filter, limit) => bounded(() => resets(principal, access).find(filter, { projection: { ...PUBLIC_PROJECTION }, sort: { _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    lastCompletedAt: async (principal, access, storage) => {
      const last = await bounded(() => resets(principal, access).findOne({ placeId: storage.placeId, storageId: storage.storageId, state: 'completed' }, { projection: { finishedAt: 1 }, sort: { finishedAt: -1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      return last?.['finishedAt'] instanceof Date ? last['finishedAt'] : null;
    },

    findForRun: (principal, access, id) => bounded(() => resets(principal, access).findOne({ _id: id }, { maxTimeMS: LIST_MAX_TIME_MS })),

    claim: (principal, access, id, owner, leaseMs) => claimLease(resets(principal, access), { _id: id, active: true }, owner, leaseMs),

    renew: (principal, access, id, owner, leaseMs) => renewLease(resets(principal, access), id, owner, leaseMs),

    release: (principal, access, id, owner) => releaseLease(resets(principal, access), id, owner),

    save: async (principal, access, id, owner, progress) => {
      const { movementsDeleted, productsProcessed, serialsDropped, ...set } = progress;
      const update: Document = { $set: { ...set, updatedAt: new Date() } };
      const increments = { ...(movementsDeleted === undefined ? {} : { movementsDeleted }), ...(productsProcessed === undefined ? {} : { productsProcessed }), ...(serialsDropped === undefined || serialsDropped === 0 ? {} : { serialsDropped }) };
      if (Object.keys(increments).length > 0) {
        update['$inc'] = increments;
      }
      return (await resets(principal, access).updateOne({ _id: id, 'lease.owner': owner }, update)).matchedCount === 1;
    },

    end: async (principal, access, id, owner, end) =>
      // A job that completed is in the phase `done`; one that failed keeps the phase it stopped in, so the reads say where it broke.
      (await resets(principal, access).updateOne({ _id: id, 'lease.owner': owner }, { $set: { state: end.state, ...(end.state === 'completed' ? { phase: 'done' } : {}), finishedAt: end.finishedAt, updatedAt: end.finishedAt, error: end.error === null ? null : { code: end.error }, lease: null }, $unset: { active: '' } })).matchedCount === 1,

    countMovements: async (principal, access, storage, before) => {
      try {
        return await movements(principal, access).countDocuments({ ...inStorage(storage), _id: { $lt: before } }, { limit: COUNT_LIMIT, maxTimeMS: COUNT_MAX_TIME_MS });
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 50) {
          return null;
        }
        throw error;
      }
    },

    deleteMovementBlock: async (principal, access, storage, before, limit) => {
      const ids = (await bounded(() => movements(principal, access).find({ ...inStorage(storage), _id: { $lt: before } }, { projection: { _id: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray())).map((document) => document['_id'] as ObjectId);
      if (ids.length === 0) {
        return 0;
      }
      return (await movements(principal, access).deleteMany({ _id: { $in: ids } })).deletedCount;
    },

    countStockedProducts: async (principal, access, placeId, storageId) => {
      try {
        return await groupDatabaseFor(principal, access, databases)
          .collection('products')
          .countDocuments({ [['quantity', `__${placeId.toHexString()}`, `__${storageId.toHexString()}`, 'value'].join('.')]: { $exists: true } }, { limit: COUNT_LIMIT, maxTimeMS: COUNT_MAX_TIME_MS });
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 50) {
          return null;
        }
        throw error;
      }
    },
  };
}
