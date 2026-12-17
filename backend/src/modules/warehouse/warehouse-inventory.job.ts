import { ObjectId } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { JobHandler, JobOutcome, JobRef } from '../../shared/jobs/group-jobs.ts';
import { accessOfJob, groupJobCaller } from '../../shared/jobs/job-access.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { Role } from '../../shared/security/rbac/permissions.ts';
import { roundStock } from '../stock/stock.resolve.ts';
import { writeCorrection } from './warehouse.operations.ts';
import { chunkCorrections, correctionFor, countsInBlock } from './warehouse-inventory.tracked.ts';
import type { AppliedCountInput, CountAnomaly } from './warehouse-inventory.tracked.ts';
import type { WarehouseDeps } from './warehouse.service.ts';
import type { AppliedCount, InventoryRepository, ProductSnapshot, StoredCount } from './warehouse-inventory.repository.ts';

/** The most products one block of the confirmation corrects: the most lines the stock takes in one call. */
export const MAX_CONFIRMATION_BLOCK = 500;

/** The settings of the executor of the confirmations. */
export interface InventoryJobOptions {
  /** Products per block (at most {@link MAX_CONFIRMATION_BLOCK}). */
  readonly batchSize: number;
  /** Milliseconds between two blocks of a confirmation that runs in the background. */
  readonly pauseMs: number;
  /** Milliseconds a lease lasts; renewed after every block. */
  readonly leaseMs: number;
  /** Consecutive failed attempts (in the background) before the session goes to `failed`. */
  readonly maxAttempts: number;
}

/** Defaults of {@link InventoryJobOptions}. */
export const DEFAULT_INVENTORY_JOB_OPTIONS: InventoryJobOptions = Object.freeze({ batchSize: 500, pauseMs: 100, leaseMs: 120_000, maxAttempts: 5 });

/** Collaborators of {@link createInventoryJob}. */
export interface InventoryJobDeps {
  readonly databases: Databases;
  readonly repository: InventoryRepository;
  /** Builds the repository over a database accessor (the one of a transaction). */
  readonly repositoryOver: (databases: Databases) => InventoryRepository;
  /** The collaborators of the correction (the same the manual corrections use). */
  readonly warehouse: WarehouseDeps;
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  readonly options: InventoryJobOptions;
  readonly sleep: (ms: number) => Promise<void>;
  readonly newOwner?: () => string;
  readonly newId?: () => ObjectId;
}

/** The lease was lost to another instance. */
class LeaseLost extends Error {
  constructor() {
    super('The lease of the confirmation was lost');
    this.name = 'LeaseLost';
  }
}

/** The executor of the confirmations: the handler for the background runner and the function the request calls to run the first blocks inline. */
export interface InventoryJob {
  /** The handler to register under the kind of the confirmation jobs. */
  readonly handler: JobHandler;
  /** Runs at most `maxBlocks` blocks without pauses; `finished` when the session ended, `later` when blocks remain (or another instance holds the lease). */
  readonly run: (ref: JobRef, maxBlocks: number) => Promise<JobOutcome>;
}

/**
 * Builds the executor of the confirmation of an inventory session (step MG5). A confirmation is a state machine saved in the session: phase `counts` (the counts, 500 at a time, in the order of the products: each block reads the counts after the last product of the previous one, saved in the progress, and still only the ones not applied yet), then `uncounted` (only with the choice `zero`: the products of the perimeter that have no count,
 * 500 at a time, in the order of their ids, corrected to zero), then `done`. Each block is **one transaction**: it reads the stock at that moment, writes the correction (an operation of the manual kind, `LC`/`DC`, linked to the session by `floodCloud.inventory`), marks the counts applied and
 * advances the saved progress, so a crash leaves either the whole block or none of it and the confirmation resumes from the next one; nothing is applied twice. A block fails with `409` while the storage is being reset, and the executor then waits and tries again.
 *
 * @param deps The collaborators.
 */
