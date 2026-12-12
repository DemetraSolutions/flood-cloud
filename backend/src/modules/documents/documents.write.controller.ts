import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { DocumentParams } from './documents.schemas.ts';
import type { VersionedDocument } from './documents.service.ts';
import type { DocumentsWriteService } from './documents.write.service.ts';
import type { DeleteManyBody, DocumentBody, UpdateDocumentBody } from './documents.write.schemas.ts';

/** HTTP handlers of the writes of the documents written by hand. */
export interface DocumentsWriteController {
  create: RequestHandler;
  replace: RequestHandler;
  remove: RequestHandler;
  resetInvoicing: RequestHandler;
  /** `POST …/documents/delete`, the bulk deletion. */
  removeMany: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const documentIdOf = (res: Response) => inputOf<DocumentParams>(res, 'params').documentId;
/** The version of `If-Match` (the route requires it). */
const expectedOf = (res: Response): string => res.locals.ifMatch as string;

/** Sends a document as the detail shows it, with the tag `If-Match` of the next write carries (the same one `GET` sends). */
function sendDocument(res: Response, written: VersionedDocument, status: number): void {
  res.setHeader('ETag', written.etag);
  sendData(res, written.detail, status);
}

/**
 * Translates HTTP into {@link DocumentsWriteService} calls. The creation answers `201` with a `Location` (`200` when it finds the invoice an earlier attempt of the same request made), the replacement and the reset `200`, the deletion `204`; every answer that carries a document has its `ETag`, so the client can write again without reading first. The
 * user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the writes of the documents.
 */
export function createDocumentsWriteController(service: DocumentsWriteService): DocumentsWriteController {
  return {
    create: async (req: Request, res) => {
      const written = await service.create(principalOf(res), accessOf(res), inputOf<DocumentBody>(res, 'body'), clientContextOf(req, res), idempotencyKeyOf(req));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${written.detail.id}`);
      sendDocument(res, written, written.created ? 201 : 200);
    },
    replace: async (req, res) => {
      sendDocument(res, await service.replace(principalOf(res), accessOf(res), documentIdOf(res), inputOf<UpdateDocumentBody>(res, 'body'), expectedOf(res), clientContextOf(req, res)), 200);
    },
    remove: async (req, res) => {
      await service.remove(principalOf(res), accessOf(res), documentIdOf(res), expectedOf(res), clientContextOf(req, res));
      res.status(204).end();
    },
    removeMany: async (req, res) => {
      sendData(res, await service.removeMany(principalOf(res), accessOf(res), inputOf<DeleteManyBody>(res, 'body').ids, clientContextOf(req, res)));
    },
    resetInvoicing: async (req, res) => {
      sendDocument(res, await service.resetInvoicing(principalOf(res), accessOf(res), documentIdOf(res), expectedOf(res), clientContextOf(req, res)), 200);
    },
  };
}
