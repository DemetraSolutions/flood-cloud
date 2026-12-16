import type { Logger } from '../../shared/logging/logger.ts';
import type { StoreStreamCloseReason } from './store-events.hub.ts';

/** Upper bounds, in milliseconds, of the buckets of the acknowledge delay; a last implicit bucket (`+Inf`) holds the rest. Fixed, so the memory never depends on the traffic. */
export const ACK_DELAY_BUCKETS_MS: readonly number[] = Object.freeze([100, 250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000, 300_000]);

/** The reasons a stream closes, counted in the window (`client` is a client that left or was cut). */
export type StoreStreamClosedCounts = Record<StoreStreamCloseReason | 'client', number>;

/** What a window of metrics reports. Counters only: no identifier and no personal data. */
export interface StoreEventsMetricsSnapshot {
  /** Length of the window, in seconds (since the previous snapshot or the creation). */
  readonly windowSeconds: number;
  /** Streams the instance holds at the end of the window. */
  readonly connections: number;
  /** Streams opened in the window (headers sent). */
  readonly opened: number;
  /** Streams closed in the window, by reason. */
  readonly closed: StoreStreamClosedCounts;
  /** Openings refused with `503 BUSY` in the window. */
  readonly busy: number;
  /** Times the change stream was opened again after a failure. */
  readonly changeStreamReopens: number;
  /** Delay from the creation of an event to its acknowledgement, for the acknowledgements that moved a cursor. The percentiles are the upper bound of the bucket that holds them (`null` when there is none, and for the `+Inf` bucket the exact maximum); `maxMs` is exact. */
  readonly ack: { readonly count: number; readonly p50Ms: number | null; readonly p95Ms: number | null; readonly maxMs: number | null };
}

/** The accumulator of the metrics of the store streams of one instance. */
export interface StoreEventsMetrics {
  /** A stream sent its headers. */
  streamOpened(): void;
  /** A stream that had sent its headers ended. */
  streamClosed(reason: StoreStreamCloseReason | 'client'): void;
  /** An opening was refused with `503 BUSY`. */
  busyRefused(): void;
  /** The change stream failed and is going to be opened again. */
  changeStreamReopened(): void;
  /** An acknowledgement moved a cursor; `ms` is the time since the creation of the event it confirmed (negative values count as zero, a value that is not finite is ignored). */
  ackDelay(ms: number): void;
  /**
   * Returns the counters of the window and starts a new one.
   *
   * @param connections Streams the instance holds now.
   */
  snapshot(connections: number): StoreEventsMetricsSnapshot;
}

/** What the accumulator needs: the clock in epoch milliseconds. */
export interface StoreEventsMetricsDeps {
  readonly now: () => number;
}

const emptyClosed = (): StoreStreamClosedCounts => ({ shutdown: 0, renew: 0, replaced: 0, unauthorized: 0, client: 0 });

/**
 * Builds the accumulator. Its memory is fixed: a handful of counters and one histogram of {@link ACK_DELAY_BUCKETS_MS}.
 *
 * @param deps The clock.
 */
export function createStoreEventsMetrics(deps: StoreEventsMetricsDeps): StoreEventsMetrics {
  let since = deps.now();
  let opened = 0;
  let busy = 0;
  let reopens = 0;
  let closed = emptyClosed();
  let buckets = new Array<number>(ACK_DELAY_BUCKETS_MS.length + 1).fill(0);
  let ackCount = 0;
  let ackMax = 0;

  /** The upper bound of the bucket that holds the `fraction` of the samples; the exact maximum for the last bucket. */
  const percentile = (fraction: number): number => {
    const rank = Math.ceil(ackCount * fraction);
    let seen = 0;
    const index = buckets.findIndex((count) => (seen += count) >= rank);
    // The overflow bucket has no upper bound in ACK_DELAY_BUCKETS_MS: its percentile is the exact maximum.
    return ACK_DELAY_BUCKETS_MS[index] ?? ackMax;
  };

  return {
    streamOpened: () => {
      opened += 1;
    },
    streamClosed: (reason) => {
      closed[reason] += 1;
    },
    busyRefused: () => {
      busy += 1;
    },
    changeStreamReopened: () => {
      reopens += 1;
    },
    ackDelay: (ms) => {
      if (!Number.isFinite(ms)) {
        return;
      }
      const delay = Math.max(0, ms);
      const index = ACK_DELAY_BUCKETS_MS.findIndex((bound) => delay <= bound);
      buckets[index === -1 ? ACK_DELAY_BUCKETS_MS.length : index]! += 1;
      ackCount += 1;
      ackMax = Math.max(ackMax, delay);
    },
    snapshot: (connections) => {
      const at = deps.now();
      const report: StoreEventsMetricsSnapshot = {
        windowSeconds: Math.round((at - since) / 1000),
        connections,
        opened,
        closed,
        busy,
        changeStreamReopens: reopens,
        ack: ackCount === 0 ? { count: 0, p50Ms: null, p95Ms: null, maxMs: null } : { count: ackCount, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: ackMax },
      };
      since = at;
      opened = 0;
      busy = 0;
      reopens = 0;
      closed = emptyClosed();
      buckets = new Array<number>(ACK_DELAY_BUCKETS_MS.length + 1).fill(0);
      ackCount = 0;
      ackMax = 0;
      return report;
    },
  };
}

/** The reporter of the metrics: a timer that logs one line per window. */
export interface StoreEventsMetricsReporter {
  /** Starts the timer (unref'd). Idempotent. */
  start(): void;
  /** Stops the timer and logs the last window. Idempotent. */
  stop(): void;
}

/** What the reporter needs. */
export interface StoreEventsMetricsReporterDeps {
  readonly metrics: Pick<StoreEventsMetrics, 'snapshot'>;
  /** Streams the instance holds now. */
  readonly connections: () => number;
  readonly logger: Logger;
  /** Window length in milliseconds. */
  readonly intervalMs: number;
}

/**
 * Builds the reporter: every `intervalMs` it logs `store events metrics` with the snapshot (counters only, no identifier).
 *
 * @param deps The accumulator, the number of connections, the logger and the interval.
 */
export function createStoreEventsMetricsReporter(deps: StoreEventsMetricsReporterDeps): StoreEventsMetricsReporter {
  let timer: NodeJS.Timeout | undefined;
  const report = (): void => {
    deps.logger.info('store events metrics', { ...deps.metrics.snapshot(deps.connections()) });
  };
  return {
    start: () => {
      if (timer === undefined) {
        timer = setInterval(report, deps.intervalMs);
        timer.unref();
      }
    },
    stop: () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
        report();
      }
    },
  };
}
