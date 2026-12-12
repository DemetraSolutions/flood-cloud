import type { RequestHandler, Response } from 'express';
import { sendRevalidated, sendRevalidatedPage } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { umModeOf } from '../sales/sales.um-guard.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';
import { EXPORT_COLUMNS } from './documents.csv.ts';
import type { DocumentParams, DocumentsCsvQuery, DocumentsQuery, DocumentsZipQuery } from './documents.schemas.ts';
import type { DocumentsService } from './documents.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';

/** HTTP handlers of the documents routes. */
export interface DocumentsController {
  list: RequestHandler;
  get: RequestHandler;
  xml: RequestHandler;
  zip: RequestHandler;
  csv: RequestHandler;
  xlsx: RequestHandler;
}

/** The name of the exported file without the extension: `documents_<date>`. */
export function exportBaseName(now: Date): string {
  return `documents_${now.toISOString().slice(0, 10)}`;
}

/** The name of the exported CSV: `documents_<date>.csv`. */
export function csvFileName(now: Date): string {
  return `${exportBaseName(now)}.csv`;
}

/**
 * Translates HTTP into {@link DocumentsService} calls. The list and the detail revalidate with an `ETag`; the XML and the archive are downloads (`Cache-Control: no-store`), the XML telling in `X-Xml-Issues` how many anomalies of each severity the
 * validator found. The CSV and the XLSX (the same table in two formats) are checked before the first byte, then streamed batch by batch through `pipeline`. At most one export (the CSV, the XLSX or the archive, which is built in memory) runs at a time for a user in this process: another is `429 RATE_LIMITED`.
 *
 * @param service The service.
 * @param now Clock in epoch milliseconds, for the names of the files.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createDocumentsController(service: Omit<DocumentsService, 'versioned'>, now: () => number, exportTimeoutMs = EXPORT_TIMEOUT_MS): DocumentsController {
  /** Runs an export unless the same user has one running in this process (`429 RATE_LIMITED`), and frees the place when it ends or fails. */
  const oneAtATime = createOnePerUser();
  return {
    list: async (req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentsQuery>(res, 'query'));
      sendRevalidatedPage(req, res, items, page);
    },
    get: async (req, res) => {
      sendRevalidated(req, res, await service.get(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentParams>(res, 'params').documentId, umModeOf(res, now)));
    },
    xml: async (_req, res) => {
      const file = await service.xml(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentParams>(res, 'params').documentId);
      res.status(200);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      res.setHeader('X-Xml-Issues', `errors=${file.errors};warnings=${file.warnings}`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file.xml);
    },
    zip: async (_req, res) => {
      await oneAtATime(res, async () => {
        const archive = await service.archive(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentsZipQuery>(res, 'query').ids);
        res.status(200);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(archive.zip);
      });
    },
    csv: async (_req, res) => {
      await oneAtATime(res, () => sendTable(res, 'csv'));
    },
    xlsx: async (_req, res) => {
      await oneAtATime(res, () => sendTable(res, 'xlsx'));
    },
  };

  async function sendTable(res: Response, format: ExportFormat): Promise<void> {
    const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentsCsvQuery>(res, 'query'));
    await sendExport(res, format, exportBaseName(new Date(now())), [{ name: 'Documenti', columns: EXPORT_COLUMNS, batches: () => exported.batches() }], exportTimeoutMs);
  }
}
