import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { PosRecordReadsController, PosRecordsController } from './pos-records.controller.ts';
import { closuresCsvQuery, closuresQuery, recordParams, shiftsExportQuery, shiftsQuery, workshiftsQuery } from './pos-records.schemas.ts';
import type { PosRecordsQuery } from './pos-records.schemas.ts';
import type { Schema } from '../../shared/validation/schema.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';

/** The URL segments of the closures, shifts and work shifts under `/groups/{groupId}`. */
export const POS_RECORD_SEGMENTS = Object.freeze({ closures: 'closures', shifts: 'shifts', workshifts: 'workshifts' } as const);

/**
 * The routes of the closures, shifts and work shifts of a group (`doc/Tasks.md` step DOC10a), read only, on every group: a list and a detail for each kind, all with `documents:read` (the Documents module of the matrix, the one of the pages of the legacy menu). The server limits what
 * each role reads (a company administrator the records of his companies, a place administrator those of his places). Not open to a store key: the till writes them through `/store-context`, it reads nothing here.
 *
 * @param controller Handlers.
 * @param rules The rate limit rules: the exports (`closures.csv` and `closures.xlsx`; `shifts.csv` and `shifts/movements.csv`, the cash shifts and their cash movements, and `shifts.xlsx`, both as two worksheets; same filters as the lists, no pagination, at most 20 000 records) have the bucket of the exports of the documents, per user, and one runs at a time for a user whatever the format.
 * @returns The route definitions to mount on `/v1`.
 */
export function createPosRecordsRoutes(controller: PosRecordsController, rules: RateLimitRules): RouteDefinition[] {
  const auth = { kind: 'user' as const, permission: 'documents:read' as const, group: true };
  const kind = (segment: string, query: Schema<PosRecordsQuery, false>, handlers: PosRecordReadsController): RouteDefinition[] => [
    defineRoute({ method: 'GET', path: `/groups/:groupId/${segment}`, auth, rateLimit: [rules.computedSortPerUser], middleware: [validateQuery(query)], handler: handlers.list }),
    defineRoute({ method: 'GET', path: `/groups/:groupId/${segment}/:recordId`, auth, middleware: [validateParams(recordParams)], handler: handlers.get }),
  ];
  return [
    defineRoute({ method: 'GET', path: `/groups/:groupId/${POS_RECORD_SEGMENTS.closures}.csv`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(closuresCsvQuery)], handler: controller.closuresCsv }),
    defineRoute({ method: 'GET', path: `/groups/:groupId/${POS_RECORD_SEGMENTS.closures}.xlsx`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(closuresCsvQuery)], handler: controller.closuresXlsx }),
    defineRoute({ method: 'GET', path: `/groups/:groupId/${POS_RECORD_SEGMENTS.shifts}.csv`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(shiftsExportQuery)], handler: controller.shiftsCsv }),
    defineRoute({ method: 'GET', path: `/groups/:groupId/${POS_RECORD_SEGMENTS.shifts}.xlsx`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(shiftsExportQuery)], handler: controller.shiftsXlsx }),
    defineRoute({ method: 'GET', path: `/groups/:groupId/${POS_RECORD_SEGMENTS.shifts}/movements.csv`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(shiftsExportQuery)], handler: controller.shiftMovementsCsv }),
    ...kind(POS_RECORD_SEGMENTS.closures, closuresQuery, controller.closures),
    ...kind(POS_RECORD_SEGMENTS.shifts, shiftsQuery, controller.shifts),
    ...kind(POS_RECORD_SEGMENTS.workshifts, workshiftsQuery, controller.workshifts),
  ];
}
