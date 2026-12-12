import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { DocumentsController } from './documents.controller.ts';
import { documentParams, documentsCsvQuery, documentsQuery, documentsZipQuery } from './documents.schemas.ts';

/** The URL segment of the documents under `/groups/{groupId}`. */
export const DOCUMENTS_SEGMENT = 'documents';

/**
 * The routes of the documents of a group (`doc/Tasks.md` step DOC1), read only, on `/v1`, all with `documents:read`: the list, the CSV and its twin the XLSX, and the ZIP of XML files (declared before the detail, so `documents.csv` is never taken for an id), the XML of one
 * document and the detail. The server limits what each role reads: a company administrator the documents of his companies, a place administrator those of his places. Not open to a store key (the default), and not on `/public/v1`. The CSV, the XLSX and the ZIP
 * have the rate limit of the exports per user; the ZIP is already compressed, so the response is not compressed again.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsRoutes(controller: DocumentsController, rules: RateLimitRules): RouteDefinition[] {
  const all = `/groups/:groupId/${DOCUMENTS_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'documents:read' as const, group: true };
  return [
    defineRoute({ method: 'GET', path: all, auth, rateLimit: [rules.computedSortPerUser], middleware: [validateQuery(documentsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}.csv`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(documentsCsvQuery)], handler: controller.csv }),
    defineRoute({ method: 'GET', path: `${all}.xlsx`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(documentsCsvQuery)], handler: controller.xlsx }),
    defineRoute({ method: 'GET', path: `${all}.zip`, auth, rateLimit: [rules.documentsExportPerUser], compress: false, middleware: [validateQuery(documentsZipQuery)], handler: controller.zip }),
    defineRoute({ method: 'GET', path: `${all}/:documentId/xml`, auth, middleware: [validateParams(documentParams)], handler: controller.xml }),
    defineRoute({ method: 'GET', path: `${all}/:documentId`, auth, middleware: [validateParams(documentParams)], handler: controller.get }),
  ];
}
