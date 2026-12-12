import type { RequestHandler, Response } from 'express';
import { sendRevalidatedPage } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import type { ExportRow } from '../../shared/export/export-table.ts';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { EXPORT_COLUMNS, exportRows } from './error-documents.csv.ts';
import type { ErrorDocumentsCsvQuery, ErrorDocumentsQuery } from './error-documents.schemas.ts';
import type { ErrorDocumentsService } from './error-documents.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the documents in error. */
export interface ErrorDocumentsController {
  list: RequestHandler;
  csv: RequestHandler;
  xlsx: RequestHandler;
}

/** The name of the exported file without the extension: `error-documents_<date>`. */
export function exportBaseName(now: Date): string {
  return `error-documents_${now.toISOString().slice(0, 10)}`;
}

/** The name of the exported CSV: `error-documents_<date>.csv`. */
export function csvFileName(now: Date): string {
  return `${exportBaseName(now)}.csv`;
}

/**
 * Translates HTTP into {@link ErrorDocumentsService} calls. The CSV and the XLSX (the same table in two formats) are checked (perimeter and size) before the first byte, then streamed batch by batch through `pipeline`, which honours
 * the backpressure of the connection and stops reading the database when the client goes away. At most one export (CSV or XLSX) runs at a time for a user (in this process): another is `429 RATE_LIMITED`;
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
        await sendTable(res, 'csv');
      });
    },
    xlsx: async (_req, res) => {
      await onePerUser(res, async () => {
        await sendTable(res, 'xlsx');
      });
    },
  };

  async function sendTable(res: Response, format: ExportFormat): Promise<void> {
    const exported = await service.export(res.locals.auth!, inputOf<ErrorDocumentsCsvQuery>(res, 'query'));
    const batches = async function* (): AsyncGenerator<ExportRow[]> {
      for await (const batch of exported.batches()) {
        yield exportRows(batch);
      }
    };
    await sendExport(res, format, exportBaseName(new Date(now())), [{ name: 'Documenti in errore', columns: EXPORT_COLUMNS, batches }], exportTimeoutMs);
  }
}
