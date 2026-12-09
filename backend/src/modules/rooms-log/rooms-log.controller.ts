import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler, Response } from 'express';
import { sendPage } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, csvHeader, csvLines } from './rooms-log.csv.ts';
import type { RoomsLogExportQuery, RoomsLogQuery } from './rooms-log.schemas.ts';
import type { RoomsLogService } from './rooms-log.service.ts';

/** HTTP handlers of the rooms log. */
export interface RoomsLogController {
  list: RequestHandler;
  csv: RequestHandler;
}

/**
 * The name of the exported file: `registro-sale-<date>.csv`.
 *
 * @param now The moment of the export.
 */
export function roomsLogFileName(now: Date): string {
  return `registro-sale-${now.toISOString().slice(0, 10)}.csv`;
}

/** `ERR_STREAM_PREMATURE_CLOSE` or `ERR_STREAM_UNABLE_TO_PIPE`: the client went away while the file was being written, or before it was started. */
function isClientGone(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ERR_STREAM_UNABLE_TO_PIPE';
}

/**
 * Translates HTTP into {@link RoomsLogService} calls. The CSV is checked (perimeter, size and the first read of the database) before the first byte, then streamed batch by batch through `pipeline`, which honours the backpressure of the
 * connection and stops reading the database when the client goes away; the source is always closed, also when the client left before the first byte. At most one export runs at a time for a user (in this process): another is `429 RATE_LIMITED`; the whole export is limited to the same time as the other exports.
 *
 * @param service The service.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createRoomsLogController(service: RoomsLogService, now: () => number, exportTimeoutMs = EXPORT_TIMEOUT_MS): RoomsLogController {
  const running = new Set<string>();
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<RoomsLogQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    csv: async (_req, res) => {
      const user = res.locals.auth!.userId.toHexString();
      if (running.has(user)) {
        throw new AppError('RATE_LIMITED');
      }
      running.add(user);
      try {
        await sendCsv(res);
      } finally {
        running.delete(user);
      }
    },
  };

  async function sendCsv(res: Response): Promise<void> {
    const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<RoomsLogExportQuery>(res, 'query'));
    try {
      if (res.destroyed) {
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${roomsLogFileName(new Date(now()))}"`);
      res.setHeader('Cache-Control', 'no-store');
      const lines = async function* (): AsyncGenerator<string> {
        yield `${CSV_BOM}${csvHeader()}`;
        for await (const batch of exported.batches()) {
          yield csvLines(batch);
        }
      };
      try {
        await pipeline(Readable.from(lines()), res, { signal: AbortSignal.timeout(exportTimeoutMs) });
      } catch (error) {
        if (!isClientGone(error)) {
          throw error;
        }
      }
    } finally {
      // Whatever happened (a client that left before the first byte included), the database cursor is closed.
      await exported.close();
    }
  }
}
