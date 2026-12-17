import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { JobHandler, JobOutcome } from '../../shared/jobs/group-jobs.ts';
import { accessOfJob, groupJobCaller } from '../../shared/jobs/job-access.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { StorageRef } from '../stock/stock.repository.ts';
import type { StockService } from '../stock/stock.service.ts';
import type { ResetRepository } from './warehouse-reset.repository.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';

/** The settings of the executor of the resets: the size of the blocks, the pause between them and the lease. All of them are configurable (`WAREHOUSE_RESET_*`) with prudent defaults. */
export interface ResetJobOptions {
  /** How many movements one `deleteMany` takes (never more than the stock allows). */
  readonly batchSize: number;
  /** How many products one transaction of the recomputation of the stock rewrites: smaller than the block of the movements, because each block of products aggregates the movements that remain for all of them (never more than the stock allows). */
  readonly stockBatchSize: number;
  /** Milliseconds the executor waits between two blocks, so a reset never starves the other work of the cluster. */
  readonly pauseMs: number;
  /** Milliseconds a lease lasts; it is renewed after every block, so it must be longer than the slowest block and the pause. */
  readonly leaseMs: number;
  /** How many times a block of the recomputation of the stock is tried before the job gives up (a conflict with a concurrent write is the usual cause of a failure): the same ceiling as the confirmation of an inventory. */
  readonly maxAttempts: number;
  /** Milliseconds before the start of the job that the cutoff is placed at: the movements written in the last moments (by an instance whose clock is a little behind) are never deleted. */
  readonly cutoffMarginMs: number;
}

/** Defaults of {@link ResetJobOptions}: blocks of 200 movements and 50 products, a pause of a quarter of a second, a lease of two minutes, five attempts for a block of the stock, a margin of five seconds. */
export const DEFAULT_RESET_JOB_OPTIONS: ResetJobOptions = Object.freeze({ batchSize: 200, stockBatchSize: 50, pauseMs: 250, leaseMs: 120_000, maxAttempts: 5, cutoffMarginMs: 5000 });

/** Collaborators of {@link createResetJob}. */
export interface ResetJobDeps {
  readonly repository: ResetRepository;
  /** The stock service (not joined to a transaction: each block of products opens its own). */
  readonly stock: Pick<StockService, 'resetStorageStock'>;
  /** The group lookup: a suspended or trashed group stops its jobs, a group that is gone ends them. */
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  /** Whether the storage has an inventory session that is open or being confirmed. */
  readonly inventoryActive: (principal: ScopeHolder, access: GroupAccess, storage: StorageRef) => Promise<boolean>;
  readonly activityLog: ActivityLog;
  /** The indexes of the `warehouse` collection: the job waits for them (it has no client waiting), keeping its lease. */
  readonly warehouseIndexes: WarehouseIndexGuard;
  readonly logger: Logger;
  readonly options: ResetJobOptions;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Waits (tests do not). */
  readonly sleep: (ms: number) => Promise<void>;
  /** Generator of the owner of a lease. */
  readonly newOwner?: () => string;
}

/** The lease was lost to another instance: the executor stops without writing anything. */
class LeaseLost extends Error {
  constructor() {
    super('The lease of the job was lost');
    this.name = 'LeaseLost';
  }
}

/**
 * Builds the executor of the reset of a storage (step MG6), the handler of the background jobs. It takes the job with a lease (so two instances never run it together and a job whose instance died resumes from the state saved in its document) and goes through three phases,
 * always in blocks and with a pause between them, never with one unbounded write:
 * 1. fixes the cutoff `T` (the start minus a margin) and refuses to go on when the storage has an open inventory;
 * 2. deletes the movements of the storage written before `T`, `batchSize` ids at a time (`deleteMany` on a list of ids read through the index `(placeId, storageId, date, _id)`, with the cutoff as a condition on its keys);
 * 3. goes through the products that keep a stock in the storage, `stockBatchSize` at a time, each block in one transaction that sets the stock to the sum of the movements that remain (the ones of the sales and documents written after `T`).
 * Costs and suppliers of the products are never touched. Before the first block it waits for the indexes of the `warehouse` collection (renewing its lease meanwhile). Before **every** block the executor reads the access of the group again: if the group was suspended or trashed it waits (the lease is given back). Until the first movement is deleted it also judges the module and the storage: if the module of the warehouse was switched off, or the point of sale or the storage no longer exists, the job ends `failed` with `featureDisabled` or `placeGone`. Once a block was deleted the job is never interrupted for those reasons: it always finishes the deletion and the recomputation of the stock (the recomputation zeroes the leaves of a storage that is gone too). A block of the recomputation of the stock that fails is tried again (`maxAttempts`, with the pause between the attempts) before the job ends `failed` with `internal` and the phase it stopped in; a new reset of the same storage starts the recomputation again from the beginning. A failure is logged with its cause and recorded in the job in a generic form (`error.code`); the storage is freed either way.
 *
 * @param deps The collaborators.
 * @returns The handler to register under {@link RESET_JOB_KIND}.
 */
