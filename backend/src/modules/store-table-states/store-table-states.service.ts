import { MongoError, MongoServerError } from 'mongodb';
import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupSingleAttempt, sessionDatabases } from '../../db/session-databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import { buildTableStateDocument, tableStateItemOf, tableStateKey } from './store-table-states.document.ts';
import type { TableStateItem } from './store-table-states.document.ts';
import type { TableStatesIndexGuard } from './store-table-states.indexes.ts';
import { createStoreTableStatesRepository } from './store-table-states.repository.ts';
import type { StoreTableStatesRepository } from './store-table-states.repository.ts';
import type { PutTableStateBody, TableStatesQuery } from './store-table-states.schemas.ts';
import { TABLE_STATES_MAX_LIMIT } from './store-table-states.schemas.ts';

/** Most bills a point of sale may have (decision 14 of step TV): a table that is not there yet is refused (`409`) when the point of sale has this many; a table that is there is always updated. */
export const MAX_TABLE_STATES_PER_PLACE = 200;

/** How far ahead of the server clock a bill may say it was saved (the clocks of the tills are not exact): beyond it the write is refused (`422`). */
export const SAVED_AT_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Absolute server-side deadline of the write of a bill, measured from the arrival of the request. The till gives up after 30 s and may then resend the same write and delete the table; a first attempt that is still stalled on the database
 * (the driver retries a transaction transparently for up to about 120 s) must not commit after that, or a paid table would reappear. The write therefore runs as single attempts of a transaction, never with `withTransaction`: past this deadline no attempt
 * starts a write and none is retried, and the commit is requested once with the remaining budget as its server-side bound (an uncertain commit is never retried).
 *
 * Guarantee: no write of a bill commits later than this deadline plus {@link TABLE_STATE_MIN_COMMIT_MS} after the arrival of the request; one that has not committed by then has written nothing visible and answers `503`.
 */
export const TABLE_STATE_WRITE_DEADLINE_MS = 20_000;

/** The least time, in milliseconds, given to the commit of a write whose budget is nearly spent (`maxCommitTimeMS` of 0 would mean no limit). */
export const TABLE_STATE_MIN_COMMIT_MS = 500;

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StoreTableStatesContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** The outcome of a write: `saved`, or `stale` when a newer bill of the table is there already (nothing is written). */
export type TableStateWrite = 'saved' | 'stale';

/** A page of the recovery: the bills and where the next page starts, `null` on the last one. */
export interface TableStatesPage {
  readonly items: readonly TableStateItem[];
  readonly next: ObjectId | null;
}

/** The state of the tables for the server of a point of sale (step TV3). */
export interface StoreTableStatesService {
  /**
   * Writes the open bill of a table of the point of sale of the key, replacing the one there is, only if it is newer than the one saved (`savedAt`). In one transaction of the group it deletes the bills of the legacy of the same table and writes its own by key.
   *
   * @param ctx The store key and the verified access.
   * @param tableId The table of the path.
   * @param body The validated body.
   * @returns `saved`, or `stale` when the bill saved is as new or newer (nothing is written then, not even the deletion of the legacy bills).
   * Guarantee: no write of a bill commits later than {@link TABLE_STATE_WRITE_DEADLINE_MS} plus {@link TABLE_STATE_MIN_COMMIT_MS} after the arrival of the request (single attempts; an uncertain commit is never retried: `SERVICE_UNAVAILABLE`). A late `DELETE` needs no such deadline: it is idempotent and harmless.
   * @throws {AppError} `VALIDATION_ERROR` when `savedAt` is more than {@link SAVED_AT_TOLERANCE_MS} ahead of the clock or the bill belongs to another table; `SERVICE_UNAVAILABLE` when the unique index is not there; `CONFLICT` (`tableId` / `tableStatesLimit`) for a new table when the point of sale has {@link MAX_TABLE_STATES_PER_PLACE} bills; `CONFLICT` (`tableId` / `tableStateConflict`) when the key of the table is held by a bill of another point of sale (it is left as it is).
   */
  put(ctx: StoreTableStatesContext, tableId: string, body: PutTableStateBody): Promise<TableStateWrite>;
  /**
   * A page of the bills of the point of sale of the key (the ones of the legacy too), in the order of their ids.
   *
   * @param ctx The store key and the verified access.
   * @param query The validated query.
   */
  list(ctx: StoreTableStatesContext, query: TableStatesQuery): Promise<TableStatesPage>;
  /**
   * Deletes the bills of a table of the point of sale of the key, new and of the legacy, and a bill that carries the key of the table whatever its point of sale; nothing happens when there is none.
   *
   * @param ctx The store key and the verified access.
   * @param tableId The table of the path.
   */
  remove(ctx: StoreTableStatesContext, tableId: string): Promise<void>;
}

