import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { XLSX_CONTENT_TYPE } from '../../shared/xlsx/writer.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StockLoadBody } from './documents.order.schemas.ts';
import type { DocumentsOrderService } from './documents.order.service.ts';
import type { DocumentParams } from './documents.schemas.ts';

/** HTTP handlers of the actions of a supplier order. */
export interface DocumentsOrderController {
  logistaExport: RequestHandler;
  stockLoad: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const documentIdOf = (res: Response) => inputOf<DocumentParams>(res, 'params').documentId;

/**
 * Translates HTTP into {@link DocumentsOrderService} calls. The export answers the `.xlsx` file as a download (`Cache-Control: no-store`) with the `ETag` the order has now and, when some lines have no code, `X-Skipped-Lines` with their positions (from 1, comma separated);
 * the load answers `200` with the order as the detail shows it and its `ETag`. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the actions of a supplier order.
 */
export function createDocumentsOrderController(service: DocumentsOrderService): DocumentsOrderController {
  return {
    logistaExport: async (req: Request, res) => {
      const exported = await service.logistaExport(principalOf(res), accessOf(res), documentIdOf(res), clientContextOf(req, res));
      res.status(200);
      res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('ETag', exported.etag);
      if (exported.skipped.length > 0) {
        res.setHeader('X-Skipped-Lines', exported.skipped.join(','));
      }
      res.send(exported.file);
    },
    stockLoad: async (req, res) => {
      const loaded = await service.stockLoad(principalOf(res), accessOf(res), documentIdOf(res), inputOf<StockLoadBody>(res, 'body'), res.locals.ifMatch as string, clientContextOf(req, res));
      res.setHeader('ETag', loaded.etag);
      sendData(res, loaded.detail, 200);
    },
  };
}
