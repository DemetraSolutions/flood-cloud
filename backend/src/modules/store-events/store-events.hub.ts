import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { ObjectId } from 'mongodb';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import type { StoreKeysRepository } from '../store-keys/store-keys.repository.ts';
import type { StoreStateReader } from '../store-keys/store-state.ts';
import type { StoreChannelChange, StoreChannelWatcher, StoreEventsRepository } from './store-events.repository.ts';
import type { StoreEventsMetrics } from './store-events.metrics.ts';
import type { StoreEventsContext } from './store-events.service.ts';

/** Why a stream ends: the instance stops (`shutdown`), the connection reached its maximum duration (`renew`), a newer connection of the same store took over (`replaced`), the key was revoked or the store is no longer allowed (`unauthorized`). */
export type StoreStreamCloseReason = 'shutdown' | 'renew' | 'replaced' | 'unauthorized';

/** The headers of a stream: `no-store`, never buffered by a proxy, never sniffed. The route is declared `compress: false`, which the compression middleware honors. */
export const STORE_STREAM_HEADERS = Object.freeze({
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Accel-Buffering': 'no',
  'X-Content-Type-Options': 'nosniff',
});

/** The times of the streams, in milliseconds. A test shortens them; production uses {@link STORE_STREAM_TIMING}. */
export interface StoreStreamTiming {
  /** Interval of the `: ping` comment, which also cuts a client whose full socket buffer shows it does not read; a half open socket that still takes a few bytes is ended by the maximum duration (`lifetimeMs`). */
  readonly heartbeatMs: number;
  /** Time over which close signals of one stream are merged into one `sync`. */
  readonly coalesceMs: number;
  /** Interval of the check of the key, the state of the store and the generation of each stream (the first one is after a random part of it). */
  readonly checkMs: number;
  /** Shortest life of a stream before it asks the client to renew it. */
  readonly lifetimeMs: number;
  /** Random addition to the life of a stream, so that the streams of a restarted fleet do not all end together. */
  readonly lifetimeSpreadMs: number;
  /** First wait before the change stream is opened again after a failure; it doubles at every failure. */
  readonly reopenBaseMs: number;
  /** Longest wait before the change stream is opened again. */
  readonly reopenMaxMs: number;
}

/** The times of production: a ping every 15 s, signals merged over 100 ms, a check every minute, a life of 10 to 14 minutes (under the 960 s of the load balancer) and a reopening of the change stream after 1 s growing to 30 s. */
export const STORE_STREAM_TIMING: StoreStreamTiming = Object.freeze({
  heartbeatMs: 15_000,
  coalesceMs: 100,
  checkMs: 60_000,
  lifetimeMs: 600_000,
  lifetimeSpreadMs: 240_000,
  reopenBaseMs: 1000,
  reopenMaxMs: 30_000,
});

/** Replacements of one store key in {@link STORE_STREAM_CONTENTION_WINDOW_SECONDS} above which `store.streamContended` is recorded (once per window): two machines are using the same key. */
export const STORE_STREAM_CONTENTION_LIMIT = 20;

/** The window of {@link STORE_STREAM_CONTENTION_LIMIT}: one hour. */
export const STORE_STREAM_CONTENTION_WINDOW_SECONDS = 3600;

/** The most channels one read of the realignment asks for. */
export const STORE_STREAM_REALIGN_BLOCK = 500;

/** `Retry-After` of the `503 BUSY` of an instance that holds as many streams as it may. */
const BUSY_RETRY_AFTER_SECONDS = '5';

