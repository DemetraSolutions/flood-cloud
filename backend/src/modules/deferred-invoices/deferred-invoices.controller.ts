import type { RequestHandler } from 'express';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { createOnePerUser } from '../../shared/http/download.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CandidatesExportQuery, CandidatesQuery, DeferredInvoicesBody, FromSalesBody } from './deferred-invoices.schemas.ts';
import type { DeferredInvoicesService } from './deferred-invoices.service.ts';

/** HTTP handlers of the tool of the deferred invoices. */
export interface DeferredInvoicesController {
  candidates: RequestHandler;
  /** The candidates as a CSV file. */
  candidatesCsv: RequestHandler;
  /** The candidates as an XLSX workbook. */
  candidatesXlsx: RequestHandler;
  create: RequestHandler;
  /** `POST …/deferred-invoices/from-sales`: the invoices of a selection of receipts and charges. */
  createFromSales: RequestHandler;
}

/** The name of an exported file, without extension: `fatture-differite-<source>_<from>_<to>` (the source is one of three fixed words, the dates come from the validated query). */
export function candidatesFileName(query: CandidatesExportQuery): string {
  return `fatture-differite-${query.source}_${query.from.toISOString().slice(0, 10)}_${query.to.toISOString().slice(0, 10)}`;
}

/**
 * Translates HTTP into {@link DeferredInvoicesService} calls. The candidates answer `200` with the page of groups; the creation answers `200` with the outcome of every group (a partial success is a `200`: the body says which groups were made and which not, as the bulk operations of the
 * API do). The user and the group access come from the locals set by the authentication, never from the request.
 *
 * The file exports are checked (perimeter, size) before the first byte, then streamed; at most one export (CSV or XLSX) runs at a time for a user in this process (another is `429 RATE_LIMITED`) and the whole export is limited to `exportTimeoutMs`.
 *
 * @param service The service.
 * @param exportTimeoutMs Longest a file export may take (tests lower it).
 */
export function createDeferredInvoicesController(service: DeferredInvoicesService, exportTimeoutMs = EXPORT_TIMEOUT_MS): DeferredInvoicesController {
  const onePerUser = createOnePerUser();
  const exportOf =
    (format: ExportFormat): RequestHandler =>
    async (_req, res) => {
      await onePerUser(res, async () => {
        const query = inputOf<CandidatesExportQuery>(res, 'query');
        const exported = await service.exportCandidates(res.locals.auth!, res.locals.groupAccess!, query, format);
        await sendExport(res, format, candidatesFileName(query), exported.sheets, exportTimeoutMs);
      });
    };
  return {
    candidatesCsv: exportOf('csv'),
    candidatesXlsx: exportOf('xlsx'),
    candidates: async (_req, res) => {
      sendData(res, await service.candidates(res.locals.auth!, res.locals.groupAccess!, inputOf<CandidatesQuery>(res, 'query')));
    },
    create: async (req, res) => {
      sendData(res, await service.create(res.locals.auth!, res.locals.groupAccess!, inputOf<DeferredInvoicesBody>(res, 'body'), clientContextOf(req, res), idempotencyKeyOf(req)));
    },
    createFromSales: async (req, res) => {
      sendData(res, await service.createFromSales(res.locals.auth!, res.locals.groupAccess!, inputOf<FromSalesBody>(res, 'body'), clientContextOf(req, res), idempotencyKeyOf(req)));
    },
  };
}
