import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import type { DocumentsPreviewController } from './documents.preview.controller.ts';
import { DOCUMENTS_SEGMENT } from './documents.routes.ts';
import { DOCUMENT_BODY_LIMIT, documentBody } from './documents.write.schemas.ts';

/**
 * The calculation preview of a document written by hand (`doc/Tasks.md` step DOC3a): `POST /groups/{groupId}/documents/preview` on `/v1`, with `documents:write`. It writes nothing (no number is consumed), so it needs no idempotency key; it has a rate limit per user because
 * the form asks for one at every change and each reads the products of the lines. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsPreviewRoutes(controller: DocumentsPreviewController, rules: RateLimitRules): RouteDefinition[] {
  return [
    defineRoute({
      method: 'POST',
      path: `/groups/:groupId/${DOCUMENTS_SEGMENT}/preview`,
      auth: { kind: 'user', permission: 'documents:write', group: true },
      rateLimit: [rules.documentsPreviewPerUser],
      bodyLimit: DOCUMENT_BODY_LIMIT,
      middleware: [validateBody(documentBody)],
      handler: controller.preview,
    }),
  ];
}
