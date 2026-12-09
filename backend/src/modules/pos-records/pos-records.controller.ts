import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, closuresCsvHeader } from './pos-records.csv.ts';
import type { ClosuresCsvQuery, RecordParams } from './pos-records.schemas.ts';
import type { PosRecordReads, PosRecordsService } from './pos-records.service.ts';

/** HTTP handlers of the reads of one kind of record. */
export interface PosRecordReadsController {
  list: RequestHandler;
  get: RequestHandler;
}

/** HTTP handlers of the closures, shifts and work shifts routes. */
export interface PosRecordsController {
  readonly closures: PosRecordReadsController;
  /** The CSV export of the closures. */
  readonly closuresCsv: RequestHandler;
  readonly shifts: PosRecordReadsController;
  readonly workshifts: PosRecordReadsController;
}

/** The handlers of one kind. Every answer is sent with the `Cache-Control: no-store` of the `/v1` surface: the closures and shifts hold what a till counted. */
function controllerOf<Query, Row, Detail>(reads: PosRecordReads<Query, Row, Detail>): PosRecordReadsController {
  return {
    list: async (_req, res) => {
      const { items, page } = await reads.list(res.locals.auth!, res.locals.groupAccess!, inputOf<Query>(res, 'query'));
      sendPage(res, items, page);
    },
    get: async (_req, res) => {
      sendData(res, await reads.get(res.locals.auth!, res.locals.groupAccess!, inputOf<RecordParams>(res, 'params').recordId));
    },
  };
}

/** The name of the exported CSV: `closures_<date>.csv`. */
export function closuresCsvFileName(now: Date): string {
  return `closures_${now.toISOString().slice(0, 10)}.csv`;
}

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/**
 * Translates HTTP into {@link PosRecordsService} calls. The CSV of the closures is checked before the first byte, then streamed batch by batch through `pipeline`; at most one CSV runs at a time for a user in this process (another is `429 RATE_LIMITED`), and the whole
 * export is limited to `exportTimeoutMs`.
 *
 * @param service The reads of the closures, shifts and work shifts.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createPosRecordsController(service: PosRecordsService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): PosRecordsController {
  const running = new Set<string>();
  const closuresCsv: RequestHandler = async (_req, res) => {
    const user = res.locals.auth!.userId.toHexString();
    if (running.has(user)) {
      throw new AppError('RATE_LIMITED');
    }
    running.add(user);
    try {
      const exported = await service.exportClosures(res.locals.auth!, res.locals.groupAccess!, inputOf<ClosuresCsvQuery>(res, 'query'));
      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${closuresCsvFileName(new Date(now()))}"`);
      res.setHeader('Cache-Control', 'no-store');
      const lines = async function* (): AsyncGenerator<string> {
        yield `${CSV_BOM}${closuresCsvHeader()}`;
        yield* exported.batches();
      };
      try {
        await pipeline(Readable.from(lines()), res, { signal: AbortSignal.timeout(exportTimeoutMs) });
      } catch (error) {
        if (!isClientGone(error)) {
          throw error;
        }
      }
    } finally {
      running.delete(user);
    }
  };
  return { closuresCsv, closures: controllerOf(service.closures), shifts: controllerOf(service.shifts), workshifts: controllerOf(service.workshifts) };
}
