import type { StatsRequestContext } from '../auth/internal-token.ts';
import type { Config } from '../config.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { FileResult, StreamResult } from '../http/router.ts';
import type { Route } from '../http/router.ts';
import { CSV_CONTENT_TYPE } from '../export/csv.ts';
import { PDF_CONTENT_TYPE } from '../export/export.route.ts';
import type { Renderer } from '../export/export.route.ts';
import { FileSender } from '../export/file-stream.ts';
import { ExportTooLargeError, MAX_EXPORT_BYTES } from '../export/model.ts';
import type { ExportFormat } from '../export/report.schema.ts';
import type { ExportSlots } from '../export/slots.ts';
import { XLSX_CONTENT_TYPE } from '../export/xlsx/writer.ts';
import type { ProgressListener, ScopePlace } from '../semantic/execute.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import { countDays } from '../semantic/accounting-day.ts';
import { MAX_PAGE_DAYS, MAX_PAGE_PLACE_DAYS, prepareAdvanced } from './execute.ts';
import type { PreparedAdvanced } from './execute.ts';
import { LongWriter, TOO_LARGE_MESSAGE, buildAdvancedDocument } from './long.ts';
import { parseAdvancedExport, parseAdvancedRequest } from './schema.ts';
import type { AdvancedRequest } from './schema.ts';

/** Path of the advanced report. */
export const ADVANCED_PATH = '/internal/v1/advanced-report';
/** Path of the advanced report answered as a stream with progress. */
export const ADVANCED_STREAM_PATH = '/internal/v1/advanced-report/stream';
/** Path of the export of the advanced report. */
export const ADVANCED_EXPORT_PATH = '/internal/v1/advanced-report/export';
/** Path of the export of the advanced report answered as a stream with progress. */
export const ADVANCED_EXPORT_STREAM_PATH = '/internal/v1/advanced-report/export/stream';

/** Progress units of a read (the first read of an export, then the days): only the ratio of done to total means something. */
const PROGRESS_UNITS = 1000;

/** The share of {@link PROGRESS_UNITS} a progress of the first read stands for. */
const scale = (progress: { done: number; total: number }): number => (progress.total === 0 ? PROGRESS_UNITS : Math.floor((PROGRESS_UNITS * progress.done) / progress.total));

/** What {@link createAdvancedRoutes} needs besides the databases. */
export interface AdvancedRouteOptions {
  /** Only `queryMaxTimeMs` is read. */
  readonly config: Pick<Config, 'queryMaxTimeMs'>;
  /** Current time in milliseconds. */
  readonly now: () => number;
  /** The memory of the merged groups of the whole process. */
  readonly pool: ProcessBudget;
  /** The slots of the exports of the process (shared with the other export routes). */
  readonly slots: ExportSlots;
  /** Writes the report as a file (in a worker thread). */
  readonly render: Renderer;
  /** Most place-days the page asks the days for ({@link MAX_PAGE_PLACE_DAYS} when absent). */
  readonly maxPagePlaceDays?: number | undefined;
  /** Largest file answered whole (`MAX_EXPORT_BYTES` when absent). */
  readonly maxFileBytes?: number | undefined;
  /** Largest file a stream sends (`MAX_STREAM_FILE_BYTES` when absent). */
  readonly maxStreamFileBytes?: number | undefined;
  /** Raw bytes of a chunk of a streamed file (`FILE_CHUNK_BYTES` when absent). */
  readonly fileChunkBytes?: number | undefined;
}

const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = { csv: CSV_CONTENT_TYPE, xlsx: XLSX_CONTENT_TYPE, pdf: PDF_CONTENT_TYPE };

/** The refusal of a file that would be too large; every other error goes on unchanged. */
function tooLargeAsHeavy(error: unknown): unknown {
  return error instanceof ExportTooLargeError ? new HttpError(503, 'STATS_TOO_HEAVY', TOO_LARGE_MESSAGE) : error;
}

