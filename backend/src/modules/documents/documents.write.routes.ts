import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import { DOCUMENTS_SEGMENT } from './documents.routes.ts';
import { documentParams } from './documents.schemas.ts';
import type { DocumentsWriteController } from './documents.write.controller.ts';
import { DOCUMENT_BODY_LIMIT, documentBody, updateDocumentBody } from './documents.write.schemas.ts';

/**
 * The write routes of the documents written by hand (`doc/Tasks.md` step DOC3b), on `/v1`, all with `documents:write`: the creation (`Idempotency-Key` required), the replacement and the deletion (`If-Match` required, the `ETag` of the detail) and the reset of the
 * "invoiced" state of a delivery note (`If-Match` required). A company administrator writes on the documents of his companies, a place administrator on those of his points of sale; the server decides it, never the request. Not open to a store key (the default), and not
 * on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsWriteRoutes(controller: DocumentsWriteController, idempotency: IdempotencyStore): RouteDefinition[] {
  const all = `/groups/:groupId/${DOCUMENTS_SEGMENT}`;
  const one = `${all}/:documentId`;
  const auth = { kind: 'user' as const, permission: 'documents:write' as const, group: true as const };
  return [
    defineRoute({ method: 'POST', path: all, auth, bodyLimit: DOCUMENT_BODY_LIMIT, middleware: [validateBody(documentBody)], handler: idempotent(idempotency, controller.create) }),
    defineRoute({ method: 'PUT', path: one, auth, bodyLimit: DOCUMENT_BODY_LIMIT, middleware: [validateParams(documentParams), requireContentIfMatch, validateBody(updateDocumentBody)], handler: controller.replace }),
    defineRoute({ method: 'DELETE', path: one, auth, middleware: [validateParams(documentParams), requireContentIfMatch], handler: controller.remove }),
    defineRoute({ method: 'POST', path: `${one}/invoicing-reset`, auth, middleware: [validateParams(documentParams), requireContentIfMatch], handler: controller.resetInvoicing }),
  ];
}
