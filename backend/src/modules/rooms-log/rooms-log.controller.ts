import type { RequestHandler, Response } from 'express';
import { sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { ROOMS_LOG_TABLE_COLUMNS, roomsLogRows } from './rooms-log.csv.ts';
import { exportFileName, sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import type { RoomsLogExportQuery, RoomsLogQuery } from './rooms-log.schemas.ts';
import type { RoomsLogService } from './rooms-log.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the rooms log. */
export interface RoomsLogController {
  list: RequestHandler;
  csv: RequestHandler;
  xlsx: RequestHandler;
}

/**
 * The name of the exported file without the extension: `registro-sale-<date>`.
 *
 * @param now The moment of the export.
 */
export function roomsLogBaseName(now: Date): string {
  return `registro-sale-${now.toISOString().slice(0, 10)}`;
}

/**
 * The name of the exported CSV: `registro-sale-<date>.csv`.
 *
 * @param now The moment of the export.
 */
export function roomsLogFileName(now: Date): string {
  return exportFileName(roomsLogBaseName(now), 'csv');
}

/** `ERR_STREAM_PREMATURE_CLOSE` or `ERR_STREAM_UNABLE_TO_PIPE`: the client went away while the file was being written, or before it was started. */
function isClientGone(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ERR_STREAM_UNABLE_TO_PIPE';
}

/**
 * Translates HTTP into {@link RoomsLogService} calls. The CSV and the XLSX (the same table) are checked (perimeter, size and the first read of the database) before the first byte, then streamed batch by batch, which honours the backpressure of the
 * connection and stops reading the database when the client goes away; the source is always closed, also when the client left before the first byte. At most one export (CSV or XLSX) runs at a time for a user (in this process): another is `429 RATE_LIMITED`; the whole export is limited to the same time as the other exports.
 *
 * @param service The service.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createRoomsLogController(service: RoomsLogService, now: () => number, exportTimeoutMs = EXPORT_TIMEOUT_MS): RoomsLogController {
  const onePerUser = createOnePerUser();
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<RoomsLogQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    csv: (_req, res) => sendRoomsLog(res, 'csv'),
    xlsx: (_req, res) => sendRoomsLog(res, 'xlsx'),
  };

  /** Checks and sends the export in a format, one export of the user at a time. */
  async function sendRoomsLog(res: Response, format: ExportFormat): Promise<void> {
    await onePerUser(res, async () => {
      const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<RoomsLogExportQuery>(res, 'query'));
      try {
        if (res.destroyed) {
          return;
        }
        const sheet = {
          name: 'Registro sale',
          columns: ROOMS_LOG_TABLE_COLUMNS,
          batches: async function* () {
            for await (const batch of exported.batches()) {
              yield roomsLogRows(batch);
            }
          },
        };
        try {
          await sendExport(res, format, roomsLogBaseName(new Date(now())), [sheet], exportTimeoutMs);
        } catch (error) {
          if (!isClientGone(error)) {
            throw error;
          }
        }
      } finally {
        // Whatever happened (a client that left before the first byte included), the database cursor is closed.
        await exported.close();
      }
    });
  }
}
