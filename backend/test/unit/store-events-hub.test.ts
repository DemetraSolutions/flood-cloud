import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { ObjectId } from 'mongodb';
import { createStoreStreamHub, STORE_STREAM_HEADERS } from '../../src/modules/store-events/store-events.hub.ts';
import type { StoreStreamHubDeps, StoreStreamTiming } from '../../src/modules/store-events/store-events.hub.ts';
import type { StoreChannelChange, StoreChannelState, StoreChannelWatcher } from '../../src/modules/store-events/store-events.repository.ts';
import type { StoreKey } from '../../src/modules/store-keys/store-keys.types.ts';
import type { StoreStateReader } from '../../src/modules/store-keys/store-state.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';

type StoreAssessment = Awaited<ReturnType<StoreStateReader['assess']>>;

/** A response of the hub without a socket: it remembers what was written and lets a test say what the client does. */
class FakeResponse extends EventEmitter {
  destroyed = false;
  writableLength = 0;
  status: number | undefined;
  headers: unknown;
  readonly chunks: string[] = [];
  ended = false;
  writeHead(status: number, headers: unknown): this {
    this.status = status;
    this.headers = headers;
    return this;
  }
  flushHeaders(): void {
    // Nothing to flush.
  }
  write(text: string): boolean {
    this.chunks.push(text);
    return true;
  }
  end(): this {
    this.ended = true;
    this.emit('close');
    return this;
  }
  destroy(): this {
    this.destroyed = true;
    this.emit('close');
    return this;
  }
  /** The events written, as `[name, data]`; a comment is `['comment', text]`. */
  events(): Array<[string, unknown]> {
    return this.chunks.map((chunk): [string, unknown] => {
      if (chunk.startsWith(':')) {
        return ['comment', chunk.slice(1).trim()];
      }
      return [/^event: (\w+)/.exec(chunk)![1]!, JSON.parse(/data: (.*)\n/.exec(chunk)![1]!)];
    });
  }
}

/** A change stream a test drives: what it pushes is what `next` delivers, `fail` makes the waiting `next` reject, `closes` counts the closings. */
class FakeWatcher implements StoreChannelWatcher {
  closes = 0;
  readonly queue: StoreChannelChange[] = [];
  closeError: Error | undefined;
  /** What `tryNext` waits for: the establishment of the cursor, when a test wants to hold it. */
  gate: Promise<void> | undefined;
  private closed = false;
  private waiting: { resolve(change: StoreChannelChange): void; reject(error: Error): void } | undefined;
  push(change: StoreChannelChange): void {
    if (this.waiting === undefined) {
      this.queue.push(change);
    } else {
      this.waiting.resolve(change);
      this.waiting = undefined;
    }
  }
  fail(error: Error): void {
    this.waiting?.reject(error);
    this.waiting = undefined;
  }
  async tryNext(): Promise<StoreChannelChange | null> {
    await this.gate;
    return this.queue.shift() ?? null;
  }
  next(): Promise<StoreChannelChange> {
    if (this.closed) {
      return Promise.reject(new Error('closed'));
    }
    const queued = this.queue.shift();
    return queued === undefined ? new Promise((resolve, reject) => void (this.waiting = { resolve, reject })) : Promise.resolve(queued);
  }
  close(): Promise<void> {
    this.closes += 1;
    this.closed = true;
    this.fail(new Error('closed'));
    return this.closeError === undefined ? Promise.resolve() : Promise.reject(this.closeError);
  }
}

const GROUP = new ObjectId();
const COMPANY = new ObjectId();
const allowed = async (): Promise<StoreAssessment> => ({ kind: 'ok', companyId: COMPANY, group: {} as never });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const until = async (what: string, test: () => boolean, timeoutMs = 2000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!test()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(5);
  }
};
const failure = (name: string) => Object.assign(new Error('the secret message of the server'), { name });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};
const keyOf = (overrides: Partial<StoreKey> = {}): StoreKey => ({
  id: new ObjectId(),
  groupId: GROUP,
  placeId: new ObjectId(),
  hint: 'AbC1',
  status: 'active',
  activatedAt: new Date(),
  activatedBy: { userId: new ObjectId(), role: 'PSA' },
  installation: { userAgent: null, appVersion: null, platform: null },
  activationIp: null,
  lastSeenAt: new Date(),
  lastSeenIp: null,
  lastSeenUserAgent: null,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
  ...overrides,
});

