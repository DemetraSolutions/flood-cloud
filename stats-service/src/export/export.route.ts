import type { StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import type { Config } from '../config.ts';
import { HttpError } from '../http/errors.ts';
import { FileResult, StreamResult } from '../http/router.ts';
import type { Route } from '../http/router.ts';
import { executeQuery, prepareQuery } from '../semantic/execute.ts';
import type { PreparedQuery, QueryResponse } from '../semantic/execute.ts';
import { ProcessBudget } from '../semantic/merge.ts';
import { buildReport } from './build.ts';
import { sendFile } from './file-stream.ts';
import { CSV_CONTENT_TYPE } from './csv.ts';
import { ExportTooLargeError } from './model.ts';
import { ExportSlots, MAX_CONCURRENT_EXPORTS } from './slots.ts';
import type { ReportDocument } from './model.ts';
import { parseExportRequest } from './report.schema.ts';
import type { ExportFormat, ExportRequest } from './report.schema.ts';
import { XLSX_CONTENT_TYPE } from './xlsx/writer.ts';

/** Path of the export. */
export const EXPORT_PATH = '/internal/v1/export';

/** Path of the export answered as a stream with progress. */
export const EXPORT_STREAM_PATH = '/internal/v1/export/stream';

/** The media type of a PDF export. */
export const PDF_CONTENT_TYPE = 'application/pdf';

export { MAX_CONCURRENT_EXPORTS };

/** Writes a report as a file (in a worker thread); it rejects with {@link ExportTooLargeError} when the file would be too large. */
export type Renderer = (format: ExportFormat, doc: ReportDocument, signal: AbortSignal) => Promise<Buffer>;

/** What {@link createExportRoute} needs besides the databases. */
export interface ExportRouteOptions {
  /** Only `queryMaxTimeMs` is read. */
  readonly config: Pick<Config, 'queryMaxTimeMs'>;
  /** Writes the report in the format asked for. */
  readonly render: Renderer;
  /** The memory of the merged groups of the whole process, shared with the query routes (a private one when absent). */
  readonly pool?: ProcessBudget;
  /** The slots of the exports of the process, shared with the other export routes (private ones when absent). */
  readonly slots?: ExportSlots;
  /** Current time in milliseconds (the "generated" line of the report and the clock a relative period is resolved with). */
  readonly now: () => number;
}

const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = { csv: CSV_CONTENT_TYPE, xlsx: XLSX_CONTENT_TYPE, pdf: PDF_CONTENT_TYPE };

/** The refusal of an export whose file would be too large; every other error goes on unchanged. */
function tooLargeAsHeavy(error: unknown): unknown {
  return error instanceof ExportTooLargeError ? new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places') : error;
}

/**
 * The export routes. The queries of the body run exactly as `/query` does (in slices: the group, the places in scope, the modality UM and
 * the language come only from the signed token); the report the body describes is built from the answer and written as CSV, XLSX or PDF.
 * The numbers are always computed here, never taken from the client. At most {@link MAX_CONCURRENT_EXPORTS} exports run at once, both routes together.
 *
 * - `POST /internal/v1/export` answers the file itself.
 * - `POST /internal/v1/export/stream` answers NDJSON like `/query/stream`: `progress` lines while the slices are read, then exactly one last line,
 *   `{"type":"fileStart","contentType"}`, `{"type":"fileChunk","base64"}` lines (at most 1 MB each) and `{"type":"fileEnd","bytes"}`, or `{"type":"error","error":{ code, message }}`. `422`, `404` and `503 BUSY` are plain JSON
 *   answers before the stream starts. The slot of the export is held until the stream ends or the client leaves.
 *
 * @param databases Read-only database accessors.
 * @param options Time limit, writer and clock.
 * @returns The two routes.
 */
export function createExportRoutes(databases: StatsDatabases, options: ExportRouteOptions): Route[] {
  const slots = options.slots ?? new ExportSlots();
  const pool = options.pool ?? new ProcessBudget();
  const reserve = (): (() => void) => slots.reserve();
  const write = async (request: ExportRequest, response: QueryResponse, context: StatsRequestContext, signal: AbortSignal): Promise<Buffer> => {
    signal.throwIfAborted();
    return options.render(request.format, buildReport(request, response, context.lang, options.now), signal);
  };
  return [
    {
      method: 'POST',
      path: EXPORT_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const request = parseExportRequest(body, context.customerData);
        const release = reserve();
        const file = async (): Promise<FileResult> => {
          const response = await executeQuery({ databases, context, request: request.query, maxTimeMs: options.config.queryMaxTimeMs, signal, now: options.now, requestId, pool });
          return new FileResult(CONTENT_TYPES[request.format], await write(request, response, context, signal));
        };
        return file()
          .catch((error: unknown) => {
            throw tooLargeAsHeavy(error);
          })
          .finally(release);
      },
    },
    {
      method: 'POST',
      path: EXPORT_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const request = parseExportRequest(body, context.customerData);
        const release = reserve();
        let prepared: PreparedQuery;
        try {
          prepared = await prepareQuery({ databases, context, request: request.query, maxTimeMs: options.config.queryMaxTimeMs, signal, now: options.now, requestId, pool });
        } catch (error) {
          release();
          throw error;
        }
        return new StreamResult(async (emit, streamSignal) => {
          try {
            const response = await prepared.run((progress) => emit({ type: 'progress', ...progress }));
            const file = await write(request, response, context, signal);
            await sendFile(emit, streamSignal, CONTENT_TYPES[request.format], file);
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
