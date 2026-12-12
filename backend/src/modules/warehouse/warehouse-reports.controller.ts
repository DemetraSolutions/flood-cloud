import type { RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { exportFileName, sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import type { MovementLinesFilters, MovementLinesQuery, StockAtDateFilters, StockAtDateQuery, StockFilters, StockQuery } from './warehouse-reports.schemas.ts';
import type { ReportExport, WarehouseReportsService } from './warehouse-reports.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the reports of the warehouse. */
export interface WarehouseReportsController {
  stock: RequestHandler;
  stockSummary: RequestHandler;
  stockCsv: RequestHandler;
  stockXlsx: RequestHandler;
  stockAtDate: RequestHandler;
  stockAtDateCsv: RequestHandler;
  stockAtDateXlsx: RequestHandler;
  movementLines: RequestHandler;
  movementLinesCsv: RequestHandler;
  movementLinesXlsx: RequestHandler;
}

/** The name of an export without the extension: `<report>_<date>`. */
export function reportBaseName(report: string, now: Date): string {
  return `${report}_${now.toISOString().slice(0, 10)}`;
}

/** The name of an exported CSV: `<report>_<date>.csv`. */
export function reportFileName(report: string, now: Date): string {
  return exportFileName(reportBaseName(report, now), 'csv');
}

/**
 * Translates HTTP into {@link WarehouseReportsService} calls. A CSV or XLSX is checked before the first byte (permission, perimeter, size), then streamed batch by batch (CSV and XLSX from the same table), never held in memory; at most one export of the reports (CSV or XLSX) runs at a time for a user in this process
 * (another, in either format, is `429 RATE_LIMITED`) and the whole export is limited to `exportTimeoutMs`. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the reports.
 * @param now Clock in epoch milliseconds, for the name of the exported files.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createWarehouseReportsController(service: WarehouseReportsService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): WarehouseReportsController {
  const onePerUser = createOnePerUser();

  /** Streams an export in a format, one export of the user at a time. */
  const stream = async (res: Response, format: ExportFormat, report: string, prepare: () => Promise<ReportExport>): Promise<void> => {
    await onePerUser(res, async () => {
      const exported = await prepare();
      await sendExport(res, format, reportBaseName(report, new Date(now())), [exported.sheet], exportTimeoutMs);
    });
  };

  return {
    stock: async (_req, res) => {
      const { items, page } = await service.stock(res.locals.auth!, res.locals.groupAccess!, inputOf<StockQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    stockSummary: async (_req, res) => {
      sendData(res, await service.stockSummary(res.locals.auth!, res.locals.groupAccess!, inputOf<StockFilters>(res, 'query')));
    },
    stockCsv: (_req, res) => stream(res, 'csv', 'warehouse_stock', () => service.stockExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockFilters>(res, 'query'))),
    stockXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_stock', () => service.stockExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockFilters>(res, 'query'))),
    stockAtDate: async (_req, res) => {
      const { items, page, complete, resetAt } = await service.stockAtDate(res.locals.auth!, res.locals.groupAccess!, inputOf<StockAtDateQuery>(res, 'query'));
      res.status(200).json({ data: items, page: { limit: page.limit, next: page.next }, complete, resetAt: resetAt === null ? null : resetAt.toISOString() });
    },
    stockAtDateCsv: (_req, res) => stream(res, 'csv', 'warehouse_stock_at_date', () => service.stockAtDateExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockAtDateFilters>(res, 'query'))),
    stockAtDateXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_stock_at_date', () => service.stockAtDateExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockAtDateFilters>(res, 'query'))),
    movementLines: async (_req, res) => {
      const { items, page } = await service.movementLines(res.locals.auth!, res.locals.groupAccess!, inputOf<MovementLinesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    movementLinesCsv: (_req, res) => stream(res, 'csv', 'warehouse_movements', () => service.movementLinesExport(res.locals.auth!, res.locals.groupAccess!, inputOf<MovementLinesFilters>(res, 'query'))),
    movementLinesXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_movements', () => service.movementLinesExport(res.locals.auth!, res.locals.groupAccess!, inputOf<MovementLinesFilters>(res, 'query'))),
  };
}
