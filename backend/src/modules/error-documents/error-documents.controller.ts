import type { RequestHandler, Response } from 'express';
import { sendRevalidatedPage } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, csvHeader, csvLines } from './error-documents.csv.ts';
import type { ErrorDocumentsCsvQuery, ErrorDocumentsQuery } from './error-documents.schemas.ts';
import type { ErrorDocumentsService } from './error-documents.service.ts';
import { CSV_CONTENT_TYPE, createOnePerUser, sendAttachment } from '../../shared/http/download.ts';

/** HTTP handlers of the documents in error. */
export interface ErrorDocumentsController {
  list: RequestHandler;
  csv: RequestHandler;
}

/** The name of the exported file: `error-documents_<date>.csv`. */
export function csvFileName(now: Date): string {
  return `error-documents_${now.toISOString().slice(0, 10)}.csv`;
}

/**
 * Translates HTTP into {@link ErrorDocumentsService} calls. The CSV is checked (perimeter and size) before the first byte, then streamed batch by batch through `pipeline`, which honours
 * the backpressure of the connection and stops reading the database when the client goes away. At most one export runs at a time for a user (in this process): another is `429 RATE_LIMITED`;
 * the whole export is limited to the same time as the diagnostics one.
 *
 * @param service The service.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createErrorDocumentsController(service: ErrorDocumentsService, now: () => number, exportTimeoutMs = EXPORT_TIMEOUT_MS): ErrorDocumentsController {
  const onePerUser = createOnePerUser();
  return {
    list: async (req, res) => {
      const { items, page } = await service.list(res.locals.auth!, inputOf<ErrorDocumentsQuery>(res, 'query'));
      sendRevalidatedPage(req, res, items, page);
    },
    csv: async (_req, res) => {
      await onePerUser(res, async () => {
        await sendCsv(res);
      });
    },
  };

  async function sendCsv(res: Response): Promise<void> {
    const exported = await service.export(res.locals.auth!, inputOf<ErrorDocumentsCsvQuery>(res, 'query'));
    const lines = async function* (): AsyncGenerator<string> {
      yield `${CSV_BOM}${csvHeader()}`;
      for await (const batch of exported.batches()) {
        yield csvLines(batch);
      }
    };
    await sendAttachment(res, { contentType: CSV_CONTENT_TYPE, fileName: csvFileName(new Date(now())) }, lines(), exportTimeoutMs);
  }
}