/**
 * The routes of the advanced report. The queries are fixed by the route (the body only chooses the period, the places, the filters and what to include): the
 * group, the places in scope, the modality UM and the language come only from the signed token, and the numbers come from the same exact sums as every other statistic.
 *
 * - `POST /internal/v1/advanced-report` answers `{ data: { meta, blocks, logs, omitted } }`.
 * - `POST /internal/v1/advanced-report/stream` answers the same as NDJSON (`progress` lines, then one `result` or `error` line) like `/query/stream`.
 * - `POST /internal/v1/advanced-report/export` and `/export/stream` take `{ format, query }` (`query` is exactly the body of the report; an optional `report` is accepted and
 *   ignored) and answer the file (CSV and XLSX in long format, PDF one section per subject). Answered whole the file is capped at 15 MB; the stream sends it as `fileStart`,
 *   `fileChunk` (at most 1 MiB raw each) and `fileEnd` lines while it is produced, awaiting the client (a slow reader slows the production down), up to `MAX_STREAM_FILE_BYTES`
 *   (200 MiB); a worksheet of an XLSX also holds at most 1 048 575 rows. A file over its cap is refused with `503 STATS_TOO_HEAVY` (the last line of a stream is then the
 *   error line and the client discards what it received). The PDF has no days and keeps its 15 MB and 300 pages caps. The export routes share the slots of the process with the
 *   other exports, and a slot is given back only when the last byte was written or the client left.
 * - The page asks the days for at most 62 days and 62 × 50 place-days (`422 days: tooManyDays` or `tooManyPlaceDays`): a longer report is asked as a file.
 *
 * @param databases Read-only database accessors.
 * @param options Time limit, clock, memory budget, export slots and writer.
 * @returns The four routes.
 */
