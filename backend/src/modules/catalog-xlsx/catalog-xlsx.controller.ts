import type { RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { MAX_REPORTED_ERRORS, ImportRefusal } from './catalog-xlsx.errors.ts';
import type { WorkbookFile } from './catalog-xlsx.service.ts';
import type { ExportQuery, ImportQuery } from './catalog-xlsx.schemas.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ReferenceMode } from './catalog-xlsx.export.ts';
import { XLSX_CONTENT_TYPE } from '../../shared/xlsx/writer.ts';
import { createOnePerUser, sendAttachment } from '../../shared/http/download.ts';

/**
 * What the controller needs of the service of a workbook (the catalog, the contacts, the loyalty cards): the empty model, the export and the import, each for the verified caller and group. The import answers with
 * the counts of its domain, which the controller sends as they are.
 */
export interface WorkbookService {
  template(principal: AuthPrincipal, access: GroupAccess): Promise<WorkbookFile>;
  export(principal: AuthPrincipal, access: GroupAccess, mode: ReferenceMode, client: ClientContext): Promise<WorkbookFile>;
  import(principal: AuthPrincipal, access: GroupAccess, file: Buffer, dryRun: boolean, client: ClientContext): Promise<unknown>;
}

/** HTTP handlers of the workbook routes. */
export interface CatalogXlsxController {
  template: RequestHandler;
  export: RequestHandler;
  import: RequestHandler;
}

/** Longest a download may take, from the first byte to the last. */
export const EXPORT_TIMEOUT_MS = 5 * 60_000;

/** Streams a workbook: the headers first, then the bytes as they are made, with backpressure. */
async function sendWorkbook(res: Response, file: WorkbookFile, timeoutMs: number): Promise<void> {
  await sendAttachment(res, { contentType: XLSX_CONTENT_TYPE, fileName: file.fileName }, file.chunks, timeoutMs);
}

/**
 * Translates HTTP into {@link CatalogXlsxService} calls. At most one export runs at a time for a user (in this process): another is `429`. The one import at a time of a group is kept by the service (`409`) and by the gate of the upload. A workbook with problems is
 * answered `422` with the list of the problems (`error.rows`: sheet, row, column, code, message), the count and whether there are more than the ones listed.
 *
 * @param service The service.
 * @param exportTimeoutMs Longest a download may take (tests lower it).
 */
export function createCatalogXlsxController(service: WorkbookService, exportTimeoutMs = EXPORT_TIMEOUT_MS): CatalogXlsxController {
  const onePerUser = createOnePerUser();
  return {
    template: async (_req, res) => {
      await sendWorkbook(res, await service.template(res.locals.auth!, res.locals.groupAccess!), exportTimeoutMs);
    },
    export: async (req, res) => {
      await onePerUser(res, async () => {
        const query = inputOf<ExportQuery>(res, 'query');
        await sendWorkbook(res, await service.export(res.locals.auth!, res.locals.groupAccess!, query.references ?? 'ids', clientContextOf(req, res)), exportTimeoutMs);
      });
    },
    import: async (req, res) => {
      try {
        // The route ran `acceptWorkbook`: there is a file.
        const outcome = await service.import(res.locals.auth!, res.locals.groupAccess!, req.file!.buffer, inputOf<ImportQuery>(res, 'query').dryRun ?? false, clientContextOf(req, res));
        sendData(res, outcome);
      } catch (error) {
        if (!(error instanceof ImportRefusal)) {
          throw error;
        }
        // The envelope of every `422` (`code`, `message`, `details` of `{ field, issue }`, here `Sheet!row!column` and the code of the problem) extended with the full list: `rows`, `errorCount`, `moreErrors`.
        res.status(422).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: error.message,
            details: error.errors.map((row) => ({ field: `${row.sheet}${row.row === null ? '' : `!${String(row.row)}`}${row.column === null ? '' : `!${row.column}`}`, issue: row.code })),
            rows: error.errors,
            errorCount: error.errorCount,
            moreErrors: error.errorCount > Math.min(error.errors.length, MAX_REPORTED_ERRORS),
          },
        });
      }
    },
  };
}
