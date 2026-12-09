import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { sendRevalidated } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, salesCsvHeader } from './sales.csv.ts';
import type { SaleParams, SaleQuery, SalesCsvQuery, SalesQuery, SalesSummaryQuery } from './sales.schemas.ts';
import type { SalesService } from './sales.service.ts';

/** HTTP handlers of the sales routes. */
export interface SalesController {
  list: RequestHandler;
  summary: RequestHandler;
  get: RequestHandler;
  csv: RequestHandler;
}

/** The name of the exported CSV: `sales_<date>.csv`. */
export function salesCsvFileName(now: Date): string {
  return `sales_${now.toISOString().slice(0, 10)}.csv`;
}

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/**
 * Translates HTTP into {@link SalesService} calls. The detail of a sale has a weak `ETag` (the content tag) so the backoffice can revalidate what it shows. The CSV (step DOC9a) is checked before the first byte, then streamed batch by batch through `pipeline`; at most one
 * CSV runs at a time for a user in this process (another is `429 RATE_LIMITED`), and the whole export is limited to `exportTimeoutMs`.
 *
 * @param service The service of the sales.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createSalesController(service: SalesService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): SalesController {
  const running = new Set<string>();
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
      const user = res.locals.auth!.userId.toHexString();
      if (running.has(user)) {
        throw new AppError('RATE_LIMITED');
      }
      running.add(user);
      try {
        const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<SalesCsvQuery>(res, 'query'));
        res.status(200);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${salesCsvFileName(new Date(now()))}"`);
        res.setHeader('Cache-Control', 'no-store');
        const lines = async function* (): AsyncGenerator<string> {
          yield `${CSV_BOM}${salesCsvHeader()}`;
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
    },
  };
}