/** What the service needs: the databases and the guard of the unique index; the clock, the repository and the transaction can be replaced by tests. */
export interface StoreTableStatesServiceDeps {
  readonly databases: Databases;
  readonly indexes: TableStatesIndexGuard;
  /** The clock in epoch milliseconds. */
  readonly now: () => number;
  /** Builds the repository over a database accessor (the real one, or the one of a transaction). */
  readonly repositoryOver?: (databases: Databases) => StoreTableStatesRepository;
  /** Runs the work in a transaction of the group, over the repository bound to it. */
  /** Runs the work in ONE attempt of a transaction of the group (no retry of its own), with the given server-side bound of the commit in milliseconds. */
  readonly inTransaction?: <T>(ctx: StoreTableStatesContext, work: (repository: StoreTableStatesRepository) => Promise<T>, maxCommitTimeMS: number) => Promise<T>;
  /** Where the failures of an abort and of the database are reported. */
  readonly logger: Logger;
}

/** The detail of the `409` of a point of sale that has the most bills allowed. */
const limitReached = (): AppError => new AppError('CONFLICT', { details: [{ field: 'tableId', issue: 'tableStatesLimit' }] });

/** The detail of the `409` of a table whose key is held by a bill that is not of this point of sale: it is not touched, and the write is refused. */
const keyHeldElsewhere = (): AppError => new AppError('CONFLICT', { details: [{ field: 'tableId', issue: 'tableStateConflict' }] });

/** Whether a failure is the refusal of a duplicate key (a concurrent write of the same new table made the bill first). */
const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000;

/**
 * Builds the service of the state of the tables. The point of sale and the company are the ones of the store key, never of the request; the table of the path is the one of the bill; the operator is not asked (the synchronization is automatic) and nothing
 * is recorded in the activity log.
 *
 * @param deps The collaborators.
 */
