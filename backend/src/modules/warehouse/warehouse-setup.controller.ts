import type { RequestHandler } from 'express';
import { sendRevalidated } from '../../shared/http/etag.ts';
import type { WarehouseSetupService } from './warehouse-setup.service.ts';

/** HTTP handler of the setup of the warehouse. */
export interface WarehouseSetupController {
  get: RequestHandler;
}

/**
 * Translates HTTP into {@link WarehouseSetupService} calls; the answer has an `ETag` and revalidates with `304`.
 *
 * @param service The service of the setup.
 */
export function createWarehouseSetupController(service: WarehouseSetupService): WarehouseSetupController {
  return {
    get: async (req, res) => {
      sendRevalidated(req, res, await service.setup(res.locals.auth!, res.locals.groupAccess!));
    },
  };
}
