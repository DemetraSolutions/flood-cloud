import type { RequestHandler, Response } from 'express';
import type { StatsStreamLine } from './stats-client.ts';
import { STATS_NDJSON_CONTENT_TYPE } from './stats-client.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { sendRevalidated } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StatsExportFormat, StatsExportResource, StatsResource } from './stats-client.ts';
import type { StatsExportBody, StatsQueryBody } from './stats.schemas.ts';
import type { StatsExportContext, StatsQueryContext, StatsService, StatsStreamRelay } from './stats.service.ts';

/** The four handlers of one resource of the statistics service. */
export interface StatsHandlers {
  query: RequestHandler;
  export: RequestHandler;
  /** The streamed query: NDJSON lines, `progress` first, one final `result` or `error`. */
  queryStream: RequestHandler;
  /** The streamed export: NDJSON lines, `progress` first, one final `file` or `error`. */
  exportStream: RequestHandler;
}

/** The two handlers of a resource that has no export: the query and its stream. */
export type StatsReadHandlers = Pick<StatsHandlers, 'query' | 'queryStream'>;

/** HTTP handlers of the statistics routes: the generic query, the advanced report and the comparison, each with its query, export and their streams; the named views, with the query and its stream only. */
export interface StatsController extends StatsHandlers {
  /** The advanced report (`.../stats/advanced-report`). */
  advancedReport: StatsHandlers;
  /** The comparison of two perimeters (`.../stats/compare`). */
  compare: StatsHandlers;
  /** The named views (`.../stats/views`): computed on the server, not exportable. */
  views: StatsReadHandlers;
  /** The guides of the statistics in the language of the user (`GET .../stats/guides`). */
  guides: RequestHandler;
}

/** A calendar date as the statistics service takes it: only what looks like one goes into a file name. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The extension of the file of each format. */
const EXTENSIONS: Readonly<Record<StatsExportFormat, string>> = { csv: 'csv', xlsx: 'xlsx', pdf: 'pdf' };

/** The base of the name of the file of each resource. */
const FILE_BASES: Readonly<Record<StatsExportResource, string>> = { query: 'stats', 'advanced-report': 'advanced-report', compare: 'compare' };

/**
 * The name of the downloaded file: `<base>-<from>_<to>.<ext>` when both dates of the query look like `YYYY-MM-DD`, `<base>.<ext>` otherwise (nothing of the client's text goes into a header unless it matches the pattern). The base is `stats`, `advanced-report` or `compare`.
 *
 * @param query The query of the export.
 * @param format The format of the file.
 * @param resource The resource exported (the generic query by default; a named view has no export).
 * @returns The file name.
 */
export function exportFileName(query: StatsQueryBody, format: StatsExportFormat, resource: StatsExportResource = 'query'): string {
  const { from, to } = query;
  const base = FILE_BASES[resource];
  return typeof from === 'string' && typeof to === 'string' && DATE.test(from) && DATE.test(to) ? `${base}-${from}_${to}.${EXTENSIONS[format]}` : `${base}.${EXTENSIONS[format]}`;
}

