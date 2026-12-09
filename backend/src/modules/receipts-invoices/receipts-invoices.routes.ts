import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { ReceiptsInvoicesController } from './receipts-invoices.controller.ts';
import { receiptsInvoicesQuery } from './receipts-invoices.schemas.ts';

/**
 * The routes of the report "receipts and invoices" of a group (`doc/Tasks.md` step DOC11a), read only, with `documents:read` (the Documents module of the matrix): the report of a month as data, and the same as an `.xlsx` file with a worksheet per place. The perimeter of the role is decided by the
 * server (a company administrator reads his companies, a place administrator his places). Not open to a store key. The file has the bucket of the exports of the documents, per user.
 *
 * @param controller Handlers.
 * @param rules The rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createReceiptsInvoicesRoutes(controller: ReceiptsInvoicesController, rules: RateLimitRules): RouteDefinition[] {
  const auth = { kind: 'user' as const, permission: 'documents:read' as const, group: true };
  return [
    defineRoute({ method: 'GET', path: '/groups/:groupId/receipts-invoices.xlsx', auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(receiptsInvoicesQuery)], handler: controller.workbook }),
    defineRoute({ method: 'GET', path: '/groups/:groupId/receipts-invoices', auth, middleware: [validateQuery(receiptsInvoicesQuery)], handler: controller.report }),
  ];
}
