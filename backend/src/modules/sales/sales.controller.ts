import type { RequestHandler } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { sendRevalidated } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, salesCsvHeader } from './sales.csv.ts';
import type { SaleParams, SaleQuery, SalesCsvQuery, SalesQuery, SalesSummaryQuery } from './sales.schemas.ts';
import type { SalesService } from './sales.service.ts';
import { CSV_CONTENT_TYPE, createOnePerUser, sendAttachment } from '../../shared/http/download.ts';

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

/**
 * Translates HTTP into {@link SalesService} calls. The detail of a sale has a weak `ETag` (the content tag) so the backoffice can revalidate what it shows. The CSV (step DOC9a) is checked before the first byte, then streamed batch by batch through `pipeline`; at most one
 * CSV runs at a time for a user in this process (another is `429 RATE_LIMITED`), and the whole export is limited to `exportTimeoutMs`.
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
      await onePerUser(res, async () => {
        const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<SalesCsvQuery>(res, 'query'));
        const lines = async function* (): AsyncGenerator<string> {
          yield `${CSV_BOM}${salesCsvHeader()}`;
          yield* exported.batches();
        };
        await sendAttachment(res, { contentType: CSV_CONTENT_TYPE, fileName: salesCsvFileName(new Date(now())) }, lines(), exportTimeoutMs);
      });
    },
  };
}
