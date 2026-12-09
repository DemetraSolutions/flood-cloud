import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { DocumentsPreviewService } from './documents.preview.service.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/** HTTP handlers of the calculation preview of a document. */
export interface DocumentsPreviewController {
  preview: RequestHandler;
}

/**
 * Translates HTTP into {@link DocumentsPreviewService} calls: the preview answers `200` (nothing is created) and is never cached.
 *
 * @param service The service.
 */
export function createDocumentsPreviewController(service: DocumentsPreviewService): DocumentsPreviewController {
  return {
    preview: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.preview(res.locals.auth!, res.locals.groupAccess!, inputOf<DocumentBody>(res, 'body')));
    },
  };
}
