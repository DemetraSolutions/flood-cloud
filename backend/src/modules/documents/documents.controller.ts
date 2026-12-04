import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler, Response } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { sendRevalidated, sendRevalidatedPage } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { umModeOf } from '../sales/sales.um-guard.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import { CSV_BOM, csvHeader } from './documents.csv.ts';
import type { DocumentParams, DocumentsCsvQuery, DocumentsQuery, DocumentsZipQuery } from './documents.schemas.ts';
import type { DocumentsService } from './documents.service.ts';

/** HTTP handlers of the documents routes. */
export interface DocumentsController {
  list: RequestHandler;
  get: RequestHandler;
  xml: RequestHandler;
  zip: RequestHandler;
  csv: RequestHandler;
}

/** The name of the exported CSV: `documents_<date>.csv`. */
export function csvFileName(now: Date): string {
  return `documents_${now.toISOString().slice(0, 10)}.csv`;
}

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/**
 * Translates HTTP into {@link DocumentsService} calls. The list and the detail revalidate with an `ETag`; the XML and the archive are downloads (`Cache-Control: no-store`), the XML telling in `X-Xml-Issues` how many anomalies of each severity the
 * validator found. The CSV is checked before the first byte, then streamed batch by batch through `pipeline`. At most one export (the CSV or the archive, which is built in memory) runs at a time for a user in this process: another is `429 RATE_LIMITED`.
 *
 * @param service The service.
 * @param now Clock in epoch milliseconds, for the names of the files.
 * @param exportTimeoutMs Longest a CSV export may take (tests lower it).
 */
export function createDocumentsController(service: Omit<DocumentsService, 'versioned'>, now: () => number, exportTimeoutMs = EXPORT_TIMEOUT_MS): DocumentsController {
  const running = new Set<string>();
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
      await oneAtATime(res, () => sendCsv(res));
    },
  };

  /** Runs an export unless the same user has one running in this process (`429 RATE_LIMITED`), and frees the place when it ends or fails. */
  async function oneAtATime(res: Response, run: () => Promise<void>): Promise<void> {
    const user = res.locals.auth!.userId.toHexString();
    if (running.has(user)) {
      throw new AppError('RATE_LIMITED');
    }
    running.add(user);
    try {
      await run();
    } finally {
      running.delete(user);
    }
  }

  async function sendCsv(res: Response): Promise<void> {
    const exported = await service.export(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentsCsvQuery>(res, 'query'));
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${csvFileName(new Date(now()))}"`);
    res.setHeader('Cache-Control', 'no-store');
    const lines = async function* (): AsyncGenerator<string> {
      yield `${CSV_BOM}${csvHeader()}`;
      yield* exported.batches();
    };
    try {
      await pipeline(Readable.from(lines()), res, { signal: AbortSignal.timeout(exportTimeoutMs) });
    } catch (error) {
      if (!isClientGone(error)) {
        throw error;
      }
    }
  }
}
