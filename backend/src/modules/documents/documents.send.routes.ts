import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateParams } from '../../shared/validation/middleware.ts';
import { DOCUMENTS_SEGMENT } from './documents.routes.ts';
import { documentParams } from './documents.schemas.ts';
import type { DocumentsSendController } from './documents.send.controller.ts';

/**
 * The routes that send a fiscal document again and hand it to the user (`doc/Tasks.md` step DOC4c), on `/v1`, both with `documents:write` and `If-Match` required (the `ETag` of the detail), no body: `POST .../resend` and `POST .../manual`. A company administrator acts on the
 * documents of his companies, a place administrator on those of his points of sale; the server decides it, never the request. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsSendRoutes(controller: DocumentsSendController): RouteDefinition[] {
  const one = `/groups/:groupId/${DOCUMENTS_SEGMENT}/:documentId`;
  const auth = { kind: 'user' as const, permission: 'documents:write' as const, group: true as const };
  return [
    defineRoute({ method: 'POST', path: `${one}/resend`, auth, middleware: [validateParams(documentParams), requireContentIfMatch], handler: controller.resend }),
    defineRoute({ method: 'POST', path: `${one}/manual`, auth, middleware: [validateParams(documentParams), requireContentIfMatch], handler: controller.manual }),
  ];
}
