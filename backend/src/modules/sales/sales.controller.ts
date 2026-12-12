import type { RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { sendRevalidated } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { SALES_EXPORT_COLUMNS } from './sales.csv.ts';
import type { SaleParams, SaleQuery, SalesCsvQuery, SalesQuery, SalesSummaryQuery } from './sales.schemas.ts';
import type { SalesService } from './sales.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the sales routes. */
export interface SalesController {
  list: RequestHandler;
  summary: RequestHandler;
  get: RequestHandler;
  csv: RequestHandler;
  xlsx: RequestHandler;
}

/** The name of the exported file without the extension: `sales_<date>`. */
export function salesExportBaseName(now: Date): string {
  return `sales_${now.toISOString().slice(0, 10)}`;
}

/** The name of the exported CSV: `sales_<date>.csv`. */
export function salesCsvFileName(now: Date): string {
  return `${salesExportBaseName(now)}.csv`;
}

/**
 * Translates HTTP into {@link SalesService} calls. The detail of a sale has a weak `ETag` (the content tag) so the backoffice can revalidate what it shows. The CSV and the XLSX (step DOC9a, the same table in two formats) are checked before the first byte, then streamed batch by batch through `pipeline`; at most one
 * export (CSV or XLSX) runs at a time for a user in this process (another is `429 RATE_LIMITED`), and the whole export is limited to `exportTimeoutMs`.
 *
 * @param service The service of the sales.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createSalesController(service: SalesService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): SalesController {
  const onePerUser = createOnePerUser();
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<SalesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    summary: async (_req, res) => {
      sendData(res, await service.summary(res.locals.auth!, res.locals.groupAccess!, inputOf<SalesSummaryQuery>(res, 'query')));
    },
    get: async (req, res) => {
      sendRevalidated(req, res, await service.get(res.locals.auth!, res.locals.groupAccess!, inputOf<SaleParams>(res, 'params').saleId, inputOf<SaleQuery>(res, 'query').nonFiscal ?? 'exclude'));
    },
    csv: async (_req, res) => {
      await exportAs('csv', res);
    },
    xlsx: async (_req, res) => {
      await exportAs('xlsx', res);
    },
  };

  /** The export in a format: one at a time for a user, the same checks and the same rows for both. */
  async function exportAs(format: ExportFormat, res: Response): Promise<void> {
    await onePerUser(res, async () => {
      const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<SalesCsvQuery>(res, 'query'));
      await sendExport(res, format, salesExportBaseName(new Date(now())), [{ name: 'Vendite', columns: SALES_EXPORT_COLUMNS, batches: () => exported.batches() }], exportTimeoutMs);
    });
  }
}
