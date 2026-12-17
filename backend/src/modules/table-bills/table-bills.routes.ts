import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import type { TableBillsController } from './table-bills.controller.ts';
import { billBody } from './table-bills.schemas.ts';

/**
 * The route that reads the bill of a table on `/partner/v1`: `POST /table-codes/bill` with `{ code }` (never in the path or the query, so it is in no URL), for an integrator that may read the bills (`tableBills:read`). It is a `POST` only to keep the code out of the URL: it changes nothing.
 * The answer is `no-store`.
 *
 * @param controller Handlers.
 * @param readLimit The rate limit of the reads of one integrator (shared with the reads of payments).
 * @returns The route definition to mount on `/partner/v1`.
 */
export function createPartnerTableBillsRoutes(controller: TableBillsController, readLimit: RateLimitRule): RouteDefinition[] {
  return [defineRoute({ method: 'POST', path: '/table-codes/bill', auth: { kind: 'integrator', permission: 'tableBills:read', readOnly: true }, bodyLimit: '1kb', rateLimit: [readLimit], middleware: [validateBody(billBody)], handler: controller.read })];
}
