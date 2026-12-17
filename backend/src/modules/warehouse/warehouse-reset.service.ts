import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { JobRef } from '../../shared/jobs/group-jobs.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import type { StorageRef } from '../stock/stock.repository.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { movementsPerimeter } from './warehouse.filters.ts';
import type { WarehouseResetIndexGuard } from './warehouse-reset.indexes.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';
import type { ResetRepository } from './warehouse-reset.repository.ts';
import { RESETS_DEFAULT_LIMIT, decodeIdCursor, encodeIdCursor } from './warehouse-reset.schemas.ts';
import type { CreateResetBody, ResetsQuery } from './warehouse-reset.schemas.ts';

/** The kind of the job of a reset in the pointers of the background jobs. */
export const RESET_JOB_KIND = 'warehouse.storageReset';

/** A reset job as the API shows it: where it is, how far, and how it ended. Never the lease, never an internal cursor, never the text of an error. */
export interface ResetDetail {
  readonly id: string;
  readonly placeId: string;
  readonly storageId: string;
  /** The name of the storage when the reset was asked for. */
  readonly storageName: string;
  readonly state: 'queued' | 'running' | 'completed' | 'failed';
  /** `queued`, `movements` (the movements of the storage are being deleted), `stock` (the stock of its products is being recomputed) or `done`. */
  readonly phase: string;
  /** ISO 8601: the instant that splits what is deleted (what was written before it) from what stays (what a sale or a document wrote after it). `null` until the job starts. */
  readonly cutoff: string | null;
  readonly progress: {
    readonly movementsDeleted: number;
    /** An estimate made when the job starts; `null` when it could not be made. */
    readonly movementsTotal: number | null;
    readonly productsProcessed: number;
    readonly productsTotal: number | null;
    /** Serial numbers that were not put back because the product would have had more than the most it keeps (`0` normally). */
    readonly serialsDropped: number;
  };
  /** The id of the user who asked for the reset. */
  readonly requestedBy: string | null;
  /** The name that user is shown with (first name and surname, never the username): `null` when he does not exist any more, has no name or is not a user of the group of the access (a platform administrator and a dealer are never named). */
  readonly requestedByName: string | null;
  readonly createdAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  /** The generic code of a failure (`internal`, `inventoryOpen`); `null` for a job that did not fail. */
  readonly error: { readonly code: string } | null;
}

/** One page of the resets. */
export interface ResetsPage {
  readonly items: ResetDetail[];
  readonly page: PageInfo;
}

const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);
const idText = (value: unknown): string | null => (value instanceof ObjectId ? value.toHexString() : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const total = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * The public shape of a stored reset job.
 *
 * @param stored The job, read without its lease.
 * @param names The names of the users of the group by hexadecimal id (see {@link ResetServiceDeps.authors}); without it, or without the author in it, `requestedByName` is `null`.
 */
export function resetDetail(stored: Document, names: ReadonlyMap<string, string> = new Map()): ResetDetail {
  const error = stored['error'] as { code?: unknown } | null | undefined;
  return {
    id: (stored['_id'] as ObjectId).toHexString(),
    placeId: idText(stored['placeId']) ?? '',
    storageId: idText(stored['storageId']) ?? '',
    storageName: typeof stored['storageName'] === 'string' ? stored['storageName'] : '',
    state: stored['state'] as ResetDetail['state'],
    phase: typeof stored['phase'] === 'string' ? stored['phase'] : 'queued',
    cutoff: iso(stored['cutoff']),
    progress: { movementsDeleted: count(stored['movementsDeleted']), movementsTotal: total(stored['movementsTotal']), productsProcessed: count(stored['productsProcessed']), productsTotal: total(stored['productsTotal']), serialsDropped: count(stored['serialsDropped']) },
    requestedBy: idText(stored['requestedBy']),
    requestedByName: names.get(idText(stored['requestedBy']) ?? '') ?? null,
    createdAt: iso(stored['createdAt']),
    startedAt: iso(stored['startedAt']),
    finishedAt: iso(stored['finishedAt']),
    error: typeof error?.code === 'string' ? { code: error.code } : null,
  };
}

/** The business rules of the reset of a storage. */
export interface ResetService {
  /**
   * Asks for the reset of a storage: judges the point of sale (in the perimeter of the caller, with its company) and the storage, compares the name typed by the user with the one read from the database (the strong confirmation), refuses while the storage has an open inventory
   * or an active reset, creates the job and starts the executor. The job runs in the background; the answer is the job as it is, `queued`.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR`: `placeId`, `storageId` `incorrect` (not found, in the trash, outside the perimeter or of another group: the same answer), `storageName` `incorrect` (it is not the name of the storage); `CONFLICT`: `storageId` `inventoryOpen`, `storageId` `resetInProgress`;
   * `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: CreateResetBody, client: ClientContext): Promise<ResetDetail>;
  /**
   * One reset job, in the perimeter of the caller.
   *
   * @throws {AppError} `NOT_FOUND` when it does not exist, is of another group or outside the perimeter (the same answer).
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<ResetDetail>;
  /** One page of the jobs, newest first, in the perimeter of the caller. @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`). */
  list(principal: AuthPrincipal, access: GroupAccess, query: ResetsQuery): Promise<ResetsPage>;
  /**
   * When the last reset of a storage that completed ended: the instant a report of the warehouse (the stock at a date, the movements) must not look before for that storage, because the history before it was deleted. `null` for a storage never reset. An internal read: no route.
   *
   * @param principal The caller (a user, or the group scope of a job).
   * @param access The verified group access.
   * @param storage The storage, as the pair `(placeId, storageId)`.
   */
  lastResetOf(principal: ScopeHolder, access: GroupAccess, storage: StorageRef): Promise<Date | null>;
}

/** Collaborators of {@link createResetService}. */
export interface ResetServiceDeps {
  readonly repository: ResetRepository;
  /** The points of sale of the group inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The company of a point of sale. */
  readonly source: Pick<DocumentsSourceRepository, 'findCompany'>;
  /** The unique index of the jobs (a small collection of its own): the write that depends on it waits for it. */
  readonly indexes: WarehouseResetIndexGuard;
  /** The indexes of the `warehouse` collection (the blocks of the reset read it): started, never awaited by a request. */
  readonly warehouseIndexes: WarehouseIndexGuard;
  /** The names of the authors of the jobs, read once per response; without it no name is shown. */
  readonly authors?: { authorNames(access: GroupAccess, userIds: readonly ObjectId[]): Promise<Map<string, string>> };
  /** Whether the storage has an inventory session that is open or being confirmed. */
  readonly inventoryActive: (principal: ScopeHolder, access: GroupAccess, storage: StorageRef) => Promise<boolean>;
  /** The pointers of the background jobs and the executor: the pointer is written before the job, and the executor asked to look at once. */
  readonly jobs: { readonly add: (ref: JobRef) => Promise<void>; readonly remove: (ref: JobRef) => Promise<void>; readonly kick: (ref: JobRef) => void };
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of the jobs. */
  readonly newId?: () => ObjectId;
}

const invalid = (field: string, issue = 'incorrect'): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue }] });
const conflict = (issue: string): AppError => new AppError('CONFLICT', { details: [{ field: 'storageId', issue }] });