export function createStoreTableStatesService(deps: StoreTableStatesServiceDeps): StoreTableStatesService {
  const { databases, indexes, now, logger } = deps;
  const repositoryOver = deps.repositoryOver ?? createStoreTableStatesRepository;
  const callerOf = (ctx: StoreTableStatesContext) => storeCallerOf(ctx.store, null);
  const inTransaction =
    deps.inTransaction ??
    (<T>(ctx: StoreTableStatesContext, work: (repository: StoreTableStatesRepository) => Promise<T>, maxCommitTimeMS: number): Promise<T> =>
      inGroupSingleAttempt(
        callerOf(ctx),
        ctx.access,
        databases,
        (session) => work(repositoryOver(sessionDatabases(databases, session, ctx.access.groupId))),
        maxCommitTimeMS,
        (abortError) => logger.error('the abort of a transaction of the state of the tables failed', { name: abortError instanceof Error ? abortError.name : 'unknown' }),
      ));
  const repository = repositoryOver(databases);

  /**
   * The write of a bill in transactions of one attempt each. A `TransientTransactionError` is retried here only while the deadline of the request has not passed, each attempt with the commit bound recomputed from the budget left. Anything else that
   * comes from the database (an uncertain commit above all) is never retried and answers `503`; a duplicate key is left to the caller.
   */
  const putOnce = async (ctx: StoreTableStatesContext, tableId: string, body: PutTableStateBody, startedAt: number): Promise<TableStateWrite> => {
    /** Refuses (`503`, nothing written: the throw aborts the transaction) once the deadline of the request has passed. */
    const assertInTime = (): void => {
      if (now() - startedAt > TABLE_STATE_WRITE_DEADLINE_MS) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
    };
    const work = async (repo: StoreTableStatesRepository): Promise<TableStateWrite> => {
      const { store, access } = ctx;
      const caller = callerOf(ctx);
      const key = tableStateKey(store.placeId, tableId);
      const saved = await repo.findSavedAt(caller, access, store.placeId, key);
      if (saved !== null && body.savedAt <= saved) {
        return 'stale';
      }
      assertInTime();
      const replaced = await repo.deleteLegacy(caller, access, store.placeId, tableId);
      if (saved === null && replaced === 0 && (await repo.count(caller, access, store.placeId, MAX_TABLE_STATES_PER_PLACE)) >= MAX_TABLE_STATES_PER_PLACE) {
        // Throwing undoes the deletion above (there was nothing to delete here) and writes nothing.
        throw limitReached();
      }
      assertInTime();
      await repo.replace(caller, access, store.placeId, key, buildTableStateDocument({ checkout: body.checkout.document, companyId: store.companyId, placeId: store.placeId, tableId, savedAt: body.savedAt, storeKeyId: store.keyId }));
      return 'saved';
    };
    for (;;) {
      assertInTime();
      try {
        return await inTransaction(ctx, work, Math.max(TABLE_STATE_MIN_COMMIT_MS, TABLE_STATE_WRITE_DEADLINE_MS - (now() - startedAt)));
      } catch (error) {
        if (error instanceof MongoError && error.hasErrorLabel('TransientTransactionError') && now() - startedAt < TABLE_STATE_WRITE_DEADLINE_MS) {
          continue;
        }
        if (error instanceof MongoError && !isDuplicateKey(error)) {
          // An uncertain commit, a transient error out of budget or any other failure of the database: never retried here.
          logger.error('the write of a bill of a table failed', { name: error.name, code: error.code === undefined ? null : String(error.code), labels: error.errorLabels });
          throw new AppError('SERVICE_UNAVAILABLE');
        }
        throw error;
      }
    }
  };

  return {
    put: async (ctx, tableId, body) => {
      const startedAt = now();
      if (body.savedAt > now() + SAVED_AT_TOLERANCE_MS) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'savedAt', issue: 'maximum' }] });
      }
      if (body.checkout.tableId !== tableId) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'checkout.table.originalTable.id', issue: 'incorrect' }] });
      }
      // No bill is saved without the unique index: the write of a table is a replacement by key, and two bills of one table must never exist.
      if (!(await indexes.ensure(callerOf(ctx), ctx.access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      try {
        return await putOnce(ctx, tableId, body, startedAt);
      } catch (error) {
        if (!isDuplicateKey(error)) {
          throw error;
        }
        // A concurrent write of the same new table committed first: now the bill is there, and the second attempt is a replacement (or stale).
        try {
          return await putOnce(ctx, tableId, body, startedAt);
        } catch (again) {
          // Still a duplicate: the key is held by a bill this point of sale does not own (another `placeId`), which is never touched.
          throw isDuplicateKey(again) ? keyHeldElsewhere() : again;
        }
      }
    },

    list: async (ctx, query) => {
      const limit = query.limit ?? TABLE_STATES_MAX_LIMIT;
      const found = await repository.list(callerOf(ctx), ctx.access, ctx.store.placeId, query.cursor ?? null, limit + 1);
      const page = found.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page.flatMap((stored) => tableStateItemOf(stored) ?? []),
        next: found.length > limit ? (last!['_id'] as ObjectId) : null,
      };
    },

    remove: async (ctx, tableId) => {
      await repository.remove(callerOf(ctx), ctx.access, ctx.store.placeId, tableId);
    },
  };
}
