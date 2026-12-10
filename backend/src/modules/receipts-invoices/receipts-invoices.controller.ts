import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { XLSX_CONTENT_TYPE } from '../../shared/xlsx/writer.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import type { ReceiptsInvoicesQuery } from './receipts-invoices.schemas.ts';
import type { ReceiptsInvoicesService } from './receipts-invoices.service.ts';
import { createOnePerUser, sendAttachment } from '../../shared/http/download.ts';

/** HTTP handlers of the report "receipts and invoices". */
export interface ReceiptsInvoicesController {
  readonly report: RequestHandler;
  readonly workbook: RequestHandler;
}

/**
 * Translates HTTP into {@link ReceiptsInvoicesService} calls. The report is answered with the standard envelope (`Cache-Control: no-store` like the whole `/v1` surface: it holds what the tills counted). The workbook is calculated before the first byte, then streamed, and the whole export is limited
 * to `exportTimeoutMs`. Each one reads up to a month of a whole group, so at most one report or workbook is calculated at a time for a user in this process: another, of either kind, is `429 RATE_LIMITED` until the first ends.
 *
 * @param service The report.
 * @param exportTimeoutMs Longest a workbook may take to send (tests lower it).
 */
export function createReceiptsInvoicesController(service: ReceiptsInvoicesService, exportTimeoutMs = EXPORT_TIMEOUT_MS): ReceiptsInvoicesController {
  /** Runs `work` for the caller unless a report or a workbook of the same user is already being calculated. */
  const alone = createOnePerUser();
  return {
    report: (_req, res) =>
      alone(res, async () => {
        sendData(res, await service.report(res.locals.auth!, res.locals.groupAccess!, inputOf<ReceiptsInvoicesQuery>(res, 'query')));
      }),
    workbook: (_req, res) =>
      alone(res, async () => {
        const file = await service.workbook(res.locals.auth!, res.locals.groupAccess!, inputOf<ReceiptsInvoicesQuery>(res, 'query'));
        await sendAttachment(res, { contentType: XLSX_CONTENT_TYPE, fileName: file.fileName }, file.chunks, exportTimeoutMs);
      }),
  };
}
