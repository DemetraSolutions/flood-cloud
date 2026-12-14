import { MongoServerError } from 'mongodb';
import type { Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import { isPublicOrder } from '../public-orders/public-orders.origin.ts';
import { numberOf, objectOf } from '../sales/sales.mapper.ts';
import { CANCELED_STORED_STATUS } from '../public-reservations/public-reservations.states.ts';
import type { TableReservationsIndexGuard } from '../table-reservations/table-reservations.indexes.ts';
import { reservationChanges, reservationItemOf } from './store-table-reservations.document.ts';
import type { ReservationItem } from './store-table-reservations.document.ts';
import { tableReservationKey } from './store-table-reservations.filters.ts';
import { createStoreTableReservationsRepository } from './store-table-reservations.repository.ts';
import type { StoreTableReservationsRepository } from './store-table-reservations.repository.ts';
import type { PutTableReservationBody, StoreTableReservationsQuery } from './store-table-reservations.schemas.ts';
import { STORE_TABLE_RESERVATIONS_MAX_LIMIT } from './store-table-reservations.schemas.ts';

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StoreTableReservationsContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** The outcome of a write: the reservation saved and whether this write created it (no reservation of the point of sale had its `timestampId`). */
export interface TableReservationWrite {
  readonly item: ReservationItem;
  readonly created: boolean;
}

/** A page of the reading: the reservations and where the next page starts, `null` on the last one. */
export interface TableReservationsPage {
  readonly items: readonly ReservationItem[];
  readonly next: ObjectId | null;
}

/** The table reservations for the server of a point of sale (step PT2). */
export interface StoreTableReservationsService {
  /**
   * Writes the reservation of the point of sale of the key with a `timestampId`, replacing what this backend owns of the one there is (an absent optional field is removed; what it does not own, such as `provider`, `reference` and the other fields of `contact`, survives).
   * In one transaction of the group it picks the reservation with the key or, failing that, adopts the oldest one of the legacy with the same `timestampId` (giving it the key), deletes the other documents of the legacy with that `timestampId` and changes the one picked, or creates it.
   *
   * @param ctx The store key and the verified access.
   * @param timestampId The identity of the reservation of the path.
   * @param body The validated body.
   * @returns The saved reservation, and `created` when no reservation of the point of sale had that `timestampId`.
   *
   * A reservation of the public API (step OP4) is different: the store's first write names it with `cloudId` and is linked to it (never a second document is made, and the same call can be repeated); the write needs the `version` the store read and is refused if the integrator
   * changed it since; it never marks the reservation `received` (the legacy deletes by that flag), it sets `floodCloud.receivedAt` only the first time, moves the revision and not the version, and records no event; a reservation the integrator canceled stays canceled.
   *
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the unique index is not there; `CONFLICT` (`timestampId` / `tableReservationConflict`) when the key is held by a reservation of another point of sale or by another one than the `cloudId` (it is left as it is), (`cloudId` / `alreadyLinked`)
   * when the `cloudId` is linked to another `timestampId`, (`version` / `stale`) and (`status` / `canceled`); `NOT_FOUND` when the point of sale has no reservation with the `cloudId`; `VALIDATION_ERROR` (`version` / `required`) for a reservation of the public API without the version.
   */
  put(ctx: StoreTableReservationsContext, timestampId: string, body: PutTableReservationBody): Promise<TableReservationWrite>;
  /**
   * A page of the reservations of the point of sale of the key (the ones of the legacy and of the providers too), in the order of their ids, with no cap on their number: the reading is also the full recovery of the point of sale.
   *
   * @param ctx The store key and the verified access.
   * @param query The validated query.
   */
  list(ctx: StoreTableReservationsContext, query: StoreTableReservationsQuery): Promise<TableReservationsPage>;
  /**
   * Deletes the reservations of the point of sale of the key with a `timestampId`, new and of the legacy; nothing happens when there is none. A reservation of the public API is never deleted (the integrator must still read it): the store ends it, unless it is in a final state already.
   *
   * @param ctx The store key and the verified access.
   * @param timestampId The identity of the path.
   */
  remove(ctx: StoreTableReservationsContext, timestampId: string): Promise<void>;
}

/** What the service needs: the databases and the guard of the indexes; the clock, the repository and the transaction can be replaced by tests. */
export interface StoreTableReservationsServiceDeps {
  readonly databases: Databases;
  readonly indexes: TableReservationsIndexGuard;
  /** The clock in epoch milliseconds. */
  readonly now: () => number;
  /** Builds the repository over a database accessor (the real one, or the one of a transaction). */
  readonly repositoryOver?: (databases: Databases) => StoreTableReservationsRepository;
  /** Runs the work in a transaction of the group, over the repository bound to it. */
  readonly inTransaction?: <T>(ctx: StoreTableReservationsContext, work: (repository: StoreTableReservationsRepository) => Promise<T>) => Promise<T>;
}

/** The detail of the `409` of a reservation whose key is held by a document that is not of this point of sale: it is not touched, and the write is refused. */
const keyHeldElsewhere = (): AppError => new AppError('CONFLICT', { details: [{ field: 'timestampId', issue: 'tableReservationConflict' }] });

/** Whether a failure is the refusal of a duplicate key (a concurrent write of the same new reservation made it first). */
const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000;

/**
 * Builds the service of the table reservations. The point of sale and the company are the ones of the store key, never of the request; the identity of a reservation is the point of sale and the `timestampId` of the path; the operator is not asked and nothing is recorded
 * in the activity log. The booking providers are out of scope: nothing is sent to them and nothing is taken from them.
 *
 * @param deps The collaborators.
 */
export function createStoreTableReservationsService(deps: StoreTableReservationsServiceDeps): StoreTableReservationsService {
  const { databases, indexes, now } = deps;
  const repositoryOver = deps.repositoryOver ?? createStoreTableReservationsRepository;
  const callerOf = (ctx: StoreTableReservationsContext) => storeCallerOf(ctx.store, null);
  const inTransaction =
    deps.inTransaction ??
    (<T>(ctx: StoreTableReservationsContext, work: (repository: StoreTableReservationsRepository) => Promise<T>): Promise<T> =>
      inGroupTransaction(callerOf(ctx), ctx.access, databases, (session) => work(repositoryOver(sessionDatabases(databases, session, ctx.access.groupId)))));
  const repository = repositoryOver(databases);

  /** One attempt of the write, all in one transaction (the driver may repeat it: it reads what it works on every time). */
  const putOnce = (ctx: StoreTableReservationsContext, timestampId: string, body: PutTableReservationBody): Promise<TableReservationWrite> =>
    inTransaction(ctx, async (repo) => {
      const { store, access } = ctx;
      const caller = callerOf(ctx);
      const key = tableReservationKey(store.placeId, timestampId);
      const keyed = await repo.findKeyedId(caller, access, store.placeId, key);
      const legacy = await repo.findLegacyIds(caller, access, store.placeId, timestampId);
      // The reservation with the key is the one; failing that, the oldest of the legacy is adopted. The other documents of the legacy with that `timestampId` are duplicates of it.
      let target = keyed ?? legacy[0] ?? null;
      // What is known of the reservation the write lands on, when it may be one of the public API.
      let state: Document | null = null;
      if (body.cloudId !== undefined) {
        state = await repo.findState(caller, access, store.placeId, body.cloudId);
        if (state === null) {
          throw new AppError('NOT_FOUND');
        }
        const linkedStamp = state['timestampId'];
        const linkedKey = objectOf(state['floodCloud'])?.['key'];
        if ((typeof linkedStamp === 'string' && linkedStamp !== timestampId) || (typeof linkedKey === 'string' && linkedKey !== key)) {
          throw new AppError('CONFLICT', { details: [{ field: 'cloudId', issue: 'alreadyLinked' }] });
        }
        if (keyed !== null && !keyed.equals(body.cloudId)) {
          throw keyHeldElsewhere();
        }
        target = body.cloudId;
      } else if (keyed !== null) {
        state = await repo.findState(caller, access, store.placeId, keyed);
      }
      let publicTarget: { readonly canceledBy: string | null } | undefined;
      if (state !== null && isPublicOrder(state)) {
        const cloud = objectOf(state['floodCloud'])!;
        if (body.version === undefined) {
          throw new AppError('VALIDATION_ERROR', { details: [{ field: 'version', issue: 'required' }] });
        }
        if (body.version !== numberOf(cloud['version'])) {
          throw new AppError('CONFLICT', { details: [{ field: 'version', issue: 'stale' }] });
        }
        if (cloud['canceledBy'] === 'integrator' && body.status !== CANCELED_STORED_STATUS) {
          throw new AppError('CONFLICT', { details: [{ field: 'status', issue: 'canceled' }] });
        }
        publicTarget = { canceledBy: typeof cloud['canceledBy'] === 'string' ? cloud['canceledBy'] : null };
      }
      const duplicates = legacy.filter((id) => target === null || !id.equals(target));
      if (duplicates.length > 0) {
        await repo.deleteDuplicates(caller, access, store.placeId, duplicates);
      }
      if (target !== null) {
        // A legacy document may hold a `contact` or a `floodCloud` that is not an object: setting a leaf inside it would fail, so it is removed first (in the same transaction) and written again by the save.
        await repo.dropMalformedObjects(caller, access, store.placeId, target);
      }
      await repo.save(
        caller,
        access,
        store.placeId,
        key,
        target,
        reservationChanges({ body, placeId: store.placeId, timestampId, storeKeyId: store.keyId, now: new Date(now()), ...(publicTarget === undefined ? {} : { publicTarget }) }),
      );
      const saved = await repo.findByKey(caller, access, store.placeId, key);
      return { item: reservationItemOf(saved!), created: target === null };
    });

  return {
    put: async (ctx, timestampId, body) => {
      // No reservation is saved without the unique index: the write is a replacement by key, and two reservations with one identity must never be made by this backend.
      if (!(await indexes.ensure(callerOf(ctx), ctx.access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      try {
        return await putOnce(ctx, timestampId, body);
      } catch (error) {
        if (!isDuplicateKey(error)) {
          throw error;
        }
        // A concurrent write of the same new reservation committed first: now it is there, and the second attempt is a replacement.
        try {
          return await putOnce(ctx, timestampId, body);
        } catch (again) {
          // Still a duplicate: the key is held by a document this point of sale does not own (another `placeId`), which is never touched.
          throw isDuplicateKey(again) ? keyHeldElsewhere() : again;
        }
      }
    },

    list: async (ctx, query) => {
      const limit = query.limit ?? STORE_TABLE_RESERVATIONS_MAX_LIMIT;
      const found = await repository.list(callerOf(ctx), ctx.access, ctx.store.placeId, query.cursor ?? null, { ...(query.from === undefined ? {} : { from: query.from }), ...(query.to === undefined ? {} : { to: query.to }) }, limit + 1);
      const page = found.slice(0, limit);
      const last = page[page.length - 1];
      return { items: page.map(reservationItemOf), next: found.length > limit ? (last!['_id'] as ObjectId) : null };
    },

    remove: async (ctx, timestampId) => {
      await repository.remove(callerOf(ctx), ctx.access, ctx.store.placeId, timestampId);
      // A reservation of the public API is not deleted: it is ended (the integrator must still read it).
      await repository.cancelPublic(callerOf(ctx), ctx.access, ctx.store.placeId, timestampId, new Date(now()));
    },
  };
}
