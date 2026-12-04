import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { sendFile } from '../export/file-stream.ts';
import { FileResult, StreamResult } from '../http/router.ts';
import type { Route } from '../http/router.ts';
import { CSV_CONTENT_TYPE } from '../export/csv.ts';
import { PDF_CONTENT_TYPE } from '../export/export.route.ts';
import type { ExportRouteOptions } from '../export/export.route.ts';
import { ExportTooLargeError } from '../export/model.ts';
import type { ExportFormat } from '../export/report.schema.ts';
import { ExportSlots, MAX_CONCURRENT_EXPORTS } from '../export/slots.ts';
import { XLSX_CONTENT_TYPE } from '../export/xlsx/writer.ts';
import { ProcessBudget } from '../semantic/merge.ts';
import { buildCompareReport } from './compare.build.ts';
import { executeCompare, prepareCompare } from './compare.execute.ts';
import type { CompareResponse, PreparedCompare } from './compare.execute.ts';
import { parseCompareExportRequest, parseCompareRequest } from './compare.schema.ts';
import type { CompareExportRequest } from './compare.schema.ts';

/** Path of the comparison. */
export const COMPARE_PATH = '/internal/v1/compare';
/** Path of the comparison answered as a stream with progress. */
export const COMPARE_STREAM_PATH = '/internal/v1/compare/stream';
/** Path of the comparison export. */
export const COMPARE_EXPORT_PATH = '/internal/v1/compare/export';
/** Path of the comparison export answered as a stream with progress. */
export const COMPARE_EXPORT_STREAM_PATH = '/internal/v1/compare/export/stream';

const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = { csv: CSV_CONTENT_TYPE, xlsx: XLSX_CONTENT_TYPE, pdf: PDF_CONTENT_TYPE };

/** The refusal of an export whose file would be too large; every other error goes on unchanged. */
function tooLargeAsHeavy(error: unknown): unknown {
  return error instanceof ExportTooLargeError ? new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places') : error;
}

/**
 * The comparison routes. The body names two perimeters, A and B, and the queries both are read with; the group, the cluster, the places in scope (the places of
 * BOTH sides are checked against it), the modality UM and the language come only from the signed token. Side A and then side B are read in slices exactly as a plain
 * query is ({@link prepareCompare}), so every number is the one `/query` gives for that perimeter.
 *
 * - `POST /internal/v1/compare` answers `{ data: { meta: { a, b }, results } }`: for each query the rows over the union of the keys of the two sides, each measure as
 *   `{ a, b, diff, pct }`, the totals likewise.
 * - `POST /internal/v1/compare/stream` answers the same as NDJSON like `/query/stream` (`progress` lines over both sides, then one `result` or `error` line).
 * - `POST /internal/v1/compare/export` and `.../export/stream` write the comparison as CSV, XLSX or PDF (a table per section with the columns A, B, difference and
 *   percent). They share the export slots of the process with the other export routes (`options.slots`), at most {@link MAX_CONCURRENT_EXPORTS} at once in total: a further one is `503 BUSY`.
 *
 * @param databases Read-only database accessors.
 * @param options Time limit, writer, memory pool and clock (the options of the export routes).
 * @returns The four routes.
 */
export function createCompareRoutes(databases: StatsDatabases, options: ExportRouteOptions): Route[] {
  const pool = options.pool ?? new ProcessBudget();
  const maxTimeMs = options.config.queryMaxTimeMs;
  const slots = options.slots ?? new ExportSlots();
  const reserve = (): (() => void) => slots.reserve();
  const write = async (request: CompareExportRequest, response: CompareResponse, lang: string, signal: AbortSignal): Promise<Buffer> => {
    signal.throwIfAborted();
    return options.render(request.format, buildCompareReport(request, response, lang, options.now), signal);
  };
  return [
    {
      method: 'POST',
      path: COMPARE_PATH,
      handler: ({ context, body, signal, requestId }) => executeCompare({ databases, context, request: parseCompareRequest(body, context.customerData), maxTimeMs, signal, now: options.now, requestId, pool }),
    },
    {
      method: 'POST',
      path: COMPARE_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const prepared = await prepareCompare({ databases, context, request: parseCompareRequest(body, context.customerData), maxTimeMs, signal, now: options.now, requestId, pool });
        return new StreamResult(async (emit) => {
          await emit({ type: 'result', data: await prepared.run((progress) => emit({ type: 'progress', ...progress })) });
        });
      },
    },
    {
      method: 'POST',
      path: COMPARE_EXPORT_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const request = parseCompareExportRequest(body, context.customerData);
        const release = reserve();
        const file = async (): Promise<FileResult> => {
          const response = await executeCompare({ databases, context, request, maxTimeMs, signal, now: options.now, requestId, pool });
          return new FileResult(CONTENT_TYPES[request.format], await write(request, response, context.lang, signal));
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
      path: COMPARE_EXPORT_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const request = parseCompareExportRequest(body, context.customerData);
        const release = reserve();
        let prepared: PreparedCompare;
        try {
          prepared = await prepareCompare({ databases, context, request, maxTimeMs, signal, now: options.now, requestId, pool });
        } catch (error) {
          release();
          throw error;
        }
        return new StreamResult(async (emit, streamSignal) => {
          try {
            const response = await prepared.run((progress) => emit({ type: 'progress', ...progress }));
            const file = await write(request, response, context.lang, signal);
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
