import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { DocumentParams } from './documents.schemas.ts';
import type { DocumentsSendService } from './documents.send.service.ts';
import type { VersionedDocument } from './documents.service.ts';

/** HTTP handlers of the send of the fiscal documents. */
export interface DocumentsSendController {
  resend: RequestHandler;
  manual: RequestHandler;
}

/** Sends a document as the detail shows it, with the tag `If-Match` of the next write carries (the same one `GET` sends). */
function sendDocument(res: Response, written: VersionedDocument): void {
  res.setHeader('ETag', written.etag);
  sendData(res, written.detail, 200);
}

/**
 * Translates HTTP into {@link DocumentsSendService} calls: both answer `200` with the document as the detail shows it and its `ETag`. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the send of the documents.
 */
export function createDocumentsSendController(service: DocumentsSendService): DocumentsSendController {
  const target = (res: Response) => ({ principal: res.locals.auth!, access: res.locals.groupAccess!, id: inputOf<DocumentParams>(res, 'params').documentId, expected: res.locals.ifMatch as string });
  return {
    resend: async (req: Request, res) => {
      const { principal, access, id, expected } = target(res);
      sendDocument(res, await service.resend(principal, access, id, expected, clientContextOf(req, res)));
    },
    manual: async (req, res) => {
      const { principal, access, id, expected } = target(res);
      sendDocument(res, await service.markManual(principal, access, id, expected, clientContextOf(req, res)));
    },
  };
}