/** What the hub needs. The clock, the random numbers and the times can be replaced by tests. */
export interface StoreStreamHubDeps {
  readonly repository: Pick<StoreEventsRepository, 'lastSeq' | 'openChannel' | 'releaseChannel' | 'channelStates' | 'watchChannels'>;
  /** Reads a store key by its id (read only: the hub never revokes). */
  readonly keys: Pick<StoreKeysRepository, 'findById'>;
  /** Reads the state of the group, the place and its company (read only). */
  readonly state: Pick<StoreStateReader, 'assess'>;
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Streams one instance holds at the same time, the ones being opened included. */
  readonly maxConnections: number;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Random numbers in `[0, 1)`; `Math.random` by default. */
  readonly random?: () => number;
  /** Times that replace {@link STORE_STREAM_TIMING}, one by one. */
  readonly timing?: Partial<StoreStreamTiming>;
  /** Counters of the streams (openings, closings by reason, refusals, reopenings of the change stream); none when absent. */
  readonly metrics?: Pick<StoreEventsMetrics, 'streamOpened' | 'streamClosed' | 'busyRefused' | 'changeStreamReopened'>;
}

/** The streams of the servers of the points of sale that are open on this instance, and what keeps them coherent with the other instances. */
export interface StoreStreamHub {
  /**
   * Opens the stream of a store: the answer is `text/event-stream` and stays open until the hub closes it or the client leaves. Errors before the headers are the ordinary envelope.
   *
   * In this order: the connection is registered in `common.storeChannels` (one atomic write that gives it a generation higher than every previous one), it is inserted in the map of the instance (a local connection of an older generation is closed `replaced`; if a newer one is
   * there, this one closes itself), and only then the key and the store are checked again, then the generation and `last` are read. A signal that arrives meanwhile is kept and sent as `sync` after `ready` when it is higher than `last`: no event can fall between the registration and the read.
   * The second check closes two races: a key revoked between its authentication and the registration (its invalidation came before this generation, so it would look current), and a newer generation whose change was delivered before the connection was in the map.
   *
   * @param ctx The store key and the verified group access.
   * @param res The response of the request (a route declared `compress: false`).
   * @throws {AppError} `SERVICE_UNAVAILABLE` (with `Retry-After`) while the instance is stopping, `BUSY` (with `Retry-After`) when it holds as many streams as `maxConnections`; `UNAUTHENTICATED` or `STORE_DISABLED` when the key was revoked or the store blocked meanwhile; any failure of the registration or of the reads after it.
   */
  open(ctx: StoreEventsContext, res: ServerResponse): Promise<void>;
  /** Starts the shutdown: new streams are refused and every open one is closed with `shutdown` and a random `retryAfterMs`. Idempotent. */
  drain(): void;
  /** Drains, closes the change stream and waits for the releases of the connections and for the checks in flight (not for an opening still being registered, which releases itself). Idempotent: every call gives the same promise. */
  stop(): Promise<void>;
  /** How many streams this instance holds, the ones being opened included. */
  connections(): number;
}

/** A stream of this instance. */
interface Connection {
  readonly id: string;
  readonly res: ServerResponse;
  readonly placeId: ObjectId;
  readonly placeKey: string;
  readonly keyId: ObjectId;
  readonly groupId: ObjectId;
  /** The generation the registration gave it. */
  generation: number;
  /** Whether the registration was written, so a closing has a connection to release. */
  registered: boolean;
  /** Whether the headers went out. */
  started: boolean;
  closed: boolean;
  /** The last `last` the client was told, in `ready` or `sync`: nothing not greater is ever sent. */
  lastSent: number;
  /** The highest number signaled and not sent yet. */
  pending: number;
  /** `res.writableLength` at the previous ping. */
  queued: number;
  heartbeat: NodeJS.Timeout | undefined;
  coalesce: NodeJS.Timeout | undefined;
  check: NodeJS.Timeout | undefined;
  lifetime: NodeJS.Timeout | undefined;
}

/** The name of an error, for the logs: its message may carry what the server said, never logged. */
const nameOf = (error: unknown): string => String((error as { readonly name?: unknown } | null)?.name);