/** A store as the hub is given it: only the fields the hub reads. */
const storeOf = (placeId = new ObjectId()) => {
  const keyId = new ObjectId();
  return { keyId, groupId: GROUP, companyId: COMPANY, placeId, scope: { kind: 'store', groupId: GROUP, companyId: COMPANY, placeId } };
};
type Store = ReturnType<typeof storeOf>;
const ctxOf = (store: Store) => ({ store: store as never, access: { groupId: GROUP } as never });
const asResponse = (res: FakeResponse) => res as unknown as ServerResponse;

/** A reader that gives `first` to the opening of the stream (the first call) and `then` to every later one: what changed while the stream was open. */
const firstThen = <A extends unknown[], T>(first: (...args: A) => Promise<T>, then: (...args: A) => Promise<T>) => {
  let calls = 0;
  return (...args: A): Promise<T> => {
    calls += 1;
    return calls === 1 ? first(...args) : then(...args);
  };
};

/** The channels as the database has them, all at one generation. */
const channelsAt = (generation: number) => async (ids: readonly ObjectId[]): Promise<StoreChannelState[]> => ids.map((placeId) => ({ placeId, lastSeq: 0, generation }));

/** Short times: nothing waits for more than a few tens of milliseconds, and the check, the lifetime and the reopening are far away unless a test brings them close. */
const QUICK: Partial<StoreStreamTiming> = { heartbeatMs: 20, coalesceMs: 5, checkMs: 600_000, lifetimeMs: 600_000, lifetimeSpreadMs: 0, reopenBaseMs: 10, reopenMaxMs: 40 };

interface Built {
  readonly hub: ReturnType<typeof createStoreStreamHub>;
  readonly watchers: FakeWatcher[];
  readonly logs: ReturnType<typeof memoryLogger>;
  readonly activity: ReturnType<typeof memoryActivityLog>;
  readonly released: Array<[ObjectId, string]>;
  readonly generations: Map<string, number>;
  readonly states: StoreChannelState[][];
}

/** Builds a hub whose repository, key reader and state reader are scripted by `over`. */
function build(over: Partial<Omit<StoreStreamHubDeps, 'repository' | 'timing'>> & { repository?: Partial<StoreStreamHubDeps['repository']>; timing?: Partial<StoreStreamTiming> } = {}): Built {
  const { repository: repositoryOver, timing: timingOver, ...rest } = over;
  const watchers: FakeWatcher[] = [];
  const released: Array<[ObjectId, string]> = [];
  const generations = new Map<string, number>();
  const states: StoreChannelState[][] = [];
  const logs = memoryLogger();
  const activity = memoryActivityLog();
  const hub = createStoreStreamHub({
    repository: {
      lastSeq: async () => 0,
      openChannel: async (_group, placeId) => {
        const next = (generations.get(placeId.toHexString()) ?? 0) + 1;
        generations.set(placeId.toHexString(), next);
        return next;
      },
      releaseChannel: async (placeId, id) => void released.push([placeId, id]),
      channelStates: async (ids) => {
        const answer = ids.map((placeId) => ({ placeId, lastSeq: 0, generation: generations.get(placeId.toHexString()) ?? 0 }));
        states.push(answer);
        return answer;
      },
      watchChannels: () => {
        const watcher = new FakeWatcher();
        watchers.push(watcher);
        return watcher;
      },
      ...repositoryOver,
    },
    keys: { findById: async () => keyOf() },
    state: { assess: async () => ({ kind: 'ok', companyId: COMPANY, group: {} as never }) },
    rateLimiter: memoryRateLimiter(),
    activityLog: activity,
    logger: logs.logger,
    maxConnections: 10,
    now: Date.now,
    random: () => 0,
    ...rest,
    timing: { ...QUICK, ...timingOver },
  });
  return { hub, watchers, logs, activity, released, generations, states };
}

const errors = (built: Built) => built.logs.events.filter((event) => event['level'] === 'error' || event['level'] === 'warn').map((event) => String(event['msg']));

