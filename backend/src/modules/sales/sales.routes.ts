import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { SalesController } from './sales.controller.ts';
import { guardNonFiscalQuery } from './sales.um-guard.ts';
import { saleParams, saleQuery, salesCsvQuery, salesQuery, salesSummaryQuery } from './sales.schemas.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';

/** The URL segment of the sales under `/groups/{groupId}`. */
export const SALES_SEGMENT = 'sales';

/**
 * The sales routes (`doc/Tasks.md` step V1), read only, on every group: the list, the summary (which has to be declared before the detail, so `summary` is not taken for an id) and the detail, all with `sales:read` (the `documents` module of the
 * matrix). The server limits what each role reads: a company administrator the sales of his companies, a place administrator those of his places. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param now Clock in epoch milliseconds (the UM elevation of the session).
 * @param rules The rate limit rules: the CSV export (step DOC9a, `GET /groups/{groupId}/sales.csv` and its twin `sales.xlsx`, same filters as the list, no pagination, at most 20 000 sales) has the bucket of the exports of the documents, per user.
 * @returns The route definitions to mount on `/v1`.
 */
export function createSalesRoutes(controller: SalesController, now: () => number, rules: RateLimitRules): RouteDefinition[] {
  const all = `/groups/:groupId/${SALES_SEGMENT}`;
  const auth = { kind: 'user' as const, permission: 'sales:read' as const, group: true };
  return [
    defineRoute({ method: 'GET', path: all, auth, rateLimit: [rules.computedSortPerUser], middleware: [validateQuery(salesQuery), guardNonFiscalQuery(now, 'refuse')], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}.csv`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(salesCsvQuery), guardNonFiscalQuery(now, 'refuse')], handler: controller.csv }),
    defineRoute({ method: 'GET', path: `${all}.xlsx`, auth, rateLimit: [rules.documentsExportPerUser], middleware: [validateQuery(salesCsvQuery), guardNonFiscalQuery(now, 'refuse')], handler: controller.xlsx }),
    defineRoute({ method: 'GET', path: `${all}/summary`, auth, middleware: [validateQuery(salesSummaryQuery), guardNonFiscalQuery(now, 'refuse')], handler: controller.summary }),
    defineRoute({ method: 'GET', path: `${all}/:saleId`, auth, middleware: [validateParams(saleParams), validateQuery(saleQuery), guardNonFiscalQuery(now, 'ignore')], handler: controller.get }),
  ];
}
