import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { ResetManyBody, SaleParams } from './sales.schemas.ts';
import type { SalesInvoicingService } from './sales.invoicing.service.ts';

/** HTTP handler of the reset of the "invoiced" state of a sale. */
export interface SalesInvoicingController {
  reset: RequestHandler;
  /** `POST …/sales/invoicing-reset`, the bulk reset. */
  resetMany: RequestHandler;
}

/**
 * Translates HTTP into {@link SalesInvoicingService} calls. The answer carries the new strong `ETag` of the sale (the `If-Match` of its next write). The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the reset.
 */
export function createSalesInvoicingController(service: SalesInvoicingService): SalesInvoicingController {
  return {
    reset: async (req, res) => {
      const result = await service.reset(res.locals.auth!, res.locals.groupAccess!, inputOf<SaleParams>(res, 'params').saleId, res.locals.ifMatch as string, clientContextOf(req, res));
      res.setHeader('ETag', entityTag(result.version));
      sendData(res, result);
    },
    resetMany: async (req, res) => {
      sendData(res, await service.resetMany(res.locals.auth!, res.locals.groupAccess!, inputOf<ResetManyBody>(res, 'body').ids, clientContextOf(req, res)));
    },
  };
}