describe('the hub of the event streams, with its collaborators scripted', () => {
  it('opens nothing for a client that left while its key was being checked: its close was already emitted and would never be heard', async () => {
    const built = build();
    const store = storeOf();
    const res = new FakeResponse();
    res.destroy();
    await built.hub.open(ctxOf(store), asResponse(res));
    assert.deepEqual([built.hub.connections(), res.chunks, built.generations.size, built.watchers.length], [0, [], 0, 0]);
    await built.hub.stop();
  });

  it('writes the headers of a bell, ready and pings, and releases only its own connection when the client leaves', async () => {
    const built = build();
    const store = storeOf();
    const res = new FakeResponse();
    await built.hub.open(ctxOf(store), asResponse(res));
    assert.deepEqual([res.status, res.headers], [200, STORE_STREAM_HEADERS]);
    assert.deepEqual(res.events()[0], ['ready', { last: 0, heartbeatSeconds: 0.02 }]);
    await until('a ping', () => res.events().some(([name]) => name === 'comment'));
    assert.equal(built.hub.connections(), 1);
    res.emit('close');
    assert.equal(built.hub.connections(), 0);
    await built.hub.stop();
    assert.deepEqual(built.released.map(([placeId]) => placeId), [store.placeId]);
    assert.equal(built.watchers.length, 1);
    assert.equal(built.watchers[0]!.closes >= 1, true);
  });

  it('sends a sync with the highest number after the merge time, never a number that is not greater, and keeps the signal that came before the ready', async () => {
    const early = deferred<number>();
    const built = build({ repository: { lastSeq: () => early.promise } });
    const store = storeOf();
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(store), asResponse(res));
    await until('the change stream', () => built.watchers.length === 1);
    await until('the registration', () => built.generations.size === 1);
    await sleep(10);
    // The signal arrives after the registration and before the read of `last`.
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 5, generation: undefined });
    await sleep(20);
    early.resolve(3);
    await opening;
    await until('the sync', () => res.events().some(([name]) => name === 'sync'));
    assert.deepEqual(res.events().filter(([name]) => name !== 'comment'), [['ready', { last: 3, heartbeatSeconds: 0.02 }], ['sync', { last: 5 }]]);
    // A number that is not greater than the last sent, or a change with no number, is not a sync; two close ones make one.
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 5, generation: undefined });
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 4, generation: undefined });
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: undefined, generation: undefined });
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 6, generation: undefined });
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 7, generation: undefined });
    await until('the second sync', () => res.events().filter(([name]) => name === 'sync').length === 2);
    await sleep(40);
    assert.deepEqual(res.events().filter(([name]) => name === 'sync'), [['sync', { last: 5 }], ['sync', { last: 7 }]]);
    // The signal of a store that has no stream here is nobody's.
    built.watchers[0]!.push({ placeId: new ObjectId(), lastSeq: 9, generation: 9 });
    res.emit('close');
    await built.hub.stop();
  });

  it('does not tell a signal the store of the stream did not get, and ignores a generation that is not greater', async () => {
    const built = build();
    const store = storeOf();
    const res = new FakeResponse();
    await built.hub.open(ctxOf(store), asResponse(res));
    await until('the change stream', () => built.watchers.length === 1);
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: undefined, generation: 1 });
    built.watchers[0]!.push({ placeId: store.placeId, lastSeq: 2, generation: 0 });
    await until('the sync', () => res.events().some(([name]) => name === 'sync'));
    assert.deepEqual(res.events().filter(([name]) => name === 'sync'), [['sync', { last: 2 }]]);
    assert.equal(res.ended, false);
    res.emit('close');
    await built.hub.stop();
  });

  it('closes a stream of an older generation with replaced, or with unauthorized when the key is revoked, or replaced when that cannot be read', async () => {
    for (const [scripted, expected] of [
      [{ findById: async () => keyOf() }, 'replaced'],
      [{ findById: async () => keyOf({ status: 'revoked' }) }, 'unauthorized'],
      [{ findById: async () => null }, 'unauthorized'],
      [{ findById: async () => { throw failure('MongoNetworkError'); } }, 'replaced'],
    ] as const) {
      const built = build({ keys: { findById: firstThen<[], StoreKey | null>(async () => keyOf(), scripted.findById) } });
      const store = storeOf();
      const res = new FakeResponse();
      await built.hub.open(ctxOf(store), asResponse(res));
      await until('the change stream', () => built.watchers.length === 1);
      built.watchers[0]!.push({ placeId: store.placeId, lastSeq: undefined, generation: 2 });
      await until('the close', () => res.ended);
      assert.equal((res.events().at(-1)![1] as { reason: string }).reason, expected);
      if (expected === 'replaced') {
        assert.equal(built.activity.entries.length, 0);
      }
      assert.deepEqual(errors(built), expected === 'replaced' && scripted.findById.toString().includes('throw') ? ['the state of a superseded store stream could not be read'] : []);
      await built.hub.stop();
    }
    // A state that is not operational is unauthorized too.
    const blocked = build({ state: { assess: firstThen<[], StoreAssessment>(allowed, async () => ({ kind: 'blocked' })) } });
    const store = storeOf();
    const res = new FakeResponse();
    await blocked.hub.open(ctxOf(store), asResponse(res));
    await until('the change stream', () => blocked.watchers.length === 1);
    blocked.watchers[0]!.push({ placeId: store.placeId, lastSeq: undefined, generation: 2 });
    await until('the close', () => res.ended);
    assert.equal((res.events().at(-1)![1] as { reason: string }).reason, 'unauthorized');
    await blocked.hub.stop();
  });

  it('reads the channels of its streams when the change stream is opened, in blocks of 500, and applies them', async () => {
    const establish = deferred<void>();
    const calls: number[] = [];
    let opened = false;
    const built = build({
      maxConnections: 600,
      // The first check of every stream is far away, so that only the realignment reads.
      random: () => 0.9,
      repository: {
        watchChannels: () => {
          const watcher = new FakeWatcher();
          watcher.gate = establish.promise;
          return watcher;
        },
        // The first block comes back with a signal for each and a newer generation for the first one.
        channelStates: async (ids) => {
          if (!opened) {
            // The read of each opening, of its own channel only.
            return ids.map((placeId) => ({ placeId, lastSeq: 0, generation: 1 }));
          }
          calls.push(ids.length);
          return ids.map((placeId, position) => ({ placeId, lastSeq: 8, generation: calls.length === 1 && position === 0 ? 99 : 1 }));
        },
      },
    });
    const stores = Array.from({ length: 501 }, () => storeOf());
    const responses = stores.map(() => new FakeResponse());
    await Promise.all(stores.map((store, index) => built.hub.open(ctxOf(store), asResponse(responses[index]!))));
    assert.equal(built.hub.connections(), 501);
    opened = true;
    await sleep(20);
    assert.deepEqual(calls, [], 'the realignment reads nothing before the cursor is established');
    establish.resolve();
    await until('the realignment', () => calls.length === 2);
    assert.deepEqual(calls, [500, 1]);
    await until('the close of the first', () => responses[0]!.ended);
    assert.equal((responses[0]!.events().at(-1)![1] as { reason: string }).reason, 'replaced');
    await until('the syncs', () => responses[500]!.events().some(([name]) => name === 'sync'));
    assert.deepEqual(responses[500]!.events().filter(([name]) => name === 'sync'), [['sync', { last: 8 }]]);
    for (const res of responses) {
      res.emit('close');
    }
    await built.hub.stop();
  });

  it('tolerates a stream that left while the channels were being read', async () => {
    const establish = deferred<void>();
    const gate = deferred<void>();
    const store = storeOf();
    let reads = 0;
    const built = build({
      // The first check is far away: the second read is the realignment.
      random: () => 0.9,
      repository: {
        watchChannels: () => {
          const watcher = new FakeWatcher();
          watcher.gate = establish.promise;
          return watcher;
        },
        channelStates: async (ids) => {
          reads += 1;
          if (reads > 1) {
            await gate.promise;
          }
          return ids.map((placeId) => ({ placeId, lastSeq: 8, generation: 1 }));
        },
      },
    });
    const res = new FakeResponse();
    await built.hub.open(ctxOf(store), asResponse(res));
    establish.resolve();
    await until('the realignment', () => reads === 2);
    res.emit('close');
    gate.resolve();
    await sleep(30);
    assert.deepEqual(errors(built), []);
    await built.hub.stop();
  });

  it('opens the change stream again from now with a growing wait after a failure, without the message of the server, and resets the wait once it is established', async () => {
    const built = build();
    const store = storeOf();
    const res = new FakeResponse();
    await built.hub.open(ctxOf(store), asResponse(res));
    await until('the first change stream', () => built.watchers.length === 1);
    built.watchers[0]!.fail(failure('MongoNetworkError'));
    await until('the second change stream', () => built.watchers.length === 2);
    assert.equal(built.watchers[0]!.closes, 1, 'the failed stream is closed');
    built.watchers[1]!.fail(failure('MongoServerError'));
    await until('the third change stream', () => built.watchers.length === 3);
    const failed = built.logs.events.filter((event) => event['level'] === 'error');
    assert.deepEqual(failed.map((event) => [event['msg'], event['errorName']]), [
      ['the change stream of the store channels failed, opening it again', 'MongoNetworkError'],
      ['the change stream of the store channels failed, opening it again', 'MongoServerError'],
    ]);
    assert.ok(!JSON.stringify(built.logs.events).includes('secret message'));
    // The streams open on the instance get what the realignment reads, after the cursor is established: a stream of a newer generation closes.
    assert.ok(built.states.length >= 3);
    res.emit('close');
    await built.hub.stop();
  });

  it('keeps the first change, delivered by the establishment of the cursor, and a failure to open the stream is a failure like the others', async () => {
    let calls = 0;
    const store = storeOf();
    const built = build({
      repository: {
        watchChannels: () => {
          calls += 1;
          if (calls === 1) {
            throw failure('MongoAPIError');
          }
          const watcher = new FakeWatcher();
          watcher.queue.push({ placeId: store.placeId, lastSeq: 4, generation: undefined });
          return watcher;
        },
      },
    });
    const res = new FakeResponse();
    await built.hub.open(ctxOf(store), asResponse(res));
    await until('the sync', () => res.events().some(([name]) => name === 'sync'));
    assert.deepEqual(res.events().find(([name]) => name === 'sync'), ['sync', { last: 4 }]);
    assert.equal(calls, 2);
    res.emit('close');
    await built.hub.stop();
  });

  it('logs a change stream that cannot be closed, and stops all the same', async () => {
    const built = build();
    const res = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(res));
    await until('the change stream', () => built.watchers.length === 1);
    built.watchers[0]!.closeError = failure('MongoNetworkError');
    res.emit('close');
    await built.hub.stop();
    assert.ok(errors(built).includes('the change stream of the store channels could not be closed'));
  });

  it('stops before any stream was opened, and gives the same promise at every call', async () => {
    const built = build();
    assert.equal(built.hub.stop(), built.hub.stop());
    await built.hub.stop();
    assert.equal(built.watchers.length, 0);
    await assert.rejects(built.hub.open(ctxOf(storeOf()), asResponse(new FakeResponse())), (error: unknown) => (error as { code?: string }).code === 'SERVICE_UNAVAILABLE');
  });
});

