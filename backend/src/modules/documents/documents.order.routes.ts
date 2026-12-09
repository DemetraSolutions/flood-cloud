import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { DocumentsOrderController } from './documents.order.controller.ts';
import { STOCK_LOAD_BODY_LIMIT, stockLoadBody } from './documents.order.schemas.ts';
import { DOCUMENTS_SEGMENT } from './documents.routes.ts';
import { documentParams } from './documents.schemas.ts';

/**
 * The routes of the actions of a supplier order (`doc/Tasks.md` step DOC8a), on `/v1`, both with `documents:write`: `POST .../logista-export` (no body: the file for the supplier, which marks the order as downloaded; a `POST` because it changes the order; the file is small and already compressed, so it has no export limit of its own: the general limit of the user applies) and `POST .../stock-load` (`If-Match` and `Idempotency-Key` required, an optional body; only in a group with the warehouse module, otherwise `403 FEATURE_DISABLED`). A company administrator acts on the orders of his companies, a place administrator on those of his
 * points of sale; the server decides it, never the request. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsOrderRoutes(controller: DocumentsOrderController, idempotency: IdempotencyStore): RouteDefinition[] {
  const one = `/groups/:groupId/${DOCUMENTS_SEGMENT}/:documentId`;
  const auth = { kind: 'user' as const, permission: 'documents:write' as const, group: true as const };
  return [
    defineRoute({ method: 'POST', path: `${one}/logista-export`, auth, compress: false, middleware: [validateParams(documentParams)], handler: controller.logistaExport }),
    defineRoute({
      method: 'POST',
      path: `${one}/stock-load`,
      auth: { ...auth, feature: 'warehouse' as const },
      bodyLimit: STOCK_LOAD_BODY_LIMIT,
      middleware: [validateParams(documentParams), requireContentIfMatch, validateBody(stockLoadBody)],
      handler: idempotent(idempotency, controller.stockLoad),
    }),
  ];
}
