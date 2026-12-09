import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler, Response } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { XLSX_CONTENT_TYPE } from '../../shared/xlsx/writer.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import type { ReceiptsInvoicesQuery } from './receipts-invoices.schemas.ts';
import type { ReceiptsInvoicesService } from './receipts-invoices.service.ts';

/** HTTP handlers of the report "receipts and invoices". */
export interface ReceiptsInvoicesController {
  readonly report: RequestHandler;
  readonly workbook: RequestHandler;
}

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/**
 * Translates HTTP into {@link ReceiptsInvoicesService} calls. The report is answered with the standard envelope (`Cache-Control: no-store` like the whole `/v1` surface: it holds what the tills counted). The workbook is calculated before the first byte, then streamed, and the whole export is limited
 * to `exportTimeoutMs`. Each one reads up to a month of a whole group, so at most one report or workbook is calculated at a time for a user in this process: another, of either kind, is `429 RATE_LIMITED` until the first ends.
 *
 * @param service The report.
 * @param exportTimeoutMs Longest a workbook may take to send (tests lower it).
 */
export function createReceiptsInvoicesController(service: ReceiptsInvoicesService, exportTimeoutMs = EXPORT_TIMEOUT_MS): ReceiptsInvoicesController {
  const running = new Set<string>();
  /** Runs `work` for the caller unless a report or a workbook of the same user is already being calculated. */
  const alone = async (res: Response, work: () => Promise<void>): Promise<void> => {
    const user = res.locals.auth!.userId.toHexString();
    if (running.has(user)) {
      throw new AppError('RATE_LIMITED');
    }
    running.add(user);
    try {
      await work();
    } finally {
      running.delete(user);
    }
  };
  return {
    report: (_req, res) =>
      alone(res, async () => {
        sendData(res, await service.report(res.locals.auth!, res.locals.groupAccess!, inputOf<ReceiptsInvoicesQuery>(res, 'query')));
      }),
    workbook: (_req, res) =>
      alone(res, async () => {
        const file = await service.workbook(res.locals.auth!, res.locals.groupAccess!, inputOf<ReceiptsInvoicesQuery>(res, 'query'));
        res.status(200);
        res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
        res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
        res.setHeader('Cache-Control', 'no-store');
        try {
          await pipeline(Readable.from(file.chunks), res, { signal: AbortSignal.timeout(exportTimeoutMs) });
        } catch (error) {
          if (!isClientGone(error)) {
            throw error;
          }
        }
      }),
  };
}