export function createResetJob(deps: ResetJobDeps): JobHandler {
  const { repository, stock, groups, options, logger } = deps;
  const newOwner = deps.newOwner ?? (() => new ObjectId().toHexString());
  const batch = Math.max(1, options.batchSize);
  const stockBatch = Math.max(1, options.stockBatchSize);
  return async (ref, context) => {
    const principal = groupJobCaller(ref.groupId);
    if ((await groups.findAccess(ref.groupId)) === null) {
      // The group is gone: nothing can be written in it and nothing remains to run.
      return 'finished';
    }
    const first = await accessOfJob(groups, principal, ref.groupId);
    if (first === null) {
      // The group is suspended or in the trash: the job waits (it resumes when the group is back).
      return 'later';
    }
    /** The access of the group, read again before every block. */
    let access: GroupAccess = first;
    const owner = newOwner();
    const job = await repository.claim(principal, access, ref.jobId, owner, options.leaseMs);
    if (job === null) {
      const known = await repository.findForRun(principal, access, ref.jobId);
      // Not there, or over: the pointer is stale. Otherwise another instance has it.
      return known === null || known['active'] !== true ? 'finished' : 'busy';
    }
    const storageId = job['storageId'] as ObjectId;
    const placeId = job['placeId'] as ObjectId;
    const storage: StorageRef = { placeId, storageId };
    const renew = async (): Promise<void> => {
      if (!(await repository.renew(principal, access, ref.jobId, owner, options.leaseMs))) {
        throw new LeaseLost();
      }
    };
    const save = async (progress: Parameters<ResetRepository['save']>[4]): Promise<void> => {
      if (!(await repository.save(principal, access, ref.jobId, owner, progress))) {
        throw new LeaseLost();
      }
    };
    /** Pauses between two blocks and says whether the executor must go on: `false` when the process is stopping (the lease is given back). */
    const pause = async (): Promise<boolean> => {
      if (context.stopped()) {
        return false;
      }
      await deps.sleep(options.pauseMs);
      await renew();
      return true;
    };
    /** Ends the job in the database, frees the storage and records the alert. */
    const finish = async (holder: string, state: 'completed' | 'failed', code: string | null, held: Document): Promise<void> => {
      const done = new Date(deps.now());
      if (!(await repository.end(principal, access, ref.jobId, holder, { state, finishedAt: done, error: code }))) {
        throw new LeaseLost();
      }
      const final = (await repository.findForRun(principal, access, ref.jobId))!;
      try {
        await deps.activityLog.record({
          category: 'security',
          action: 'warehouse.storageResetFinished',
          outcome: state === 'completed' ? 'success' : 'failure',
          actor: { kind: 'system' },
          groupId: ref.groupId,
          resource: { type: 'warehouseReset', id: ref.jobId.toHexString() },
          metadata: { placeId: (held['placeId'] as ObjectId).toHexString(), storageId: (held['storageId'] as ObjectId).toHexString(), outcome: state, movements: Number(final['movementsDeleted']), products: Number(final['productsProcessed']), errorCode: code },
        });
      } catch (error) {
        logger.error('recording the end of the reset of a storage failed', { error });
      }
    };

    /** Whether the first movement was deleted already (or the job is past that phase): from then on the module and the storage are no longer judged, so a reset is never left half done. */
    let committed = job['phase'] === 'stock' || Number(job['movementsDeleted']) > 0;
    /** Reads the group again before a block: `null` to go on, else what the executor returns (the job is over, or waits for the group). Only a group that is not available stops a job that has begun deleting; the module switched off and a storage that is gone are judged before the first deletion alone. */
    const recheck = async (): Promise<JobOutcome | null> => {
      const fresh = await accessOfJob(groups, principal, ref.groupId);
      if (fresh === null) {
        // Suspended, trashed or gone since the last block: the lease is given back; if the group is gone the next poll finds it so and drops the pointer.
        await repository.release(principal, access, ref.jobId, owner);
        return 'later';
      }
      access = fresh;
      if (committed) {
        return null;
      }
      if (fresh.features.warehouse !== true) {
        await finish(owner, 'failed', 'featureDisabled', job);
        return 'finished';
      }
      if ((await repository.readStorageName(principal, fresh, placeId, storageId)) === null) {
        await finish(owner, 'failed', 'placeGone', job);
        return 'finished';
      }
      return null;
    };
    /** One block of the recomputation of the stock, tried again after a failure up to `maxAttempts` times; `null` when the process is stopping (the lease is given back by the caller). */
    const stockBlock = async (after: ObjectId | null, attempt = 1): Promise<Awaited<ReturnType<typeof stock.resetStorageStock>> | null> => {
      try {
        return await stock.resetStorageStock(principal, access, storage, after, stockBatch);
      } catch (error) {
        if (attempt >= Math.max(1, options.maxAttempts)) {
          throw error;
        }
        logger.warn('a block of the recomputation of the stock of a storage failed, it is tried again', { groupId: ref.groupId.toHexString(), jobId: ref.jobId.toHexString(), attempt, error });
        return (await pause()) ? stockBlock(after, attempt + 1) : null;
      }
    };

    /** Waits until the indexes of the `warehouse` collection are there (a build on a large group can outlast a lease, so the lease is renewed while waiting): the blocks below read through them and never fail for a time limit the indexes would have avoided. */
    const indexesReady = async (): Promise<void> => {
      const ready = deps.warehouseIndexes.ensure(principal, access);
      let settled = false;
      void ready.then(() => {
        settled = true;
      });
      const every = Math.max(1, Math.floor(options.leaseMs / 3));
      while (!settled) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([ready, new Promise<void>((resolve) => (timer = setTimeout(resolve, every)))]);
        clearTimeout(timer);
        await renew();
      }
    };

    try {
      const stop = await recheck();
      if (stop !== null) {
        return stop;
      }
      await indexesReady();
      if (job['state'] === 'queued') {
        if (await deps.inventoryActive(principal, access, storage)) {
          await finish(owner, 'failed', 'inventoryOpen', job);
          return 'finished';
        }
        const cutoff = new Date(deps.now() - options.cutoffMarginMs);
        await save({ state: 'running', phase: 'movements', cutoff, startedAt: new Date(deps.now()) });
        job['cutoff'] = cutoff;
        job['phase'] = 'movements';
      }
      const cutoff = job['cutoff'] as Date;
      // The ids of a collection start with the second they were made in: the movements of the second of the cutoff and of the following ones stay.
      const before = ObjectId.createFromTime(Math.floor(cutoff.getTime() / 1000));
      if (job['phase'] === 'movements') {
        if (job['movementsTotal'] === null || job['movementsTotal'] === undefined) {
          await save({ movementsTotal: await repository.countMovements(principal, access, storage, before) });
        }
        for (;;) {
          const gone = await recheck();
          if (gone !== null) {
            return gone;
          }
          const deleted = await repository.deleteMovementBlock(principal, access, storage, before, batch);
          if (deleted === 0) {
            break;
          }
          committed = true;
          await save({ movementsDeleted: deleted });
          if (!(await pause())) {
            await repository.release(principal, access, ref.jobId, owner);
            return 'later';
          }
        }
        await save({ phase: 'stock', stockCursor: null, productsTotal: await repository.countStockedProducts(principal, access, placeId, storageId) });
        job['phase'] = 'stock';
        job['stockCursor'] = null;
        committed = true;
      }
      let cursor = (job['stockCursor'] as ObjectId | null | undefined) ?? null;
      for (;;) {
        const gone = await recheck();
        if (gone !== null) {
          return gone;
        }
        const block = await stockBlock(cursor);
        if (block === null) {
          await repository.release(principal, access, ref.jobId, owner);
          return 'later';
        }
        if (block.last !== null) {
          cursor = block.last;
          await save({ stockCursor: cursor, productsProcessed: block.count, serialsDropped: block.serialsDropped });
          if (block.serialsDropped > 0) {
            // Ids and a count only, never the serial numbers.
            logger.warn('the reset of a storage did not put back some serial numbers: a product would have had more than it keeps', { groupId: ref.groupId.toHexString(), jobId: ref.jobId.toHexString(), serialsDropped: block.serialsDropped });
          }
        }
        if (block.count < stockBatch) {
          break;
        }
        if (!(await pause())) {
          await repository.release(principal, access, ref.jobId, owner);
          return 'later';
        }
      }
      await finish(owner, 'completed', null, job);
      return 'finished';
    } catch (error) {
      if (error instanceof LeaseLost) {
        return 'later';
      }
      logger.error('the reset of a storage failed', { groupId: ref.groupId.toHexString(), jobId: ref.jobId.toHexString(), error });
      await finish(owner, 'failed', 'internal', job);
      return 'finished';
    }
  };
}
