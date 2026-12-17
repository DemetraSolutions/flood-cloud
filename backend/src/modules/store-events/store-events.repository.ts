import { ObjectId } from 'mongodb';
import type { ChangeStream, ClientSession, Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { StoredStoreEvent } from './store-events.document.ts';

/** The connection a server of a point of sale holds open to an instance: who holds it, and since when. */
export interface StoreChannelConnection {
  /** Unique id of this connection (the one that may release it). */
  readonly id: string;
  /** The instance of the server that holds it. */
  readonly instanceId: string;
  readonly openedAt: Date;
}

/** What the channel of a point of sale holds that the stream of its connection cares about. */
export interface StoreChannelState {
  readonly placeId: ObjectId;
  /** The signal: the last number announced (`0` when none). */
  readonly lastSeq: number;
  /** The generation of the newest connection (`0` when the channel was never opened). */
  readonly generation: number;
}

/** A change of a channel that matters to a stream: the signal moved, or a newer connection was opened. A field is absent when the change did not touch it. */
export interface StoreChannelChange {
  readonly placeId: ObjectId;
  readonly lastSeq: number | undefined;
  readonly generation: number | undefined;
}

/** The changes of the channels, as the one change stream of an instance gives them. */
export interface StoreChannelWatcher {
  /** The next change if there is one right now, `null` otherwise. The first call establishes the cursor on the server: what changes after it returns is delivered. */
  tryNext(): Promise<StoreChannelChange | null>;
  /** Waits for the next change; rejects when the stream failed or was closed. */
  next(): Promise<StoreChannelChange>;
  /** Closes the stream (idempotent). */
  close(): Promise<void>;
}

/** What the channel of a point of sale says of its server: the position it confirmed, when it was last seen (`null` for what never happened) and the capabilities the server declared (`[]` for none, and after every activation or revocation of its key). */
export interface StoreChannelPresence {
  readonly placeId: ObjectId;
  readonly ackedSeq: number | null;
  readonly seenAt: Date | null;
  readonly capabilities: readonly string[];
  /** The store key that declared the capabilities (`null` for none): they count only while it is the active key of the place. */
  readonly capabilityKeyId: ObjectId | null;
}

/** The reads and writes of the events of the stores: the registry and the counter in the group database, the channel (signal, presence and confirmed position) in the common one. Always bound to the point of sale. */
export interface StoreEventsRepository {
  /** The last number given to an event of the point of sale (`0` when there is none), read with the `majority` read concern. */
  lastSeq(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<number>;
  /** The events of the point of sale with a number greater than `after`, in the order of the number, at most `limit`, read with the `majority` read concern. */
  list(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, after: number, limit: number): Promise<StoredStoreEvent[]>;
  /** The instant the event `seq` of the point of sale was recorded (`occurredAt`), `null` when it is not there (expired). One read by the unique index `{ placeId, seq }`, projected to that field. */
  eventTime(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, seq: number): Promise<Date | null>;
  /** Raises the signal of the channel of the point of sale to `seq` (never lowers it), creating the channel when it is not there. */
  announce(groupId: ObjectId, placeId: ObjectId, seq: number): Promise<void>;
  /** Marks the store as seen at `at` (never moves backwards), creating the channel when it is not there. */
  markSeen(groupId: ObjectId, placeId: ObjectId, at: Date): Promise<void>;
  /** The number the store has confirmed, `null` when it never did. */
  acknowledged(placeId: ObjectId): Promise<number | null>;
  /** The confirmed position and the presence of some points of sale in ONE query (at most a few hundred ids at a time); a place whose channel does not exist is not in the answer. */
  presences(placeIds: readonly ObjectId[]): Promise<StoreChannelPresence[]>;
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
  /**
   * Registers a new connection of the point of sale in one atomic write: the generation is incremented and the connection stored (the channel is created when it is not there).
   *
   * @param groupId The group, written when the channel is created.
   * @param placeId The point of sale.
   * @param connection The new connection.
   * @returns The generation the connection got: higher than every one given before.
   */
  openChannel(groupId: ObjectId, placeId: ObjectId, connection: StoreChannelConnection): Promise<number>;
  /** Clears the connection of the channel, but only when it is the one with this id (the generation is not touched): a newer connection stays. */
  releaseChannel(placeId: ObjectId, connectionId: string): Promise<void>;
  /** Ends every connection of the point of sale: the generation is incremented, the connection cleared and the capabilities the server declared forgotten (they belong to the key that ended: the next server declares them again). The channel is not created when it is not there (a store that never connected has nothing to close). */
  invalidateChannel(placeId: ObjectId): Promise<void>;
  /**
   * Declares or withdraws a capability of the server of a point of sale, in one atomic write (the channel is created when it is not there). Idempotent: declaring what is declared, or withdrawing what is not, changes nothing.
   *
   * @param groupId The group, written when the channel is created.
   * @param placeId The point of sale.
   * @param capability The capability.
   * @param enabled `true` to declare it, `false` to withdraw it.
   * @param keyId The store key that declares or withdraws it: the capabilities are bound to it, and count only while it is the active key of the place.
   */
  setCapability(groupId: ObjectId, placeId: ObjectId, capability: string, enabled: boolean, keyId: ObjectId): Promise<void>;
  /**
   * Forgets every capability of the server of a point of sale: they belong to the key that declared them, so every activation of a new key starts without any. The channel is not created when it is not there (nothing was declared).
   *
   * @param placeId The point of sale.
   * @param session The transaction of the activation, so the key and the reset are one decision.
   */
  resetCapabilities(placeId: ObjectId, session: ClientSession): Promise<void>;
  /** The signal and the generation of some channels (at most a few hundred ids at a time); the ones that do not exist are not in the answer. */
  channelStates(placeIds: readonly ObjectId[]): Promise<StoreChannelState[]>;
  /** Opens a change stream on the channels, filtered by the server to the inserts and replacements and to the updates of `lastSeq` or `generation`, projected to what a stream needs (the resume token is kept by the driver, never used here). */
  watchChannels(): StoreChannelWatcher;
}

/** The change stream of the channels: only what moves the signal or the generation, and only the fields a stream reads; the `_id` of the event (the resume token) is kept. */
const CHANNEL_PIPELINE: Document[] = [
  {
    $match: {
      $or: [
        { operationType: { $in: ['insert', 'replace'] } },
        { operationType: 'update', $or: [{ 'updateDescription.updatedFields.lastSeq': { $exists: true } }, { 'updateDescription.updatedFields.generation': { $exists: true } }] },
      ],
    },
  },
  { $project: { operationType: 1, documentKey: 1, 'fullDocument.lastSeq': 1, 'fullDocument.generation': 1, 'updateDescription.updatedFields.lastSeq': 1, 'updateDescription.updatedFields.generation': 1 } },
];

/** Reads a change of the stream of the channels. */
function channelChangeOf(change: Document): StoreChannelChange {
  const fields = (change['operationType'] === 'update' ? change['updateDescription'].updatedFields : change['fullDocument']) as Document;
  return { placeId: change['documentKey']._id as ObjectId, lastSeq: fields['lastSeq'] as number | undefined, generation: fields['generation'] as number | undefined };
}

/** Time limit of the read of the time of an event, which only feeds a metric. */
const EVENT_TIME_MAX_TIME_MS = 1000;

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
  /** Wraps the driver stream; `next` and `tryNext` return what the stream reports as a {@link StoreChannelChange}. */
  const watcherOver = (stream: ChangeStream<Document>): StoreChannelWatcher => ({
    tryNext: async () => {
      const change = await stream.tryNext();
      return change === null ? null : channelChangeOf(change);
    },
    next: async () => channelChangeOf(await stream.next()),
    close: () => stream.close(),
  });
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

    eventTime: async (caller, access, placeId, seq) => {
      // A short limit of its own: the measure of a delay must never hold the database.
      const found = await bounded(() => events(caller, access).findOne({ placeId, seq }, { projection: { _id: 0, occurredAt: 1 }, maxTimeMS: EVENT_TIME_MAX_TIME_MS }));
      return (found?.['occurredAt'] as Date | undefined) ?? null;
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

    presences: async (placeIds) => {
      const found = await bounded(() => channels().find({ _id: { $in: [...placeIds] } }, { projection: { ackedSeq: 1, seenAt: 1, capabilities: 1, capabilityKeyId: 1 }, limit: placeIds.length, ...options }).toArray());
      return found.map((channel) => ({
        placeId: channel['_id'] as ObjectId,
        ackedSeq: typeof channel['ackedSeq'] === 'number' ? channel['ackedSeq'] : null,
        seenAt: channel['seenAt'] instanceof Date ? channel['seenAt'] : null,
        capabilityKeyId: channel['capabilityKeyId'] instanceof ObjectId ? channel['capabilityKeyId'] : null,
        capabilities: Array.isArray(channel['capabilities']) ? (channel['capabilities'] as unknown[]).filter((capability): capability is string => typeof capability === 'string') : [],
      }));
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

    openChannel: async (groupId, placeId, connection) => {
      const channel = await bounded(() =>
        channels().findOneAndUpdate(
          { _id: placeId },
          { $inc: { generation: 1 }, $set: { connection: { id: connection.id, instanceId: connection.instanceId, openedAt: connection.openedAt } }, $setOnInsert: { groupId } },
          { upsert: true, returnDocument: 'after', projection: { generation: 1 }, ...options },
        ),
      );
      return channel!['generation'] as number;
    },

    releaseChannel: async (placeId, connectionId) => {
      await bounded(() => channels().updateOne({ _id: placeId, 'connection.id': connectionId }, { $set: { connection: null } }, options));
    },

    invalidateChannel: async (placeId) => {
      await bounded(() => channels().updateOne({ _id: placeId }, { $inc: { generation: 1 }, $set: { connection: null, capabilities: [], capabilityKeyId: null } }, options));
    },

    setCapability: async (groupId, placeId, capability, enabled, keyId) => {
      const change: Document = enabled ? { $addToSet: { capabilities: capability }, $set: { capabilityKeyId: keyId }, $setOnInsert: { groupId } } : { $pull: { capabilities: capability }, $set: { capabilityKeyId: keyId }, $setOnInsert: { groupId } };
      await bounded(() => channels().updateOne({ _id: placeId }, change, { upsert: true, ...options }));
    },

    resetCapabilities: async (placeId, session) => {
      await channels().updateOne({ _id: placeId }, { $set: { capabilities: [], capabilityKeyId: null } }, { session, ...options });
    },

    channelStates: async (placeIds) => {
      const found = await bounded(() => channels().find({ _id: { $in: [...placeIds] } }, { projection: { lastSeq: 1, generation: 1 }, limit: placeIds.length, ...options }).toArray());
      return found.map((channel) => ({ placeId: channel['_id'] as ObjectId, lastSeq: (channel['lastSeq'] as number | undefined) ?? 0, generation: (channel['generation'] as number | undefined) ?? 0 }));
    },

    watchChannels: () => watcherOver(channels().watch(CHANNEL_PIPELINE)),
  };
}
