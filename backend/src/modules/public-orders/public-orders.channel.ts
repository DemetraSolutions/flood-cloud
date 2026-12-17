import type { ObjectId } from 'mongodb';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StoreKeysRepository } from '../store-keys/store-keys.repository.ts';
import type { StoreStateReader } from '../store-keys/store-state.ts';
import type { StoreChannelPresence, StoreEventsRepository } from '../store-events/store-events.repository.ts';
/** How recent the presence of the server of a point of sale must be for the place to be `online` (the server marks it at most every 30 seconds): 150 seconds. */
export const ONLINE_WINDOW_MS = 150_000;

/** How long a server may be silent before it is `placeOffline` for the orders that need it at once: 5 minutes. */
export const OFFLINE_LIMIT_MS = 5 * 60_000;

/** What is known of the server of a point of sale. */
export interface ChannelFacts {
  /** The place is operational: active, license not over, company not in the trash, group available. */
  readonly operational: boolean;
  /** The place has an active store key. */
  readonly hasKey: boolean;
  /** The position of the events the server confirmed, `null` when it never did (a version that does not know the events). */
  readonly ackedSeq: number | null;
  /** The last time the server was seen, `null` when never. */
  readonly seenAt: Date | null;
}

/** What the channel says of the place. */
export interface ChannelState {
  /** The place can receive an order: operational, with a key and with a server that confirmed a position of the events at least once. */
  readonly accepting: boolean;
  /** The server was seen in the last 150 seconds. */
  readonly online: boolean;
  /** The server was seen in the last 5 minutes: the orders that must be prepared at once are accepted only then. */
  readonly reachable: boolean;
}

/**
 * The state of the channel of a point of sale: the ONE function that the description of the ordering of a place and the creation of an order share, so the `accepting` and `online` a reader sees are exactly the ones an order is judged by.
 *
 * @param facts What is known of the place and its server.
 * @param nowMs The current instant, in epoch milliseconds.
 */
export function channelOf(facts: ChannelFacts, nowMs: number): ChannelState {
  const age = facts.seenAt === null ? Number.POSITIVE_INFINITY : nowMs - facts.seenAt.getTime();
  return { accepting: facts.operational && facts.hasKey && facts.ackedSeq !== null, online: age <= ONLINE_WINDOW_MS, reachable: age <= OFFLINE_LIMIT_MS };
}

/** What {@link createChannelReader} reads the state of a channel from. */
export interface ChannelReaderDeps {
  readonly state: Pick<StoreStateReader, 'assess'>;
  readonly keys: Pick<StoreKeysRepository, 'findActiveOfPlace'>;
  readonly events: Pick<StoreEventsRepository, 'presences'>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the reader of the channel of a point of sale: what is known of its server (the place operational, an active store key, the position the server confirmed and when it was seen), read together, and the state {@link channelOf} makes of it. The orders and the table
 * reservations of the public API both judge a place by it.
 *
 * @param deps The collaborators.
 * @returns A function from the access and the place to the state of the channel and the presence the state was made from.
 */
export function createChannelReader(deps: ChannelReaderDeps): (access: GroupAccess, placeId: ObjectId) => Promise<{ readonly channel: ChannelState; readonly presence: StoreChannelPresence | undefined; readonly keyId: ObjectId | null }> {
  return async (access, placeId) => {
    const [assessment, key, presences] = await Promise.all([deps.state.assess(access.groupId, placeId, new Date(deps.now())), deps.keys.findActiveOfPlace(access.groupId, placeId), deps.events.presences([placeId])]);
    const presence = presences[0];
    return { channel: channelOf({ operational: assessment.kind === 'ok', hasKey: key !== null, ackedSeq: presence?.ackedSeq ?? null, seenAt: presence?.seenAt ?? null }, deps.now()), presence, keyId: key === null ? null : key.id };
  };
}