/**
 * Builds the hub of the streams of the instance.
 *
 * The stream is only a bell, with no personal data: the events are always read from `GET /store-context/events`, so a bell lost or doubled is harmless. One change stream per instance, started with the first connection, tells the hub when the signal of a channel
 * moves (`sync` to the local connection) or when a newer connection of the same store was registered anywhere (the local one is closed). When the change stream fails it is opened again from now with a growing wait and, once its cursor is established on the server,
 * the hub reads the channels of its connections and applies the same rules, so nothing that happened in the gap is lost. Each connection also checks, every minute, that its key is still active, that the store is still allowed and that its generation is still the current one.
 * The hub never writes `seenAt`: the proof that a store is alive is its reads of the events.
 *
 * @param deps Repository, key and state readers, limiter, activity log, logger, limit, clock, random numbers and times.
 */
export function createStoreStreamHub(deps: StoreStreamHubDeps): StoreStreamHub {
  const { repository, keys, state, rateLimiter, activityLog, logger, metrics } = deps;
  const random = deps.random ?? Math.random;
  const timing: StoreStreamTiming = { ...STORE_STREAM_TIMING, ...deps.timing };
  const instanceId = randomUUID();
  /** Every stream of the instance, the ones being opened included. */
  const held = new Set<Connection>();
  /** The stream of each point of sale, by the hex of its id: one at most, the newest. */
  const byPlace = new Map<string, Connection>();
  /** The work in flight that never rejects (releases, checks, accounting): the stop waits for it. */
  const tasks = new Set<Promise<void>>();
  let draining = false;
  let stopping = false;
  let stopped: Promise<void> | undefined;
  let loop: Promise<void> | undefined;
  let current: StoreChannelWatcher | undefined;
  let wakeUp: (() => void) | undefined;

  const track = (task: Promise<void>): void => {
    tasks.add(task);
    void task.then(() => tasks.delete(task));
  };

  /** How long the client should wait before it connects again, by the reason of the closing. */
  const retryAfterMs = (reason: StoreStreamCloseReason): number => {
    switch (reason) {
      case 'shutdown':
        return 500 + Math.floor(random() * 4501);
      case 'renew':
        return Math.floor(random() * 2001);
      case 'replaced':
        return 60_000;
      case 'unauthorized':
        return 5000;
    }
  };

  const send = (conn: Connection, text: string): void => {
    conn.res.write(text);
  };

  /** Sends the headers of the stream, at once. */
  const head = (conn: Connection): void => {
    conn.res.writeHead(200, STORE_STREAM_HEADERS);
    conn.res.flushHeaders();
    conn.started = true;
    metrics?.streamOpened();
  };

  /** Writes the last event of a stream and ends it. */
  const farewell = (conn: Connection, reason: StoreStreamCloseReason): void => {
    if (!conn.started) {
      head(conn);
    }
    send(conn, `event: close\ndata: ${JSON.stringify({ reason, retryAfterMs: retryAfterMs(reason) })}\n\n`);
    conn.res.end();
  };

  const release = async (conn: Connection): Promise<void> => {
    try {
      await repository.releaseChannel(conn.placeId, conn.id);
    } catch (error) {
      logger.error('the connection of a store stream could not be released', { placeId: conn.placeKey, errorName: nameOf(error) });
    }
  };

  /** Counts a replacement of the stream of a key; the first one over the limit of the hour is recorded, once an hour: two machines are using the same key. */
  const contended = async (conn: Connection): Promise<void> => {
    try {
      const decision = await rateLimiter.consume('store-stream-replaced:key', conn.keyId.toHexString(), STORE_STREAM_CONTENTION_LIMIT, STORE_STREAM_CONTENTION_WINDOW_SECONDS);
      if (decision.firstExcess) {
        await activityLog.record({
          category: 'security',
          action: 'store.streamContended',
          outcome: 'denied',
          actor: { kind: 'store', id: conn.keyId },
          groupId: conn.groupId,
          resource: { type: 'storeKey', id: conn.keyId.toHexString() },
        });
      }
    } catch (error) {
      logger.error('the replacements of a store stream could not be counted', { placeId: conn.placeKey, errorName: nameOf(error) });
    }
  };

  /**
   * Ends a stream, once: the timers stop, it leaves the map only if it is still the one in it, the client is told the reason (when there is one: `null` is a client that left or a failure before the headers, which have their own answer) and the connection of the channel is released
   * only if it is this one's (the generation is never touched). A `replaced` closing is counted for the contention of the key.
   */
  const close = (conn: Connection, reason: StoreStreamCloseReason | null): void => {
    if (conn.closed) {
      return;
    }
    conn.closed = true;
    for (const timer of [conn.heartbeat, conn.coalesce, conn.check, conn.lifetime]) {
      clearTimeout(timer);
    }
    held.delete(conn);
    if (byPlace.get(conn.placeKey) === conn) {
      byPlace.delete(conn.placeKey);
    }
    if (reason !== null) {
      farewell(conn, reason);
    }
    if (conn.started) {
      metrics?.streamClosed(reason ?? 'client');
    }
    if (conn.registered) {
      track(release(conn));
    }
    if (reason === 'replaced') {
      track(contended(conn));
    }
  };

  /** Why a stream is not allowed any more, as the error an opening answers: the key is not active or its place is gone, or the store is blocked; `null` when it is allowed (read only: nothing is revoked from here). */
  const refusalOf = async (conn: Connection): Promise<'UNAUTHENTICATED' | 'STORE_DISABLED' | null> => {
    const key = await keys.findById(conn.keyId);
    if (key === null || key.status !== 'active') {
      return 'UNAUTHENTICATED';
    }
    const { kind } = await state.assess(conn.groupId, conn.placeId, new Date(deps.now()));
    return kind === 'ok' ? null : kind === 'blocked' ? 'STORE_DISABLED' : 'UNAUTHENTICATED';
  };

  /** A newer generation of the channel exists: the stream ends at once. The reason is `unauthorized` when the key was revoked or the store is no longer allowed (the revocation bumps the generation too), `replaced` otherwise or when that cannot be read. */
  const supersede = async (conn: Connection): Promise<void> => {
    let reason: StoreStreamCloseReason = 'replaced';
    try {
      if ((await refusalOf(conn)) !== null) {
        reason = 'unauthorized';
      }
    } catch (error) {
      logger.error('the state of a superseded store stream could not be read', { placeId: conn.placeKey, errorName: nameOf(error) });
    }
    close(conn, reason);
  };

  /** The signal of a stream: sends `sync` after the merge time, with the highest number, never one that is not greater than the last sent. */
  const schedule = (conn: Connection): void => {
    if (conn.coalesce !== undefined) {
      return;
    }
    conn.coalesce = setTimeout(() => {
      conn.coalesce = undefined;
      conn.lastSent = conn.pending;
      send(conn, `event: sync\ndata: ${JSON.stringify({ last: conn.pending })}\n\n`);
    }, timing.coalesceMs);
    conn.coalesce.unref();
  };

  const signal = (conn: Connection, seq: number): void => {
    conn.pending = Math.max(conn.pending, seq);
    if (conn.started && conn.pending > conn.lastSent) {
      schedule(conn);
    }
  };

  /** What a change of a channel (or its state read by the realignment) means to the local stream of that point of sale, if there is one. */
  const apply = (change: StoreChannelChange): void => {
    const conn = byPlace.get(change.placeId.toHexString());
    if (conn === undefined) {
      return;
    }
    if (change.generation !== undefined && change.generation > conn.generation) {
      track(supersede(conn));
    } else if (change.lastSeq !== undefined) {
      signal(conn, change.lastSeq);
    }
  };

  /** Reads the channels of the local streams, in blocks, and applies them: what the change stream could not tell during its gap. */
  const realign = async (): Promise<void> => {
    const placeIds = [...byPlace.values()].map((conn) => conn.placeId);
    for (let from = 0; from < placeIds.length; from += STORE_STREAM_REALIGN_BLOCK) {
      for (const channel of await repository.channelStates(placeIds.slice(from, from + STORE_STREAM_REALIGN_BLOCK))) {
        apply(channel);
      }
    }
  };

  const closeQuietly = async (watcher: StoreChannelWatcher): Promise<void> => {
    try {
      await watcher.close();
    } catch (error) {
      logger.error('the change stream of the store channels could not be closed', { errorName: nameOf(error) });
    }
  };

  /** One life of the change stream: the cursor is established on the server (`tryNext`), then the channels of the local streams are read, then every change is applied. It ends only by throwing. */
  const observe = async (established: () => void): Promise<never> => {
    const watcher = repository.watchChannels();
    current = watcher;
    try {
      const first = await watcher.tryNext();
      if (first !== null) {
        apply(first);
      }
      await realign();
      established();
      for (;;) {
        apply(await watcher.next());
      }
    } finally {
      current = undefined;
      await closeQuietly(watcher);
    }
  };

  /** The wait before the change stream is opened again: from `reopenBaseMs`, doubling at every failure, with a random addition of up to half, never above `reopenMaxMs`. */
  const reopenDelay = (attempt: number): number => Math.min(timing.reopenMaxMs, Math.round(Math.min(timing.reopenMaxMs, timing.reopenBaseMs * 2 ** attempt) * (1 + random() / 2)));

  const pause = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref();
      wakeUp = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  /** The loop of the change stream: it observes, and after a failure (logged, without the message of the server) opens it again from now, until the hub stops. */
  const watch = async (): Promise<void> => {
    let attempt = 0;
    while (!stopping) {
      await observe(() => {
        attempt = 0;
      }).catch((error: unknown) => {
        if (!stopping) {
          metrics?.changeStreamReopened();
          logger.error('the change stream of the store channels failed, opening it again', { errorName: nameOf(error) });
        }
      });
      if (!stopping) {
        await pause(reopenDelay(attempt));
        attempt += 1;
      }
    }
  };

  /** A stream that is silent for a minute is not enough to keep it: the key, the store and the generation are checked, then the next check is scheduled. A failed read is logged and the stream stays open. */
  const check = async (conn: Connection): Promise<void> => {
    try {
      if ((await refusalOf(conn)) !== null) {
        close(conn, 'unauthorized');
      } else {
        const [channel] = await repository.channelStates([conn.placeId]);
        if (channel === undefined || channel.generation !== conn.generation) {
          close(conn, 'replaced');
        }
      }
    } catch (error) {
      logger.error('the check of a store stream failed', { placeId: conn.placeKey, errorName: nameOf(error) });
    }
    if (!conn.closed) {
      conn.check = setTimeout(() => track(check(conn)), timing.checkMs);
      conn.check.unref();
    }
  };

  /** A ping, unless the client has not read what the previous ones left in the buffer of the socket: then the stream is cut. It only shows once the buffers of the system are full: what always frees a half open socket is the end of the life of the stream. */
  const ping = (conn: Connection): void => {
    const queued = conn.res.writableLength;
    if (queued > 0 && conn.queued > 0) {
      logger.warn('a store stream was cut: its client is not reading', { placeId: conn.placeKey });
      close(conn, null);
      conn.res.destroy();
      return;
    }
    conn.queued = queued;
    send(conn, ': ping\n\n');
  };

  /** Sends the headers and `ready`, starts the timers, and sends the signal kept since the registration when it is higher than `last`. */
  const begin = (conn: Connection, last: number): void => {
    head(conn);
    conn.lastSent = last;
    send(conn, `event: ready\ndata: ${JSON.stringify({ last, heartbeatSeconds: timing.heartbeatMs / 1000 })}\n\n`);
    conn.heartbeat = setInterval(() => ping(conn), timing.heartbeatMs);
    conn.heartbeat.unref();
    conn.lifetime = setTimeout(() => close(conn, 'renew'), timing.lifetimeMs + Math.floor(random() * timing.lifetimeSpreadMs));
    conn.lifetime.unref();
    conn.check = setTimeout(() => track(check(conn)), Math.floor(random() * timing.checkMs));
    conn.check.unref();
    if (conn.pending > last) {
      schedule(conn);
    }
  };

  /** Puts a registered connection in the map: the older local one is closed `replaced`; if the local one is newer this one closes itself. */
  const adopt = (conn: Connection): void => {
    const local = byPlace.get(conn.placeKey);
    if (local === undefined || local.generation < conn.generation) {
      byPlace.set(conn.placeKey, conn);
      if (local !== undefined) {
        close(local, 'replaced');
      }
    } else {
      close(conn, 'replaced');
    }
  };

  const drain = (): void => {
    draining = true;
    for (const conn of [...held]) {
      close(conn, 'shutdown');
    }
  };

  return {
    open: async (ctx, res) => {
      if (res.destroyed) {
        // The client left while its key was being checked: `close` was already emitted and would never be heard, so the stream would stay as a ghost until the end of its life.
        return;
      }
      if (draining) {
        throw new AppError('SERVICE_UNAVAILABLE', { headers: { 'Retry-After': String(Math.ceil(retryAfterMs('shutdown') / 1000)) } });
      }
      if (held.size >= deps.maxConnections) {
        metrics?.busyRefused();
        throw new AppError('BUSY', { headers: { 'Retry-After': BUSY_RETRY_AFTER_SECONDS } });
      }
      loop ??= watch();
      const { store, access } = ctx;
      const conn: Connection = {
        id: randomUUID(),
        res,
        placeId: store.placeId,
        placeKey: store.placeId.toHexString(),
        keyId: store.keyId,
        groupId: store.groupId,
        generation: 0,
        registered: false,
        started: false,
        closed: false,
        lastSent: 0,
        pending: 0,
        queued: 0,
        heartbeat: undefined,
        coalesce: undefined,
        check: undefined,
        lifetime: undefined,
      };
      held.add(conn);
      res.once('close', () => close(conn, null));
      try {
        conn.generation = await repository.openChannel(store.groupId, store.placeId, { id: conn.id, instanceId, openedAt: new Date(deps.now()) });
        conn.registered = true;
        if (conn.closed) {
          // Closed while the registration was in flight (the client left, or the instance began to stop): nobody had a connection to release.
          track(release(conn));
          return;
        }
        adopt(conn);
        if (conn.closed) {
          return;
        }
        // The key first: a revocation before this read shows in the key, one after it raises the generation, read next or delivered to the connection that is already in the map.
        const refusal = await refusalOf(conn);
        if (refusal !== null) {
          throw new AppError(refusal);
        }
        const [[channel], last] = await Promise.all([repository.channelStates([store.placeId]), repository.lastSeq(storeCallerOf(store, null), access, store.placeId)]);
        if (channel === undefined || channel.generation !== conn.generation) {
          await supersede(conn);
        } else if (!conn.closed) {
          begin(conn, last);
        }
      } catch (error) {
        const answered = conn.closed;
        close(conn, null);
        if (!answered) {
          throw error;
        }
        // The stream was already closed and answered (the client is gone, or the instance is stopping): there is no response left for the error.
        logger.error('opening a store stream failed after it was closed', { placeId: conn.placeKey, errorName: nameOf(error) });
      }
    },

    drain,

    stop: () => {
      stopped ??= (async () => {
        drain();
        stopping = true;
        wakeUp?.();
        if (current !== undefined) {
          await closeQuietly(current);
        }
        await loop;
        while (tasks.size > 0) {
          await Promise.all([...tasks]);
        }
      })();
      return stopped;
    },

    connections: () => held.size,
  };
}