export function createInventoryJob(deps: InventoryJobDeps): InventoryJob {
  const { repository, groups, options, logger, databases } = deps;
  const newOwner = deps.newOwner ?? (() => new ObjectId().toHexString());
  const newId = deps.newId ?? (() => new ObjectId());
  const batch = Math.min(MAX_CONFIRMATION_BLOCK, Math.max(1, options.batchSize));

  const run = async (ref: JobRef, maxBlocks: number, pause: (() => Promise<boolean>) | null, inline: boolean): Promise<JobOutcome> => {
    const principal = groupJobCaller(ref.groupId);
    if ((await groups.findAccess(ref.groupId)) === null) {
      return 'finished';
    }
    const access = await accessOfJob(groups, principal, ref.groupId);
    if (access === null) {
      return 'later';
    }
    const owner = newOwner();
    const claimed = await repository.claim(principal, access, ref.jobId, owner, options.leaseMs);
    if (claimed === null) {
      const known = await repository.findForRun(principal, access, ref.jobId);
      return known === null || known['state'] !== 'confirming' ? 'finished' : 'busy';
    }
    const storageId = claimed['storageId'] as ObjectId;
    const placeId = claimed['placeId'] as ObjectId;
    const companyId = claimed['companyId'] as ObjectId;
    const confirmation = claimed['confirmation'] as { phase: 'counts' | 'uncounted' | 'done'; cursor: ObjectId | null; uncounted: 'keep' | 'zero'; date: Date; requestedBy: ObjectId; requestedByRole: Role };
    let phase = confirmation.phase;
    let cursor = confirmation.cursor;
    let blocks = 0;
    const save = async (dbRepo: InventoryRepository, progress: Parameters<InventoryRepository['saveProgress']>[4]): Promise<void> => {
      if (!(await dbRepo.saveProgress(principal, access, ref.jobId, owner, progress))) {
        throw new LeaseLost();
      }
    };
    /**
     * One block, in one transaction: the correction, the counts marked applied (with the stock they were applied against, the difference, the cost and, for a tracked product, the lots and the serial numbers it was compared with, frozen on them) and the progress. A count of a tracked product
     * is turned into the lots, the part with no lot and the serial numbers it says (`correctionFor`); the lines are written in as many corrections as the stock takes (each one at most 500 movement lines and 2000 lots and serial numbers), all in this transaction.
     */
    const correct = async (lines: readonly (AppliedCountInput & { readonly productId: ObjectId })[], applying: readonly StoredCount[], next: { phase: 'counts' | 'uncounted' | 'done'; cursor: ObjectId | null }): Promise<void> => {
      await inGroupTransaction(principal, access, databases, async (session) => {
        const dbs = sessionDatabases(databases, session, access.groupId);
        const over = deps.repositoryOver(dbs);
        const storage = { placeId, storageId };
        // One read for the whole block, in the transaction: the stock the correction below is computed against (it reads the same snapshot) and the cost at that moment.
        const snapshot = applying.length === 0 ? new Map<string, ProductSnapshot>() : await over.snapshotOf(principal, access, claimed, applying.map((count) => count.productId));
        // The products that are tracked are read in the same snapshot: only in a group that tracks (the others write the totals, as always).
        const enabled = (await deps.warehouse.stock.setup(principal, access)).stockTracking === true;
        const views = enabled ? await deps.warehouse.stockOver(dbs).trackedStocks(principal, access, lines.map((line) => line.productId), storage) : new Map();
        const built = lines.map((line) => correctionFor(line.productId, line, views.get(line.productId.toHexString()), storage, enabled));
        const movementIds: ObjectId[] = [];
        let differences = 0;
        let skipped = 0;
        for (const chunk of chunkCorrections(
          built.map((entry) => entry.line),
          built.map((entry) => entry.expected.expectedSerials?.numbers.length ?? 0),
        )) {
          const outcome = await writeCorrection(
            deps.warehouse,
            dbs,
            principal,
            access,
            { origin: newId(), companyId, placeId, storageId, date: confirmation.date, lines: chunk, floodCloud: { inventory: { id: ref.jobId, block: blocks + 1 } }, invalidStock: 'skip' },
            { userId: confirmation.requestedBy },
          );
          movementIds.push(...outcome.movementIds);
          differences += outcome.differences;
          skipped += outcome.skipped.length;
        }
        const expectedOf = new Map(lines.map((line, index) => [line.productId.toHexString(), built[index]!.expected]));
        const applied = applying.map((count): AppliedCount => {
          const { stock, unitCost } = snapshot.get(count.productId.toHexString())!;
          return { id: count.id, expectedQuantity: stock, difference: stock === null ? null : roundStock(count.countedQuantity - stock), unitCost, expected: expectedOf.get(count.productId.toHexString())! };
        });
        const anomalies: Partial<Record<CountAnomaly, number>> = {};
        for (const entry of built) {
          for (const code of entry.anomalies) {
            anomalies[code] = (anomalies[code] ?? 0) + 1;
          }
        }
        await over.markApplied(principal, access, applied, new Date(), blocks + 1);
        await save(over, { phase: next.phase, cursor: next.cursor, blocks: 1, movements: movementIds.length, differences, skipped, anomalies });
      });
      blocks += 1;
      phase = next.phase;
      cursor = next.cursor;
    };
    try {
      while (phase !== 'done') {
        if (blocks >= maxBlocks) {
          await repository.release(principal, access, ref.jobId, owner);
          return 'later';
        }
        if (phase === 'counts') {
          const read = await repository.nextCounts(principal, access, ref.jobId, cursor, batch);
          // A block closes when the lots and serial numbers it names pass the limit, and the next one starts after the last product it took.
          const counts = read.slice(0, countsInBlock(read));
          if (counts.length === 0) {
            await save(repository, { phase: confirmation.uncounted === 'zero' ? 'uncounted' : 'done', cursor: null });
            phase = confirmation.uncounted === 'zero' ? 'uncounted' : 'done';
            cursor = null;
            continue;
          }
          await correct(counts, counts, { phase: 'counts', cursor: counts[counts.length - 1]!.productId });
        } else {
          const page = await repository.productsPage(principal, access, claimed, cursor, batch, null);
          const counted = await repository.countsFor(principal, access, ref.jobId, page.map((product) => product.id));
          const lines = page.filter((product) => !counted.has(product.id.toHexString())).map((product) => ({ productId: product.id, countedQuantity: 0 }));
          const next = { phase: page.length < batch ? ('done' as const) : ('uncounted' as const), cursor: page.length === 0 ? cursor : page[page.length - 1]!.id };
          if (lines.length === 0) {
            await save(repository, { phase: next.phase, cursor: next.cursor });
            phase = next.phase;
            cursor = next.cursor;
          } else {
            await correct(lines, [], next);
          }
        }
        if (phase !== 'done') {
          if (pause !== null && !(await pause())) {
            await repository.release(principal, access, ref.jobId, owner);
            return 'later';
          }
          if (!(await repository.renew(principal, access, ref.jobId, owner, options.leaseMs))) {
            throw new LeaseLost();
          }
        }
      }
      const at = new Date();
      const frozen = await repository.frozenTotals(principal, access, ref.jobId);
      if (!(await repository.confirm(principal, access, ref.jobId, owner, at, { perimeter: await repository.countPerimeter(principal, access, claimed), counted: await repository.countCounts(principal, access, ref.jobId), increaseValue: frozen.increaseValue, decreaseValue: frozen.decreaseValue }))) {
        throw new LeaseLost();
      }
      await recordEnd(ref, claimed);
      return 'finished';
    } catch (error) {
      if (error instanceof LeaseLost) {
        return 'later';
      }
      if (inline) {
        // The client asked for this work and is told why it stopped; the session stays `confirming` and the executor in the background takes it from the next block.
        await repository.release(principal, access, ref.jobId, owner);
        throw error;
      }
      if (error instanceof AppError && error.code === 'CONFLICT') {
        // A reset of the storage is running: wait, it is not a failure of the confirmation.
        await repository.release(principal, access, ref.jobId, owner);
        return 'later';
      }
      logger.error('a block of the confirmation of an inventory failed', { groupId: ref.groupId.toHexString(), jobId: ref.jobId.toHexString(), error });
      const attempts = await repository.recordFailure(principal, access, ref.jobId, owner, options.maxAttempts, new Date());
      if (attempts === null || attempts < options.maxAttempts) {
        return 'later';
      }
      await recordFailed(ref, claimed, attempts);
      return 'finished';
    }
  };

  /** Records, as an alert, that the confirmation gave up; a failure to record is logged, never raised. */
  const recordFailed = async (ref: JobRef, session: { readonly [key: string]: unknown }, attempts: number): Promise<void> => {
    try {
      await deps.activityLog.record({
        category: 'security',
        action: 'warehouse.inventoryConfirmationFailed',
        outcome: 'failure',
        actor: { kind: 'system' },
        groupId: ref.groupId,
        resource: { type: 'warehouseInventory', id: ref.jobId.toHexString() },
        metadata: { placeId: (session['placeId'] as ObjectId).toHexString(), storageId: (session['storageId'] as ObjectId).toHexString(), attempts, errorCode: 'internal' },
      });
    } catch (error) {
      logger.error('recording the failure of the confirmation of an inventory failed', { error });
    }
  };

  /** Records that the confirmation ended; a failure is logged, never raised (the work is done). */
  const recordEnd = async (ref: JobRef, session: { readonly [key: string]: unknown }): Promise<void> => {
    const principal = groupJobCaller(ref.groupId);
    const access = (await accessOfJob(groups, principal, ref.groupId))!;
    const final = (await repository.findForRun(principal, access, ref.jobId))!;
    const confirmation = final['confirmation'] as { uncounted: string; movements: number; differences: number; skipped: number; requestedBy: ObjectId; requestedByRole: Role };
    try {
      await recordDataChange(deps.activityLog, {
        action: 'warehouseInventory.confirmed',
        actor: { kind: 'user', id: confirmation.requestedBy, role: confirmation.requestedByRole },
        groupId: ref.groupId,
        resource: { type: 'warehouseInventory', id: ref.jobId.toHexString() },
        before: undefined,
        after: undefined,
        metadata: { placeId: (session['placeId'] as ObjectId).toHexString(), storageId: (session['storageId'] as ObjectId).toHexString(), blind: session['blind'] === true, uncounted: confirmation.uncounted, movements: confirmation.movements, differences: confirmation.differences, skipped: confirmation.skipped },
      });
    } catch (error) {
      logger.error('recording the confirmation of an inventory failed', { error });
    }
  };

  return {
    handler: (ref, context) =>
      run(
        ref,
        Number.POSITIVE_INFINITY,
        async () => {
          if (context.stopped()) {
            return false;
          }
          await deps.sleep(options.pauseMs);
          return true;
        },
        false,
      ),
    run: (ref, maxBlocks) => run(ref, maxBlocks, null, true),
  };
}
