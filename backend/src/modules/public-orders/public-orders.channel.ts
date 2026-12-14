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