/**
 * Builds the service of the reset of a storage.
 *
 * @param deps The collaborators.
 */
export function createResetService(deps: ResetServiceDeps): ResetService {
  const { repository, directory, source, activityLog, jobs } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const namesOf = async (access: GroupAccess, jobs: readonly Document[]): Promise<Map<string, string>> => {
    const ids = [...new Set(jobs.flatMap((job) => (job['requestedBy'] instanceof ObjectId ? [job['requestedBy'].toHexString()] : [])))].map((hex) => ObjectId.createFromHexString(hex));
    return deps.authors === undefined ? new Map() : deps.authors.authorNames(access, ids);
  };
  const perimeter = (principal: AuthPrincipal): Filter<Document> => movementsPerimeter(principal.scope);
  return {
    create: async (principal, access, body, client) => {
      const [place] = await directory.findPlaces(principal, access, [body.placeId]);
      if (place === undefined || place.companyId === null || (await source.findCompany(principal, access, place.companyId)) === null) {
        throw invalid('placeId');
      }
      const name = await repository.readStorageName(principal, access, body.placeId, body.storageId);
      if (name === null) {
        throw invalid('storageId');
      }
      // The strong confirmation: the name typed by the user is compared with the one of the database, never trusted from the client.
      if (name.trim() !== body.storageName) {
        throw invalid('storageName');
      }
      await deps.indexes.ensure(principal, access);
      void deps.warehouseIndexes.ensure(principal, access);
      if (await deps.inventoryActive(principal, access, { placeId: body.placeId, storageId: body.storageId })) {
        throw conflict('inventoryOpen');
      }
      if ((await repository.findActive(principal, access, { placeId: body.placeId, storageId: body.storageId })) !== null) {
        throw conflict('resetInProgress');
      }
      const id = newId();
      const ref: JobRef = { kind: RESET_JOB_KIND, groupId: access.groupId, jobId: id };
      // The trace comes first, and a failure of the log fails the request: a reset deletes the history of a storage, so it never starts untraced.
      await activityLog.record({
        category: 'security',
        action: 'warehouse.storageResetStarted',
        outcome: 'success',
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'warehouseReset', id: id.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { placeId: body.placeId.toHexString(), storageId: body.storageId.toHexString() },
      });
      await jobs.add(ref);
      const created = await repository.insert(principal, access, { _id: id, placeId: body.placeId, storageId: body.storageId, companyId: place.companyId, storageName: name.trim(), requestedBy: principal.userId, requestedByRole: principal.role, createdAt: new Date(deps.now()) });
      if (!created) {
        await jobs.remove(ref);
        throw conflict('resetInProgress');
      }
      jobs.kick(ref);
      const job = (await repository.findOne(principal, access, { _id: id }))!;
      return resetDetail(job, await namesOf(access, [job]));
    },

    get: async (principal, access, id) => {
      const stored = await repository.findOne(principal, access, { $and: [perimeter(principal), { _id: id }] });
      if (stored === null) {
        throw new AppError('NOT_FOUND');
      }
      return resetDetail(stored, await namesOf(access, [stored]));
    },

    list: async (principal, access, query) => {
      const limit = query.limit ?? RESETS_DEFAULT_LIMIT;
      const conditions: Filter<Document>[] = [perimeter(principal)];
      for (const field of ['placeId', 'storageId'] as const) {
        if (query[field] !== undefined) {
          conditions.push({ [field]: query[field] });
        }
      }
      if (query.state !== undefined) {
        conditions.push({ state: query.state });
      }
      if (query.cursor !== undefined) {
        conditions.push({ _id: { $lt: decodeIdCursor(query.cursor) } });
      }
      const stored = await repository.list(principal, access, { $and: conditions }, limit + 1);
      const kept = stored.slice(0, limit);
      const names = await namesOf(access, kept);
      return { items: kept.map((job) => resetDetail(job, names)), page: { limit, next: stored.length > limit ? encodeIdCursor(kept[kept.length - 1]!['_id'] as ObjectId) : null } };
    },

    lastResetOf: (principal, access, storage) => repository.lastCompletedAt(principal, access, storage),
  };
}
