import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams } from '../../shared/validation/middleware.ts';
import type { SalesInvoicingController } from './sales.invoicing.controller.ts';
import { SALES_SEGMENT } from './sales.routes.ts';
import { saleParams } from './sales.schemas.ts';

/**
 * The route of the reset of the "invoiced" state of a receipt or of a charge (`doc/Tasks.md` step DOC9a, decision 12 of step DOC): `POST /groups/{groupId}/sales/{saleId}/invoicing-reset`, with `documents:write` (the permission of the documents: the reset is the way out of a mistake
 * of a summary invoice, as the one of the delivery notes) and `If-Match` required (the strong `ETag`, which is the `version` of the row and of the detail of the sale). A company administrator resets the sales of his companies, a place administrator those of his points of
 * sale; the server decides it, never the request. Not open to a store key (the default), and not on `/public/v1`. A sale is never deleted from here, whatever it is.
 *
 * @param controller Handler.
 * @returns The route definitions to mount on `/v1`.
 */
export function createSalesInvoicingRoutes(controller: SalesInvoicingController): RouteDefinition[] {
  const auth = { kind: 'user' as const, permission: 'documents:write' as const, group: true as const };
  return [defineRoute({ method: 'POST', path: `/groups/:groupId/${SALES_SEGMENT}/:saleId/invoicing-reset`, auth, middleware: [validateParams(saleParams), requireIfMatch], handler: controller.reset })];
}
