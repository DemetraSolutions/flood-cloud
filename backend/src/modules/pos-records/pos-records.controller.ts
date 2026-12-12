import type { RequestHandler } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { EXPORT_TIMEOUT_MS } from '../diagnostics/diagnostics.controller.ts';
import type { ClosuresCsvQuery, RecordParams, ShiftsExportQuery } from './pos-records.schemas.ts';
import type { PosRecordReads, PosRecordsService } from './pos-records.service.ts';
import { createOnePerUser } from '../../shared/http/download.ts';
import { exportFileName, sendExport } from '../../shared/export/export-table.ts';
import type { ExportFormat } from '../../shared/export/export-table.ts';

/** HTTP handlers of the reads of one kind of record. */
export interface PosRecordReadsController {
  list: RequestHandler;
  get: RequestHandler;
}

/** HTTP handlers of the closures, shifts and work shifts routes. */
export interface PosRecordsController {
  readonly closures: PosRecordReadsController;
  /** The CSV export of the closures. */
  readonly closuresCsv: RequestHandler;
  /** The XLSX export of the closures: the same table as the CSV. */
  readonly closuresXlsx: RequestHandler;
  /** The CSV of the cash shifts. */
  readonly shiftsCsv: RequestHandler;
  /** The CSV of the cash movements of the shifts. */
  readonly shiftMovementsCsv: RequestHandler;
  /** The XLSX of the shifts: a worksheet for the shifts and one for their cash movements. */
  readonly shiftsXlsx: RequestHandler;
  readonly shifts: PosRecordReadsController;
  readonly workshifts: PosRecordReadsController;
}

/** The handlers of one kind. Every answer is sent with the `Cache-Control: no-store` of the `/v1` surface: the closures and shifts hold what a till counted. */
function controllerOf<Query, Row, Detail>(reads: PosRecordReads<Query, Row, Detail>): PosRecordReadsController {
  return {
    list: async (_req, res) => {
      const { items, page } = await reads.list(res.locals.auth!, res.locals.groupAccess!, inputOf<Query>(res, 'query'));
      sendPage(res, items, page);
    },
    get: async (_req, res) => {
      sendData(res, await reads.get(res.locals.auth!, res.locals.groupAccess!, inputOf<RecordParams>(res, 'params').recordId));
    },
  };
}

/** The name of the exported closures without extension: `closures_<date>`. */
export function closuresBaseName(now: Date): string {
  return `closures_${now.toISOString().slice(0, 10)}`;
}

/** The name of the exported CSV: `closures_<date>.csv`. */
export function closuresCsvFileName(now: Date): string {
  return exportFileName(closuresBaseName(now), 'csv');
}

/** The name of the exported shifts without extension, from the period asked for: `distinte-turni-<from>_<to>` (the movements CSV is `movimenti-turni-<from>_<to>`), the dates as the query gave them (`YYYY-MM-DD`). */
export function shiftsBaseName(kind: 'distinte' | 'movimenti', query: { readonly from?: Date | undefined; readonly to?: Date | undefined }): string {
  const day = (at: Date | undefined): string => at?.toISOString().slice(0, 10) ?? 'inizio';
  return `${kind}-turni-${day(query.from)}_${day(query.to)}`;
}

/**
 * Translates HTTP into {@link PosRecordsService} calls. The exports (closures CSV and XLSX, shifts CSV, movements CSV and shifts XLSX) are checked before the first byte, then streamed batch by batch through `pipeline`; at most one export runs at a time for a user in this process
 * (another, in either format, is `429 RATE_LIMITED`), and the whole export is limited to `exportTimeoutMs`.
 *
 * @param service The reads of the closures, shifts and work shifts.
 * @param now Clock in epoch milliseconds, for the name of the file.
 * @param exportTimeoutMs Longest an export may take (tests lower it).
 */
export function createPosRecordsController(service: PosRecordsService, now: () => number = Date.now, exportTimeoutMs = EXPORT_TIMEOUT_MS): PosRecordsController {
  const onePerUser = createOnePerUser();
  const closuresFile =
    (format: ExportFormat): RequestHandler =>
    async (_req, res) => {
      await onePerUser(res, async () => {
        const exported = await service.exportClosures(res.locals.auth!, res.locals.groupAccess!, inputOf<ClosuresCsvQuery>(res, 'query'));
        await sendExport(res, format, closuresBaseName(new Date(now())), [exported.sheet], exportTimeoutMs);
      });
    };
  const shiftsFile =
    (format: ExportFormat, table: 'distinte' | 'movimenti' | 'both'): RequestHandler =>
    async (_req, res) => {
      await onePerUser(res, async () => {
        const query = inputOf<ShiftsExportQuery>(res, 'query');
        const exported = await service.exportShifts(res.locals.auth!, res.locals.groupAccess!, query);
        const sheets = table === 'both' ? [exported.shifts, exported.movements] : [table === 'distinte' ? exported.shifts : exported.movements];
        await sendExport(res, format, shiftsBaseName(table === 'movimenti' ? 'movimenti' : 'distinte', query), sheets, exportTimeoutMs);
      });
    };
  return {
    closuresCsv: closuresFile('csv'),
    closuresXlsx: closuresFile('xlsx'),
    shiftsCsv: shiftsFile('csv', 'distinte'),
    shiftMovementsCsv: shiftsFile('csv', 'movimenti'),
    shiftsXlsx: shiftsFile('xlsx', 'both'),
    closures: controllerOf(service.closures),
    shifts: controllerOf(service.shifts),
    workshifts: controllerOf(service.workshifts),
  };
}
