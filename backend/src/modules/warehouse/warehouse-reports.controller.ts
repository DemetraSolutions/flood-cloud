import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM } from './warehouse-reports.csv.ts';
import type { MovementLinesFilters, MovementLinesQuery, StockAtDateFilters, StockAtDateQuery, StockFilters, StockQuery } from './warehouse-reports.schemas.ts';
import type { ReportExport, WarehouseReportsService } from './warehouse-reports.service.ts';

/** HTTP handlers of the reports of the warehouse. */
export interface WarehouseReportsController {
  stock: RequestHandler;
  stockSummary: RequestHandler;
  stockCsv: RequestHandler;
  stockAtDate: RequestHandler;
  stockAtDateCsv: RequestHandler;
  movementLines: RequestHandler;
  movementLinesCsv: RequestHandler;
}

/** The name of an exported CSV: `<report>_<date>.csv`. */
export function reportFileName(report: string, now: Date): string {
  return `${report}_${now.toISOString().slice(0, 10)}.csv`;
}

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/**
 * Translates HTTP into {@link WarehouseReportsService} calls. A CSV is checked before the first byte (permission, perimeter, size), then streamed batch by batch through `pipeline`, never held in memory; at most one CSV of the reports runs at a time for a user in this process
 * (another is `429 RATE_LIMITED`) and the whole export is limited to `exportTimeoutMs`. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the reports.
 * @param now Clock in epoch milliseconds, for the name of the exported files.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createWarehouseReportsController(service: WarehouseReportsService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): WarehouseReportsController {
  const running = new Set<string>();

  /** Streams a CSV, one export of the user at a time. */
  const stream = async (res: Response, report: string, prepare: () => Promise<ReportExport>): Promise<void> => {
    const user = res.locals.auth!.userId.toHexString();
    if (running.has(user)) {
      throw new AppError('RATE_LIMITED');
    }
    running.add(user);
    try {
      const exported = await prepare();
      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${reportFileName(report, new Date(now()))}"`);
      res.setHeader('Cache-Control', 'no-store');
      const lines = async function* (): AsyncGenerator<string> {
        yield `${CSV_BOM}${exported.header}`;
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

  return {
    stock: async (_req, res) => {
      const { items, page } = await service.stock(res.locals.auth!, res.locals.groupAccess!, inputOf<StockQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    stockSummary: async (_req, res) => {
      sendData(res, await service.stockSummary(res.locals.auth!, res.locals.groupAccess!, inputOf<StockFilters>(res, 'query')));
    },
    stockCsv: (_req, res) => stream(res, 'warehouse_stock', () => service.stockExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockFilters>(res, 'query'))),
    stockAtDate: async (_req, res) => {
      const { items, page, complete, resetAt } = await service.stockAtDate(res.locals.auth!, res.locals.groupAccess!, inputOf<StockAtDateQuery>(res, 'query'));
      res.status(200).json({ data: items, page: { limit: page.limit, next: page.next }, complete, resetAt: resetAt === null ? null : resetAt.toISOString() });
    },
    stockAtDateCsv: (_req, res) => stream(res, 'warehouse_stock_at_date', () => service.stockAtDateExport(res.locals.auth!, res.locals.groupAccess!, inputOf<StockAtDateFilters>(res, 'query'))),
    movementLines: async (_req, res) => {
      const { items, page } = await service.movementLines(res.locals.auth!, res.locals.groupAccess!, inputOf<MovementLinesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    movementLinesCsv: (_req, res) => stream(res, 'warehouse_movements', () => service.movementLinesExport(res.locals.auth!, res.locals.groupAccess!, inputOf<MovementLinesFilters>(res, 'query'))),
  };
}
