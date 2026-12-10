import { connect } from 'node:net';

/**
 * Watchdog of the test MongoDB, preloaded in every test process by `npm test` (`--import`).
 *
 * When mongod dies in the middle of a run (it happened: killed for memory), the files that were running do not end by themselves: their `after` hooks fail before they close the `MongoClient`, and the monitor of a client that was never
 * closed re-arms a timer for ever, so the process of the file never exits and the whole run hangs for hours. `--test-timeout` does not help there: it bounds a test, not the process of a file whose tests are all over.
 *
 * The watchdog probes the TCP port of the test MongoDB and, after {@link WATCHDOG_FAILURES} consecutive refused connections, ends the process with a failure. It only uses `node:net` and keeps nothing alive (socket and timer are unreferenced), so a
 * healthy file ends exactly as before. Only an explicit connection error counts: a probe that is merely slow (a busy event loop, a loaded machine) is dropped without a verdict, so a slow test is never taken for a dead database.
 */

/** Name of the variable with the URI of the test MongoDB (the same as `TEST_URI_VARIABLE` of `mongo.ts`, repeated here so that the preload does not load the driver in every test process). */
const URI_VARIABLE = 'FLOOD_CLOUD_TEST_MONGO_URI';

/** Time between two probes. */
export const WATCHDOG_INTERVAL_MS = 2000;

/** Consecutive refused probes after which the process is ended. */
export const WATCHDOG_FAILURES = 3;

/** What {@link startMongoWatchdog} needs. */
export interface MongoWatchdogOptions {
  readonly host: string;
  readonly port: number;
  /** Time between two probes; {@link WATCHDOG_INTERVAL_MS} by default. */
  readonly intervalMs?: number;
  /** Consecutive refused probes that mean the database is gone; {@link WATCHDOG_FAILURES} by default. */
  readonly failures?: number;
  /** Called once when the database is gone; by default it writes why on the standard error and ends the process with code 1. */
  readonly onDown?: () => void;
}

/** A running watchdog. */
export interface MongoWatchdog {
  /** Stops probing. */
  stop(): void;
}

/**
 * Host and port of a `mongodb://host[:port]/…` URI.
 *
 * @param uri The connection string (`undefined` or empty when the variable is not set).
 * @returns The first host and its port (27017 when absent), or `null` when there is no URI or it has no single plain host.
 */
export function watchdogTarget(uri: string | undefined): { readonly host: string; readonly port: number } | null {
  const match = /^mongodb:\/\/(\[[0-9a-fA-F:]+\]|[^/?,:@[\]]+)(?::(\d+))?(?:[/?]|$)/.exec(uri ?? '');
  if (match === null) {
    return null;
  }
  const host = (match[1] as string).replace(/^\[|\]$/g, '');
  return { host, port: match[2] === undefined ? 27017 : Number(match[2]) };
}

/**
 * Starts probing a TCP port and reports when it refuses connections {@link MongoWatchdogOptions.failures} times in a row.
 *
 * @param options Target, pace and what to do when the database is gone.
 * @returns The handle that stops the watchdog.
 */
export function startMongoWatchdog(options: MongoWatchdogOptions): MongoWatchdog {
  const { host, port } = options;
  const intervalMs = options.intervalMs ?? WATCHDOG_INTERVAL_MS;
  const failures = options.failures ?? WATCHDOG_FAILURES;
  const onDown =
    options.onDown ??
    (() => {
      process.stderr.write(`\nmongo-watchdog: the test MongoDB at ${host}:${String(port)} refuses connections (${String(failures)} probes in a row): the database is gone, this test file is ended instead of hanging\n`);
      process.exit(1);
    });
  let refused = 0;
  let pending: ReturnType<typeof connect> | null = null;
  const probe = (): void => {
    // A probe that got no answer in a whole interval says nothing (busy event loop, loaded machine): it is dropped without a verdict.
    pending?.destroy();
    const socket = connect({ host, port });
    pending = socket;
    socket.unref();
    socket.once('connect', () => {
      refused = 0;
      socket.destroy();
    });
    socket.once('error', () => {
      socket.destroy();
      refused += 1;
      if (refused === failures) {
        stop();
        onDown();
      }
    });
  };
  const timer = setInterval(probe, intervalMs);
  timer.unref();
  const stop = (): void => {
    clearInterval(timer);
    pending?.destroy();
  };
  return { stop };
}

// Only in the process of a test file (the runner sets NODE_TEST_CONTEXT for its children): the runner itself must stay alive to report the failures.
const target = process.env['NODE_TEST_CONTEXT'] === undefined ? null : watchdogTarget(process.env[URI_VARIABLE]);
if (target !== null) {
  startMongoWatchdog(target);
}
