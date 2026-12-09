import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PassiveCreateBody, PassiveParams, PassiveUpdateBody } from './documents.passive.schemas.ts';
import type { DocumentParams } from './documents.schemas.ts';
import type { DocumentsPassiveService, UploadedFile } from './documents.passive.service.ts';
import type { VersionedDocument } from './documents.service.ts';

/** HTTP handlers of the passive invoices. */
export interface DocumentsPassiveController {
  preview: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
  remove: RequestHandler;
  file: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const documentIdOf = (res: Response) => inputOf<PassiveParams>(res, 'params').documentId;
/** The version of `If-Match` (the route requires it). */
const expectedOf = (res: Response): string => res.locals.ifMatch as string;

/** The file of the upload (the middleware of the upload refused a request without one). */
const uploadOf = (req: Request): UploadedFile => ({ name: req.file!.originalname, bytes: req.file!.buffer });

/** Sends a document as the detail shows it, with the tag `If-Match` of the next write carries. */
function sendDocument(res: Response, written: VersionedDocument, status: number): void {
  res.setHeader('ETag', written.etag);
  sendData(res, written.detail, status);
}

/**
 * Translates HTTP into {@link DocumentsPassiveService} calls. The preview answers `200`, the creation `201` with a `Location` and the `ETag`, the edit `200`, the deletion `204`; the download sends the file as it was uploaded, never inline (`attachment`), with a name built by the server
 * (the one the client sent is never echoed), the type of its kind, `nosniff` and no cache. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the passive invoices.
 */
export function createDocumentsPassiveController(service: DocumentsPassiveService): DocumentsPassiveController {
  return {
    preview: async (req, res) => {
      sendData(res, await service.preview(principalOf(res), accessOf(res), uploadOf(req)));
    },
    create: async (req, res) => {
      const written = await service.create(principalOf(res), accessOf(res), uploadOf(req), inputOf<PassiveCreateBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/passive\/?$/, '')}/${written.detail.id}`);
      sendDocument(res, written, 201);
    },
    update: async (req, res) => {
      sendDocument(res, await service.update(principalOf(res), accessOf(res), documentIdOf(res), inputOf<PassiveUpdateBody>(res, 'body'), expectedOf(res), clientContextOf(req, res)), 200);
    },
    remove: async (req, res) => {
      await service.remove(principalOf(res), accessOf(res), documentIdOf(res), expectedOf(res), clientContextOf(req, res));
      res.status(204).end();
    },
    file: async (_req, res) => {
      const found = await service.file(principalOf(res), accessOf(res), inputOf<DocumentParams>(res, 'params').documentId);
      const signed = found.kind === 'p7m';
      res.status(200);
      res.setHeader('Content-Type', signed ? 'application/pkcs7-mime' : 'application/xml');
      res.setHeader('Content-Disposition', `attachment; filename="passive-invoice-${found.documentId.toHexString()}.${signed ? 'xml.p7m' : 'xml'}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(found.content);
    },
  };
}
