import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateQuery } from '../../shared/validation/middleware.ts';
import type { DeferredInvoicesController } from './deferred-invoices.controller.ts';
import { DEFERRED_BODY_LIMIT, FROM_SALES_BODY_LIMIT, candidatesExportQuery, candidatesQuery, deferredInvoicesBody, fromSalesBody } from './deferred-invoices.schemas.ts';

/** The URL segment of the tool under `/groups/{groupId}`. */
export const DEFERRED_INVOICES_SEGMENT = 'deferred-invoices';

/**
 * The routes of the tool of the deferred and summary invoices (`doc/Tasks.md` step DOC12a), on `/v1`: the candidates (`documents:read`) with their CSV and XLSX exports (`documents:read`, the bucket of the exports of the documents per user) and the creation of the invoices (`documents:write`, `Idempotency-Key` required, and `sales:write` too: an invoice is also a sale). A company
 * administrator works on the sources of his companies, a place administrator on those of his points of sale; the server decides it, never the request. The creation has its own rate limit per user on top of the one of the API. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDeferredInvoicesRoutes(controller: DeferredInvoicesController, idempotency: IdempotencyStore, rules: Pick<RateLimitRules, 'deferredInvoicesPerUser' | 'documentsExportPerUser'>): RouteDefinition[] {
  const base = `/groups/:groupId/${DEFERRED_INVOICES_SEGMENT}`;
  const user = { kind: 'user' as const, group: true as const };
  return [
    // The files come first and have a path of their own: `candidates.csv` is never a parameter of another route.
    defineRoute({ method: 'GET', path: `${base}/candidates.csv`, auth: { ...user, permission: 'documents:read' as const }, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(candidatesExportQuery)], handler: controller.candidatesCsv }),
    defineRoute({ method: 'GET', path: `${base}/candidates.xlsx`, auth: { ...user, permission: 'documents:read' as const }, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(candidatesExportQuery)], handler: controller.candidatesXlsx }),
    defineRoute({ method: 'GET', path: `${base}/candidates`, auth: { ...user, permission: 'documents:read' as const }, middleware: [validateQuery(candidatesQuery)], handler: controller.candidates }),
    defineRoute({
      method: 'POST',
      path: base,
      auth: { ...user, permission: 'documents:write' as const },
      bodyLimit: DEFERRED_BODY_LIMIT,
      rateLimit: [rules.deferredInvoicesPerUser],
      middleware: [validateBody(deferredInvoicesBody)],
      handler: idempotent(idempotency, controller.create),
    }),
    // The invoices of a selection of receipts and charges: the server groups them by company and customer and judges each one by the rules of the candidates; the answer says what became of each.
    defineRoute({
      method: 'POST',
      path: `${base}/from-sales`,
      auth: { ...user, permission: 'documents:write' as const },
      bodyLimit: FROM_SALES_BODY_LIMIT,
      rateLimit: [rules.deferredInvoicesPerUser],
      middleware: [validateBody(fromSalesBody)],
      handler: idempotent(idempotency, controller.createFromSales),
    }),
  ];
}
