import type { RequestHandler, Response } from 'express';
import { sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { createOnePerUser } from '../../shared/http/download.ts';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import type { LotsExpiringFilters, LotsExpiringQuery, LotsStockFilters, LotsStockQuery, SerialsFilters, SerialsQuery, TraceabilityFilters, TraceabilityQuery } from './warehouse-lot-reports.schemas.ts';
import type { LotReportsService } from './warehouse-lot-reports.service.ts';
import type { ReportExport } from './warehouse-reports.service.ts';
import { reportBaseName } from './warehouse-reports.controller.ts';

/** HTTP handlers of the reports by lot and by serial number. */
export interface LotReportsController {
  lotsStock: RequestHandler;
  lotsStockCsv: RequestHandler;
  lotsStockXlsx: RequestHandler;
  lotsExpiring: RequestHandler;
  lotsExpiringCsv: RequestHandler;
  lotsExpiringXlsx: RequestHandler;
  serials: RequestHandler;
  serialsCsv: RequestHandler;
  serialsXlsx: RequestHandler;
  traceability: RequestHandler;
  traceabilityCsv: RequestHandler;
  traceabilityXlsx: RequestHandler;
}

/**
 * Translates HTTP into {@link LotReportsService} calls. An export is checked before the first byte (permission, perimeter, size), then streamed (CSV and XLSX from the same table); one export of the user at a time (another is `429 RATE_LIMITED`) and the whole export is limited to `exportTimeoutMs`.
 * The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the reports.
 * @param now Clock in epoch milliseconds, for the name of the exported files.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createLotReportsController(service: LotReportsService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): LotReportsController {
  const onePerUser = createOnePerUser();

  const stream = async (res: Response, format: ExportFormat, report: string, prepare: () => Promise<ReportExport>): Promise<void> => {
    await onePerUser(res, async () => {
      const exported = await prepare();
      await sendExport(res, format, reportBaseName(report, new Date(now())), [exported.sheet], exportTimeoutMs);
    });
  };

  return {
    lotsStock: async (_req, res) => {
      const { items, page } = await service.lotsStock(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsStockQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    lotsStockCsv: (_req, res) => stream(res, 'csv', 'warehouse_lots_stock', () => service.lotsStockExport(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsStockFilters>(res, 'query'))),
    lotsStockXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_lots_stock', () => service.lotsStockExport(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsStockFilters>(res, 'query'))),
    lotsExpiring: async (_req, res) => {
      const { items, page } = await service.lotsExpiring(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsExpiringQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    lotsExpiringCsv: (_req, res) => stream(res, 'csv', 'warehouse_lots_expiring', () => service.lotsExpiringExport(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsExpiringFilters>(res, 'query'))),
    lotsExpiringXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_lots_expiring', () => service.lotsExpiringExport(res.locals.auth!, res.locals.groupAccess!, inputOf<LotsExpiringFilters>(res, 'query'))),
    serials: async (_req, res) => {
      const { items, page } = await service.serials(res.locals.auth!, res.locals.groupAccess!, inputOf<SerialsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    serialsCsv: (_req, res) => stream(res, 'csv', 'warehouse_serials', () => service.serialsExport(res.locals.auth!, res.locals.groupAccess!, inputOf<SerialsFilters>(res, 'query'))),
    serialsXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_serials', () => service.serialsExport(res.locals.auth!, res.locals.groupAccess!, inputOf<SerialsFilters>(res, 'query'))),
    traceability: async (_req, res) => {
      const { items, page } = await service.traceability(res.locals.auth!, res.locals.groupAccess!, inputOf<TraceabilityQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    traceabilityCsv: (_req, res) => stream(res, 'csv', 'warehouse_traceability', () => service.traceabilityExport(res.locals.auth!, res.locals.groupAccess!, inputOf<TraceabilityFilters>(res, 'query'))),
    traceabilityXlsx: (_req, res) => stream(res, 'xlsx', 'warehouse_traceability', () => service.traceabilityExport(res.locals.auth!, res.locals.groupAccess!, inputOf<TraceabilityFilters>(res, 'query'))),
  };
}
