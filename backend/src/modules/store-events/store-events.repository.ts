import type { Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { StoredStoreEvent } from './store-events.document.ts';

/** The reads and writes of the events of the stores: the registry and the counter in the group database, the channel (signal, presence and confirmed position) in the common one. Always bound to the point of sale. */
export interface StoreEventsRepository {
  /** The last number given to an event of the point of sale (`0` when there is none), read with the `majority` read concern. */
  lastSeq(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<number>;
  /** The events of the point of sale with a number greater than `after`, in the order of the number, at most `limit`, read with the `majority` read concern. */
  list(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, after: number, limit: number): Promise<StoredStoreEvent[]>;
  /** Raises the signal of the channel of the point of sale to `seq` (never lowers it), creating the channel when it is not there. */
  announce(groupId: ObjectId, placeId: ObjectId, seq: number): Promise<void>;
  /** Marks the store as seen at `at` (never moves backwards), creating the channel when it is not there. */
  markSeen(groupId: ObjectId, placeId: ObjectId, at: Date): Promise<void>;
  /** The number the store has confirmed, `null` when it never did. */
  acknowledged(placeId: ObjectId): Promise<number | null>;
  /**
   * Confirms a position in one atomic write. The confirmed number is set to `value`, and the instant of the confirmation to `now`, when the channel has none, or has a smaller one, or (restore of a database from a backup) has exactly `before` and `before` is greater than `last`, in which case the signal
   * goes back to `last` too. Otherwise nothing changes: a confirmation never moves back.
   *
   * @param groupId The group, written when the channel is created.
   * @param placeId The point of sale.
   * @param value The number the store confirms.
   * @param before The number the channel had when it was read (`null` for none), before `last` was read.
   * @param last The last number of the point of sale read from its counter after `before`.
   * @param now The instant of the confirmation.
   */
  acknowledge(groupId: ObjectId, placeId: ObjectId, value: number, before: number | null, last: number, now: Date): Promise<void>;
}

const MAJORITY = Object.freeze({ readConcern: Object.freeze({ level: 'majority' as const }) });

/**
 * Builds the repository of the events of the stores. Every read has a time limit and a bound, and the registry is read with the `majority` read concern: an event seen and then rolled back by a failover would let its number be reused, and the store would skip the new
 * event that got it.
 *
 * @param databases Database accessor.
 */
export function createStoreEventsRepository(databases: Databases): StoreEventsRepository {
  const events = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('store_events', MAJORITY);
  const counters = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('store_event_counters', MAJORITY);
  const channels = () => databases.common().collection('storeChannels');
  const options = { maxTimeMS: LIST_MAX_TIME_MS };
  return {
    lastSeq: async (caller, access, placeId) => {
      const found = await bounded(() => counters(caller, access).findOne({ _id: placeId }, { projection: { lastSeq: 1 }, ...options }));
      return (found?.['lastSeq'] as number | undefined) ?? 0;
    },

    list: async (caller, access, placeId, after, limit) => {
      const found = await bounded(() =>
        events(caller, access)
          .find({ placeId, seq: { $gt: after } }, { projection: { _id: 0, seq: 1, type: 1, resourceKind: 1, resourceId: 1, occurredAt: 1 }, sort: { seq: 1 }, limit, ...options })
          .toArray(),
      );
      return found as unknown as StoredStoreEvent[];
    },

    announce: async (groupId, placeId, seq) => {
      await channels().updateOne({ _id: placeId }, { $max: { lastSeq: seq }, $setOnInsert: { groupId } }, { upsert: true, ...options });
    },

    markSeen: async (groupId, placeId, at) => {
      // Acknowledged by the primary alone, as the other presences are: losing a `seenAt` is harmless, and a read that is ready must not wait for the replicas.
      await channels().updateOne({ _id: placeId }, { $max: { seenAt: at }, $setOnInsert: { groupId } }, { upsert: true, writeConcern: { w: 1 }, ...options });
    },

    acknowledged: async (placeId) => {
      const found = await bounded(() => channels().findOne({ _id: placeId }, { projection: { ackedSeq: 1 }, ...options }));
      return (found?.['ackedSeq'] as number | undefined) ?? null;
    },

    acknowledge: async (groupId, placeId, value, before, last, now) => {
      // Restore of a backup: the stored number is above the last one of the point of sale. It is lowered only if it is still the very one that was read before the counter (else a newer event and a higher confirmation made `last` old).
      const lowers: Document = before !== null && before > last ? { $eq: ['$ackedSeq', before] } : { $literal: false };
      const moves: Document = { $or: [{ $not: [{ $isNumber: '$ackedSeq' }] }, { $lt: ['$ackedSeq', value] }, lowers] };
      await bounded(() => channels().updateOne(
        { _id: placeId },
        [
          {
            $set: {
              groupId: { $ifNull: ['$groupId', groupId] },
              ackedSeq: { $cond: [moves, value, '$ackedSeq'] },
              ackedAt: { $cond: [moves, now, '$ackedAt'] },
              lastSeq: { $cond: [lowers, last, '$lastSeq'] },
            },
          },
        ],
        { upsert: true, ...options },
      ));
    },
  };
}