export function createAdvancedRoutes(databases: StatsDatabases, options: AdvancedRouteOptions): Route[] {
  const prepare = (context: StatsRequestContext, request: AdvancedRequest, signal: AbortSignal, requestId: string): Promise<PreparedAdvanced> =>
    prepareAdvanced({ databases, context, request, maxTimeMs: options.config.queryMaxTimeMs, signal, now: options.now, requestId, pool: options.pool });
  /** The report of the page: the blocks of the days only for a short period (a longer one is asked as a file). */
  const prepareForPage = async (context: StatsRequestContext, request: AdvancedRequest, signal: AbortSignal, requestId: string): Promise<PreparedAdvanced> => {
    const prepared = await prepare(context, request, signal, requestId);
    if (request.days) {
      const length = countDays(prepared.meta.period.from, prepared.meta.period.to);
      if (length > MAX_PAGE_DAYS) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: 'days', issue: 'tooManyDays' }]);
      }
      // the blocks of the days are kept for the answer: their number is bounded (a longer report is asked as a file)
      if (length * prepared.places.length > (options.maxPagePlaceDays ?? MAX_PAGE_PLACE_DAYS)) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: 'days', issue: 'tooManyPlaceDays' }]);
      }
    }
    return prepared;
  };
  /** What an export reads: the report without the days (the lines above the table, the total, the companies, the places), then, for CSV and XLSX with the days, the days place by place. */
  const prepareForFile = async (context: StatsRequestContext, request: AdvancedRequest, format: ExportFormat, signal: AbortSignal, requestId: string): Promise<{ head: PreparedAdvanced; days: PreparedAdvanced | null }> => {
    const head = await prepare(context, { ...request, days: false }, signal, requestId);
    const days = format !== 'pdf' && request.days ? await prepare(context, { ...request, days: true, categories: false, products: false, logs: false }, signal, requestId) : null;
    return { head, days };
  };
  /**
   * Writes the file to the sink as it is produced: CSV and XLSX in long format (the sink gets pieces, the file is never whole in memory), PDF from the answer (one piece).
   * The two reads of an export share one progress: the first part is a thousandth-unit share of the whole.
   */
  const write = async (prepared: { head: PreparedAdvanced; days: PreparedAdvanced | null }, format: ExportFormat, context: StatsRequestContext, signal: AbortSignal, sink: (chunk: Buffer) => Promise<void> | void, onProgress?: ProgressListener): Promise<void> => {
    const { head, days } = prepared;
    const later = days === null ? 0 : days.places.length * PROGRESS_UNITS;
    const answer = await head.run(onProgress === undefined ? undefined : (progress) => onProgress({ done: scale(progress), total: PROGRESS_UNITS + later }));
    signal.throwIfAborted();
    if (format === 'pdf') {
      await sink(await options.render('pdf', buildAdvancedDocument(head, answer, context.lang, options.now), signal));
      return;
    }
    const writer = new LongWriter(format, context.lang, head, options.now, sink);
    try {
      await writer.start(answer.meta);
      await writer.addAnswer(answer);
      if (days !== null) {
        const places = new Map(days.places.map((place) => [place.id, place]));
        await days.run(onProgress === undefined ? undefined : (progress) => onProgress({ done: PROGRESS_UNITS + progress.done, total: PROGRESS_UNITS + progress.total }), async (blocks) => {
          // a place with nothing in the period has no blocks
          if (blocks.length > 0) {
            const place = places.get((blocks[0] as { place: string }).place) as ScopePlace;
            await writer.addDays(days.companyLabel(place.companyId), days.placeLabel(place), blocks);
          }
        });
      }
      signal.throwIfAborted();
      await writer.finish(answer);
    } catch (error) {
      await writer.abort();
      throw error;
    }
  };
  return [
    {
      method: 'POST',
      path: ADVANCED_PATH,
      handler: async ({ context, body, signal, requestId }) => (await prepareForPage(context, parseAdvancedRequest(body, context.customerData), signal, requestId)).run(),
    },
    {
      method: 'POST',
      path: ADVANCED_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const prepared = await prepareForPage(context, parseAdvancedRequest(body, context.customerData), signal, requestId);
        return new StreamResult(async (emit) => {
          const data = await prepared.run((progress) => void emit({ type: 'progress', ...progress }));
          await emit({ type: 'result', data });
        });
      },
    },
    {
      method: 'POST',
      path: ADVANCED_EXPORT_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const { format, request } = parseAdvancedExport(body, context.customerData);
        const release = options.slots.reserve();
        const run = async (): Promise<FileResult> => {
          // a file answered whole keeps the cap of every export (15 MB)
          const parts: Buffer[] = [];
          let total = 0;
          await write(await prepareForFile(context, request, format, signal, requestId), format, context, signal, (chunk) => {
            total += chunk.length;
            if (total > (options.maxFileBytes ?? MAX_EXPORT_BYTES)) {
              throw new ExportTooLargeError();
            }
            parts.push(chunk);
          });
          return new FileResult(CONTENT_TYPES[format], Buffer.concat(parts));
        };
        return run()
          .catch((error: unknown) => {
            throw tooLargeAsHeavy(error);
          })
          .finally(release);
      },
    },
    {
      method: 'POST',
      path: ADVANCED_EXPORT_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const { format, request } = parseAdvancedExport(body, context.customerData);
        const release = options.slots.reserve();
        // what can still be refused with a plain error (a place that is not found) is found before the stream starts
        let ready: Awaited<ReturnType<typeof prepareForFile>>;
        try {
          ready = await prepareForFile(context, request, format, signal, requestId);
        } catch (error) {
          release();
          throw error;
        }
        return new StreamResult(async (emit, streamSignal) => {
          try {
            // the file goes out as it is produced: `fileStart`, `fileChunk` lines, `fileEnd`
            const sender = new FileSender(emit, streamSignal, CONTENT_TYPES[format], options.maxStreamFileBytes, options.fileChunkBytes);
            await write(ready, format, context, signal, (chunk) => sender.write(chunk), (progress) => void emit({ type: 'progress', ...progress }));
            await sender.end();
          } catch (error) {
            throw tooLargeAsHeavy(error);
          } finally {
            release();
          }
        });
      },
    },
  ];
}
