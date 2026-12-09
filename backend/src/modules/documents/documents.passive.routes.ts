import express from 'express';
import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireContentIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { DocumentsPassiveController } from './documents.passive.controller.ts';
import { PASSIVE_BODY_LIMIT, passiveCreateBody, passiveParams, passiveUpdateBody } from './documents.passive.schemas.ts';
import { acceptPassive, passiveUpload } from './documents.passive.upload.ts';
import { DOCUMENTS_SEGMENT } from './documents.routes.ts';
import { documentParams } from './documents.schemas.ts';

/**
 * The routes of the passive invoices (`doc/Tasks.md` step DOC6), on `/v1`: the preview and the creation (a `multipart/form-data` upload of one `.xml` or `.xml.p7m` file; the creation also needs `Idempotency-Key`), the edit of the matches and the deletion (`If-Match` required, the `ETag` of the
 * detail) and the download of the original file. All need `documents:write`, except the download (`documents:read`); the server limits what each role reaches (a company administrator the documents of his companies, a place administrator those of his points of sale). Not open to a store key
 * (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDocumentsPassiveRoutes(controller: DocumentsPassiveController, idempotency: IdempotencyStore): RouteDefinition[] {
  const all = `/groups/:groupId/${DOCUMENTS_SEGMENT}`;
  const passive = `${all}/passive`;
  const write = { kind: 'user' as const, permission: 'documents:write' as const, group: true as const };
  const read = { kind: 'user' as const, permission: 'documents:read' as const, group: true as const };
  const previewUpload = express.Router();
  previewUpload.use(passiveUpload({ withData: false }), acceptPassive(false));
  const createUpload = express.Router();
  createUpload.use(passiveUpload({ withData: true }), acceptPassive(true));
  return [
    defineRoute({ method: 'POST', path: `${passive}/preview`, auth: write, multipart: previewUpload, handler: controller.preview }),
    defineRoute({ method: 'POST', path: passive, auth: write, multipart: createUpload, middleware: [validateBody(passiveCreateBody)], handler: idempotent(idempotency, controller.create) }),
    defineRoute({ method: 'PUT', path: `${passive}/:documentId`, auth: write, bodyLimit: PASSIVE_BODY_LIMIT, middleware: [validateParams(passiveParams), requireContentIfMatch, validateBody(passiveUpdateBody)], handler: controller.update }),
    defineRoute({ method: 'DELETE', path: `${passive}/:documentId`, auth: write, middleware: [validateParams(passiveParams), requireContentIfMatch], handler: controller.remove }),
    defineRoute({ method: 'GET', path: `${all}/:documentId/file`, auth: read, middleware: [validateParams(documentParams)], handler: controller.file }),
  ];
}
