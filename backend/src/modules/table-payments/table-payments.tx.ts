import type { ClientSession, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction } from '../../db/session-databases.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { recordStoreEvent } from '../store-events/store-events.record.ts';
import type { StoreEventType } from '../store-events/store-events.document.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';

/** What a transaction did besides its decision: the number of the last event it recorded, `null` when it recorded none. */
export interface Done<T> {
  readonly decision: T;
  readonly seq: number | null;
}

/** Records one event of a payment inside the transaction that changes it. */
export type EventRecorder = (type: StoreEventType, id: ObjectId) => Promise<void>;

/** The transaction of a group with a recorder of events and the bell that rings after the commit. */
export interface PaymentTransactions {
  /**
   * Runs `work` in a transaction of the group. The driver may run it again from the start, so it must not keep state between attempts: the recorder remembers only the number of the last event of the attempt that committed.
   *
   * @param holder The holder of the verified access.
   * @param access The verified access to the group.
   * @param placeId The place the events are for.
   * @param nowMs The instant of the events.
   * @param work The work.
   */
  run<T>(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, nowMs: number, work: (session: ClientSession, record: EventRecorder) => Promise<T>): Promise<Done<T>>;
  /**
   * After the commit: tells the server of the place about the last event, when there was one.
   *
   * @param access The verified access.
   * @param placeId The place.
   * @param seq The number of the last event, or `null`.
   */
  tell(access: GroupAccess, placeId: ObjectId, seq: number | null): Promise<void>;
}

/**
 * Builds the transactions of the payments.
 *
 * @param databases Database accessor.
 * @param announcer The bell of the store events.
 */
export function createPaymentTransactions(databases: Databases, announcer: Pick<StoreEventsService, 'announce'>): PaymentTransactions {
  return {
    run: async (holder, access, placeId, nowMs, work) => {
      const now = new Date(nowMs);
      return inGroupTransaction(holder, access, databases, async (session) => {
        let seq: number | null = null;
        const decision = await work(session, async (type, id) => {
          seq = await recordStoreEvent(databases, session, holder, access, placeId, { type, resourceId: id }, now);
        });
        return { decision, seq };
      });
    },
    tell: async (access, placeId, seq) => {
      if (seq !== null) {
        await announcer.announce(access.groupId, placeId, seq);
      }
    },
  };
}
