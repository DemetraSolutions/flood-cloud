import type { Response } from 'express';
import { STATS_STALL_MS, drained } from '../stats/stats.controller.ts';

/** Interval of the comment that keeps an idle stream alive through the proxies, in milliseconds. */
export const MCP_HEARTBEAT_MS = 15_000;

/** Shortest time between two progress notifications of a stream, in milliseconds. */
export const MCP_PROGRESS_INTERVAL_MS = 1000;

/** Options of {@link createSseSession}. */
export interface SseOptions {
  /** The token of the client the progress notifications refer to. */
  readonly progressToken: string | number;
  /** Interval of the heartbeat, in milliseconds ({@link MCP_HEARTBEAT_MS}; a test shortens it). */
  readonly heartbeatMs?: number;
  /** Time the client may take to read before the stream is cut, in milliseconds ({@link STATS_STALL_MS}; a test shortens it). */
  readonly stallMs?: number;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Called when the stream was cut because the client was not reading (to log it). */
  readonly onStalled: () => void;
}

/** One answer of the server as a stream of server-sent events: opened when the work starts, closed by its final message. */
export interface SseSession {
  /** Whether the headers went out. */
  readonly opened: boolean;
  /** Whether the stream can still be written to: not cut, not closed, and the client still there. */
  readonly alive: boolean;
  /** Sends the headers of the stream and starts the heartbeat. */
  open(): void;
  /**
   * Sends a progress notification when it is worth it: `done` grew since the last one and at least {@link MCP_PROGRESS_INTERVAL_MS} have passed (so it is never more than one a second and never goes back).
   *
   * @param done Units done so far.
   * @param total Units to do, when known to be at least `done`.
   */
  progress(done: number, total: number): Promise<void>;
  /**
   * Sends the final message (the response to the request) and closes the stream. A stream that is no longer alive is just closed.
   *
   * @param message The JSON-RPC response.
   */
  finish(message: object): Promise<void>;
}

/**
 * Builds the stream of one request that answers with server-sent events (`text/event-stream`): `no-store`, never compressed or buffered by the proxy (`X-Accel-Buffering: no`), every event flushed as soon as it is written, a client that is slow to
 * read waited for (and cut after `stallMs` without a drain), a heartbeat comment every 15 seconds, and nothing written once the client left.
 *
 * @param res The response of the request.
 * @param options Progress token, timings, clock and the callback of the stalled client.
 * @returns The session.
 */
export function createSseSession(res: Response, options: SseOptions): SseSession {
  const { progressToken, now, onStalled } = options;
  const heartbeatMs = options.heartbeatMs ?? MCP_HEARTBEAT_MS;
  const stallMs = options.stallMs ?? STATS_STALL_MS;
  let opened = false;
  let closed = false;
  let timer: NodeJS.Timeout | null = null;
  let lastDone = 0;
  let lastAt: number | null = null;
  const alive = (): boolean => opened && !closed && !res.destroyed && !res.writableEnded;
  const stop = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  res.once('close', () => {
    closed = true;
    stop();
  });
  /** Writes a chunk and waits for the client to take it when it is slow; a client that does not read within `stallMs` is cut. */
  const write = async (chunk: string): Promise<void> => {
    if (alive() && !res.write(chunk) && !(await drained(res, stallMs))) {
      onStalled();
      closed = true;
      stop();
      res.destroy();
    }
  };
  const event = (message: object): string => `event: message\ndata: ${JSON.stringify(message)}\n\n`;
  return {
    get opened() {
      return opened;
    },
    get alive() {
      return alive();
    },
    open: () => {
      res.locals.noCompression = true;
      res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      opened = true;
      timer = setInterval(() => {
        if (alive()) {
          res.write(': keepalive\n\n');
        }
      }, heartbeatMs);
      timer.unref();
    },
    progress: async (done, total) => {
      const at = now();
      if (done <= lastDone || (lastAt !== null && at - lastAt < MCP_PROGRESS_INTERVAL_MS)) {
        return;
      }
      lastDone = done;
      lastAt = at;
      await write(event({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: done, ...(total >= done ? { total } : {}) } }));
    },
    finish: async (message) => {
      await write(event(message));
      stop();
      if (alive()) {
        res.end();
      }
      closed = true;
    },
  };
}