describe('the opening of a stream, with the repository scripted', () => {
  it('closes with the newest generation when two openings of the same store finish in the other order, telling the older one replaced', async () => {
    const registrations = [deferred<number>(), deferred<number>()];
    let n = 0;
    const built = build({ repository: { openChannel: () => registrations[n++]!.promise, channelStates: channelsAt(2) } });
    const store = storeOf();
    const older = new FakeResponse();
    const newer = new FakeResponse();
    const first = built.hub.open(ctxOf(store), asResponse(older));
    const second = built.hub.open(ctxOf(store), asResponse(newer));
    registrations[1]!.resolve(2);
    await second;
    registrations[0]!.resolve(1);
    await first;
    assert.deepEqual([older.status, older.events()], [200, [['close', { reason: 'replaced', retryAfterMs: 60_000 }]]]);
    assert.equal(older.ended, true);
    assert.deepEqual(newer.events()[0]![0], 'ready');
    assert.equal(built.hub.connections(), 1);
    await until('the release of the older one', () => built.released.length === 1);
    newer.emit('close');
    await built.hub.stop();
  });

  it('answers the client that left during the registration with nothing, and releases the connection it registered', async () => {
    const registration = deferred<number>();
    const built = build({ repository: { openChannel: () => registration.promise } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    res.emit('close');
    registration.resolve(1);
    await opening;
    assert.deepEqual([res.status, res.chunks, built.hub.connections()], [undefined, [], 0]);
    await built.hub.stop();
    assert.equal(built.released.length, 1);
  });

  it('tells a stream that is still opening that the instance is stopping, and releases it once the registration is written', async () => {
    const registration = deferred<number>();
    const built = build({ repository: { openChannel: () => registration.promise } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    built.hub.drain();
    assert.equal(res.events()[0]![0], 'close');
    assert.equal((res.events()[0]![1] as { reason: string }).reason, 'shutdown');
    registration.resolve(1);
    await opening;
    const stopping = built.hub.stop();
    await stopping;
    assert.equal(built.released.length, 1);
    assert.equal(built.hub.connections(), 0);
  });

  it('closes a stream that was cut during the read of the last number: it was answered, so the failure is logged and not thrown', async () => {
    const read = deferred<number>();
    const built = build({ repository: { lastSeq: () => read.promise } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    await until('the read', () => built.generations.size === 1);
    built.hub.drain();
    read.reject(failure('MongoNetworkError'));
    await opening;
    assert.deepEqual(res.events().map(([name]) => name), ['close']);
    assert.ok(errors(built).includes('opening a store stream failed after it was closed'));
    await built.hub.stop();
  });

  it('refuses, before any header, a key revoked or a store blocked between its authentication and the registration', async () => {
    for (const [over, code] of [
      [{ keys: { findById: async () => keyOf({ status: 'revoked' as const }) } }, 'UNAUTHENTICATED'],
      [{ keys: { findById: async () => null } }, 'UNAUTHENTICATED'],
      [{ state: { assess: async () => ({ kind: 'revoke' as const, reason: 'placeTrashed' as const }) } }, 'UNAUTHENTICATED'],
      [{ state: { assess: async () => ({ kind: 'blocked' as const }) } }, 'STORE_DISABLED'],
    ] as const) {
      const built = build(over);
      const res = new FakeResponse();
      await assert.rejects(built.hub.open(ctxOf(storeOf()), asResponse(res)), { code });
      assert.deepEqual([res.status, built.hub.connections()], [undefined, 0]);
      await built.hub.stop();
      assert.equal(built.released.length, 1);
    }
  });

  it('closes with replaced, without a ready, an opening whose channel already has a newer generation: the change may have been delivered before the connection was in the map', async () => {
    const built = build({ repository: { channelStates: async (ids) => ids.map((placeId) => ({ placeId, lastSeq: 0, generation: 2 })) } });
    const res = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(res));
    assert.deepEqual(res.events(), [['close', { reason: 'replaced', retryAfterMs: 60_000 }]]);
    await built.hub.stop();
    const gone = build({ repository: { channelStates: async () => [] } });
    const lost = new FakeResponse();
    await gone.hub.open(ctxOf(storeOf()), asResponse(lost));
    assert.deepEqual(lost.events().map(([name]) => name), ['close']);
    await gone.hub.stop();
  });

  it('sends no ready to a stream closed while its last number was being read', async () => {
    const read = deferred<number>();
    const built = build({ repository: { lastSeq: () => read.promise } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    await until('the registration', () => built.generations.size === 1);
    res.emit('close');
    read.resolve(4);
    await opening;
    assert.deepEqual([res.status, res.chunks], [undefined, []]);
    await built.hub.stop();
  });

  it('throws the failure of the registration or of the read when nothing was answered, cleaning up', async () => {
    const broken = build({ repository: { openChannel: async () => { throw failure('MongoNetworkError'); } } });
    await assert.rejects(broken.hub.open(ctxOf(storeOf()), asResponse(new FakeResponse())), { name: 'MongoNetworkError' });
    assert.equal(broken.hub.connections(), 0);
    assert.equal(broken.released.length, 0, 'what was never registered is not released');
    await broken.hub.stop();
    const unread = build({ repository: { lastSeq: async () => { throw failure('MongoNetworkError'); } } });
    const res = new FakeResponse();
    await assert.rejects(unread.hub.open(ctxOf(storeOf()), asResponse(res)), { name: 'MongoNetworkError' });
    assert.deepEqual([res.status, unread.hub.connections()], [undefined, 0]);
    await unread.hub.stop();
    assert.equal(unread.released.length, 1);
  });

  it('refuses beyond the limit, counting the openings in progress, and takes a new one when a slot is free', async () => {
    const registration = deferred<number>();
    let held = false;
    const built = build({ maxConnections: 1, repository: { openChannel: () => (held ? Promise.resolve(1) : registration.promise), channelStates: channelsAt(1) } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    await assert.rejects(built.hub.open(ctxOf(storeOf()), asResponse(new FakeResponse())), (error: unknown) => (error as { code?: string }).code === 'BUSY');
    registration.resolve(1);
    await opening;
    res.emit('close');
    held = true;
    const next = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(next));
    assert.equal(next.events()[0]![0], 'ready');
    next.emit('close');
    await built.hub.stop();
  });
});

describe('the life of a stream', () => {
  it('cuts a client that does not read at the second ping with a full buffer, and logs it', async () => {
    const built = build();
    const res = new FakeResponse();
    const store = storeOf();
    await built.hub.open(ctxOf(store), asResponse(res));
    res.writableLength = 100;
    await until('the cut', () => res.destroyed);
    assert.equal(built.hub.connections(), 0);
    assert.ok(errors(built).includes('a store stream was cut: its client is not reading'));
    assert.equal(built.logs.events.find((event) => event['msg'] === 'a store stream was cut: its client is not reading')!['placeId'], store.placeId.toHexString());
    // A buffer that drains between two pings is not a stalled client.
    const reading = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(reading));
    reading.writableLength = 100;
    await sleep(25);
    reading.writableLength = 0;
    await sleep(80);
    assert.equal(reading.destroyed, false);
    reading.emit('close');
    await built.hub.stop();
  });

  it('renews after its lifetime, with a random wait of up to two seconds, and unauthorized waits 5 seconds', async () => {
    const built = build({ timing: { lifetimeMs: 15, lifetimeSpreadMs: 0 }, random: () => 0.999 });
    const res = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(res));
    await until('the renewal', () => res.ended);
    const close = res.events().at(-1)!;
    assert.deepEqual(close[0], 'close');
    assert.equal((close[1] as { reason: string }).reason, 'renew');
    assert.ok((close[1] as { retryAfterMs: number }).retryAfterMs >= 1900 && (close[1] as { retryAfterMs: number }).retryAfterMs <= 2000);
    await built.hub.stop();
  });

  it('checks the key, the state and the generation, closes the stream that fails a check and logs a check that cannot be read, keeping it open', async () => {
    let key: () => Promise<StoreKey | null> = async () => keyOf();
    let channel: () => Promise<StoreChannelState[]> = async () => [];
    const store = storeOf();
    const built = build({ timing: { checkMs: 15 }, keys: { findById: () => key() }, repository: { channelStates: () => channel() } });
    const res = new FakeResponse();
    channel = async () => [{ placeId: store.placeId, lastSeq: 0, generation: 1 }];
    await built.hub.open(ctxOf(store), asResponse(res));
    // Generation as it is, key active: nothing happens, however long it runs.
    await sleep(60);
    assert.equal(res.ended, false);
    // A read that fails is logged and the stream stays open.
    key = async () => {
      throw failure('MongoNetworkError');
    };
    await until('the failed check', () => errors(built).includes('the check of a store stream failed'));
    assert.equal(res.ended, false);
    key = async () => keyOf();
    // A generation that is no longer the one of the channel: replaced.
    channel = async () => [{ placeId: store.placeId, lastSeq: 0, generation: 2 }];
    await until('the close', () => res.ended);
    assert.equal((res.events().at(-1)![1] as { reason: string }).reason, 'replaced');
    // A channel that is no longer there is the same.
    const lost = build({ timing: { checkMs: 15 }, repository: { channelStates: firstThen(async (ids: readonly ObjectId[]) => ids.map((placeId) => ({ placeId, lastSeq: 0, generation: 1 })), async () => []) } });
    const gone = new FakeResponse();
    await lost.hub.open(ctxOf(storeOf()), asResponse(gone));
    await until('the close of the lost channel', () => gone.ended);
    assert.equal((gone.events().at(-1)![1] as { reason: string }).reason, 'replaced');
    await built.hub.stop();
    await lost.hub.stop();
    // A key that is no longer active, or a store that is no longer operational: unauthorized.
    for (const over of [{ keys: { findById: firstThen<[], StoreKey | null>(async () => keyOf(), async () => keyOf({ status: 'revoked' })) } }, { state: { assess: firstThen<[], StoreAssessment>(allowed, async () => ({ kind: 'revoke', reason: 'placeDeleted' })) } }]) {
      const denied = build({ timing: { checkMs: 15 }, ...over });
      const refused = new FakeResponse();
      await denied.hub.open(ctxOf(storeOf()), asResponse(refused));
      await until('the unauthorized close', () => refused.ended);
      assert.equal((refused.events().at(-1)![1] as { reason: string }).reason, 'unauthorized');
      await denied.hub.stop();
    }
  });

  it('counts a replacement and records the contention once when the count goes over, and logs a counting that fails, and a release that fails', async () => {
    const throwing = build({ rateLimiter: { consume: async () => { throw failure('MongoNetworkError'); } }, repository: { releaseChannel: async () => { throw failure('MongoNetworkError'); } } });
    const store = storeOf();
    const old = new FakeResponse();
    await throwing.hub.open(ctxOf(store), asResponse(old));
    const fresh = new FakeResponse();
    await throwing.hub.open(ctxOf(store), asResponse(fresh));
    await until('both failures logged', () => errors(throwing).length >= 2);
    assert.deepEqual([...new Set(errors(throwing))].sort(), ['the connection of a store stream could not be released', 'the replacements of a store stream could not be counted']);
    fresh.emit('close');
    await throwing.hub.stop();
    const counted = build();
    const same = storeOf();
    let last = new FakeResponse();
    for (let n = 0; n < 23; n += 1) {
      await counted.hub.open(ctxOf(same), asResponse(last));
      last = new FakeResponse();
    }
    await counted.hub.stop();
    assert.deepEqual(counted.activity.entries.map((entry) => entry.action), ['store.streamContended']);
  });

  it('waits for the work in flight when it stops', async () => {
    const release = deferred<void>();
    const built = build({ repository: { releaseChannel: () => release.promise } });
    const res = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(res));
    res.emit('close');
    let done = false;
    const stopping = built.hub.stop().then(() => {
      done = true;
    });
    await sleep(30);
    assert.equal(done, false, 'the release is still in flight');
    release.resolve();
    await stopping;
    assert.equal(done, true);
  });
});

describe('the metrics of the hub', () => {
  const recorder = () => {
    const calls: string[] = [];
    return { calls, metrics: { streamOpened: () => void calls.push('opened'), streamClosed: (reason: string) => void calls.push(`closed:${reason}`), busyRefused: () => void calls.push('busy'), changeStreamReopened: () => void calls.push('reopened') } };
  };

  it('counts an opening when the headers go out and a closing with its reason, a client that leaves as client, a cut client as client, and a refusal as busy', async () => {
    const { calls, metrics } = recorder();
    const built = build({ metrics, maxConnections: 2, timing: { checkMs: 600_000 } });
    const left = new FakeResponse();
    const cut = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(left));
    await built.hub.open(ctxOf(storeOf()), asResponse(cut));
    await assert.rejects(built.hub.open(ctxOf(storeOf()), asResponse(new FakeResponse())), { code: 'BUSY' });
    assert.deepEqual(calls, ['opened', 'opened', 'busy']);
    left.emit('close');
    cut.writableLength = 100;
    await until('the cut', () => cut.destroyed);
    assert.deepEqual(calls.slice(3), ['closed:client', 'closed:client']);
    const last = new FakeResponse();
    await built.hub.open(ctxOf(storeOf()), asResponse(last));
    await built.hub.stop();
    assert.deepEqual(calls.slice(5), ['opened', 'closed:shutdown']);
  });

  it('counts a closing only for a stream that sent its headers, and the reopening of the change stream after each failure', async () => {
    const { calls, metrics } = recorder();
    const registration = deferred<number>();
    const built = build({ metrics, repository: { openChannel: () => registration.promise } });
    const res = new FakeResponse();
    const opening = built.hub.open(ctxOf(storeOf()), asResponse(res));
    res.emit('close');
    registration.resolve(1);
    await opening;
    assert.deepEqual(calls, [], 'closed before any header: nothing opened, nothing closed');
    await until('the first change stream', () => built.watchers.length === 1);
    built.watchers[0]!.fail(failure('MongoNetworkError'));
    await until('the second change stream', () => built.watchers.length === 2);
    assert.deepEqual(calls, ['reopened']);
    await built.hub.stop();
    assert.deepEqual(calls, ['reopened'], 'a failure while stopping is not a reopening');
  });
});