/** The form of a line on the wire: an error is its code and message (and the field problems of a validation error), never the `AppError` itself. */
export function wireOf(line: StatsStreamLine): object {
  if (line.type !== 'error') {
    return line;
  }
  const { code, message, details } = line.error;
  return { type: 'error', error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** The longest time a client may take to read what it was sent before its stream is cut: a client that does not read must not hold a slot of the statistics for the 15 minutes a stream may last. */
export const STATS_STALL_MS = 60_000;

/** Waits until a response that refused a write has drained or is gone (`true`), or until `stallMs` have passed without either (`false`). */
export const drained = (res: Response, stallMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const finish = (answer: boolean): void => {
      clearTimeout(timer);
      res.off('drain', taken);
      res.off('close', taken);
      resolve(answer);
    };
    const taken = (): void => finish(true);
    const timer = setTimeout(() => finish(false), stallMs);
    res.once('drain', taken);
    res.once('close', taken);
  });

/** Options of {@link relayTo}. */
export interface StatsRelayOptions {
  /** Headers to add to the ones of a stream. */
  readonly headers?: Record<string, string>;
  /** Time the client may take to read before the stream is cut ({@link STATS_STALL_MS} by default). */
  readonly stallMs?: number;
  /** Called (to log it) when the stream was cut because the client was not reading. */
  readonly onStalled?: () => void;
}

/**
 * Builds the relay of a streamed route (exported for its unit test): the headers go out when the stream opens, and then every line is written (and flushed: the response is not compressed, see the route) as soon as it arrives, waiting for the client to take it when it is slow.
 * The response ends with the stream. A client that left is not written to; one that does not take what it was sent within `stallMs` is cut off, the stream of the service is abandoned and `onStalled` is called.
 */
export function relayTo(res: Response, options: StatsRelayOptions = {}): StatsStreamRelay {
  const { headers = {}, stallMs = STATS_STALL_MS, onStalled } = options;
  return async (lines) => {
    res.status(200).set({ 'Content-Type': STATS_NDJSON_CONTENT_TYPE, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no', ...headers });
    res.flushHeaders();
    for await (const line of lines) {
      if (res.destroyed) {
        break;
      }
      // A result and the lines of a file go out as the bytes the service wrote (checked already), a 24 MB line or a chunk of a file is never serialized again; the other lines are small.
      const wrote = line.type !== 'progress' && line.type !== 'error' ? [res.write(line.raw), res.write('\n')] : [res.write(`${JSON.stringify(wireOf(line))}\n`)];
      if (wrote.includes(false) && !(await drained(res, stallMs))) {
        // The client is not reading: leaving the loop stops the reading of the service (and frees the slots of the caller), and the connection is closed.
        onStalled?.();
        res.destroy();
        return;
      }
    }
    res.end();
  };
}

/**
 * Translates HTTP into {@link StatsService} calls. The call to the statistics service is aborted when the client closes its connection before the answer is sent.
 *
 * @param service The service of the statistics.
 * @param logger Where a stream cut because the client did not read is reported.
 * @param stallMs Time a client may take to read before its stream is cut (a test shortens it).
 */
export function createStatsController(service: StatsService, logger: Logger, stallMs: number = STATS_STALL_MS): StatsController {
  /** An abort signal that fires when the client closes its connection before the answer is sent. */
  const leaving = (res: Parameters<RequestHandler>[1]): AbortSignal => {
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) {
        gone.abort();
      }
    });
    return gone.signal;
  };
  const onStalled = (): void => logger.warn('a statistics stream was cut: the client did not read it', { stallMs });
  /** The context of a call: the signal of the client, the credential of the session and the resource. */
  function contextOf(res: Response, resource: StatsExportResource): StatsExportContext;
  function contextOf(res: Response, resource: StatsResource): StatsQueryContext;
  function contextOf(res: Response, resource: StatsResource): StatsQueryContext {
    return { signal: leaving(res), credential: { kind: 'session', id: res.locals.sessionId! }, umUntil: res.locals.statsUmUntil ?? null, userLabels: 'full', ...(resource === 'query' ? {} : { resource }) };
  }
  /** The handlers of a resource that is read: the same calls, with the resource in the context. */
  const readersOf = (resource: StatsResource): StatsReadHandlers => ({
    query: async (_req, res) => {
      sendData(res, await service.query(res.locals.auth!, res.locals.groupAccess!, inputOf<StatsQueryBody>(res, 'body'), contextOf(res, resource)));
    },
    queryStream: async (_req, res) => {
      await service.queryStream(res.locals.auth!, res.locals.groupAccess!, inputOf<StatsQueryBody>(res, 'body'), contextOf(res, resource), relayTo(res, { stallMs, onStalled }));
    },
  });
  /** The handlers of a resource that has an export too. */
  const handlersOf = (resource: StatsExportResource): StatsHandlers => {
    return {
      ...readersOf(resource),
      export: async (_req, res) => {
        const body = inputOf<StatsExportBody>(res, 'body');
        const file = await service.export(res.locals.auth!, res.locals.groupAccess!, body, contextOf(res, resource));
        res
          .status(200)
          .set({
            'Content-Type': file.contentType,
            'Content-Length': String(file.body.byteLength),
            'Content-Disposition': `attachment; filename="${exportFileName(body.query, body.format, resource)}"`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          })
          .end(file.body);
      },
      exportStream: async (_req, res) => {
        const body = inputOf<StatsExportBody>(res, 'body');
        await service.exportStream(res.locals.auth!, res.locals.groupAccess!, body, contextOf(res, resource), relayTo(res, { headers: { 'Content-Disposition': `attachment; filename="${exportFileName(body.query, body.format, resource)}"` }, stallMs, onStalled }));
      },
    };
  };
  return {
    ...handlersOf('query'),
    advancedReport: handlersOf('advanced-report'),
    compare: handlersOf('compare'),
    views: readersOf('views'),
    guides: async (req, res) => {
      sendRevalidated(req, res, await service.guidesFor(res.locals.auth!, res.locals.groupAccess!, { kind: 'session', id: res.locals.sessionId! }));
    },
  };
}
