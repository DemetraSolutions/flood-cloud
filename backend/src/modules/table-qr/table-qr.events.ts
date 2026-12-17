import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction } from '../../db/session-databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { recordStoreEvent } from '../store-events/store-events.record.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';

/** The events of the QR codes the till is told about: the key was replaced, or a table was reprinted. */
export type TableQrEventType = 'tableQrKey.rotated' | 'tableQr.tableRegenerated';

/** Tells the server of a point of sale that its QR codes changed. */
export interface TableQrEvents {
  /**
   * Records the event in the registry of the point of sale and announces it. The resource of the event is the point of sale itself: it holds no secret, no kid and no table, and the till reads what changed with `GET /v1/store-context/table-qr`.
   * It never rejects: the key was already changed in the common database, which a transaction of the group cannot undo, so a failure is logged (the name of the error, never a value) and reported as `false`.
   *
   * @param caller Who acts (the scope the access is checked against).
   * @param access Verified access to the group of the place.
   * @param placeId The point of sale.
   * @param type The event.
   * @returns `true` when the event was recorded, `false` when the indexes of the registry are not there or the write failed.
   */
  notify(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, type: TableQrEventType): Promise<boolean>;
}

/** Collaborators of {@link createTableQrEvents}. */
export interface TableQrEventsDeps {
  readonly databases: Databases;
  /** The guard of the indexes of the registry of the events (`createStoreEventsIndexGuard`): the numbers depend on its unique index. */
  readonly indexes: KeyIndexGuard;
  readonly announcer: Pick<StoreEventsService, 'announce'>;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the writer of the events of the QR codes, over the registry of the events of the stores (the same one orders and reservations use).
 *
 * @param deps The databases, the guard of the indexes, the announcer, the logger and the clock.
 */
export function createTableQrEvents(deps: TableQrEventsDeps): TableQrEvents {
  const { databases, indexes, announcer, logger } = deps;
  return {
    notify: async (caller, access, placeId, type) => {
      try {
        if (!(await indexes.ensure(caller, access))) {
          logger.error('the event of the QR codes of a point of sale was not recorded: the indexes of the events are not there', { groupId: access.groupId.toHexString(), placeId: placeId.toHexString() });
          return false;
        }
        const at = new Date(deps.now());
        const seq = await inGroupTransaction(caller, access, databases, (session) => recordStoreEvent(databases, session, caller, access, placeId, { type, resourceId: placeId }, at));
        await announcer.announce(access.groupId, placeId, seq);
        return true;
      } catch (error) {
        logger.error('the event of the QR codes of a point of sale was not recorded', { groupId: access.groupId.toHexString(), placeId: placeId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });
        return false;
      }
    },
  };
}
