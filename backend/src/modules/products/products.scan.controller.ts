import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { ProductScanService } from './products.scan.service.ts';
import type { ScanQuery } from './products.scan.schemas.ts';

/** HTTP handlers of the scan route. */
export interface ProductScanController {
  scan: RequestHandler;
}

/**
 * Translates HTTP into {@link ProductScanService} calls.
 *
 * @param service The service of the scan.
 */
export function createProductScanController(service: ProductScanService): ProductScanController {
  return {
    scan: async (_req, res) => {
      sendData(res, await service.scan(res.locals.auth!, res.locals.groupAccess!, inputOf<ScanQuery>(res, 'query').code));
    },
  };
}
