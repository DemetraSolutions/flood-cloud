import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StoreLotsQuery, StoreScanQuery, StoreSerialsQuery } from './store-tracking.schemas.ts';
import type { StoreTrackingService } from './store-tracking.service.ts';

/** HTTP handlers of the lots, serial numbers and scan routes of the server of a point of sale. */
export interface StoreTrackingController {
  lots: RequestHandler;
  serials: RequestHandler;
  scan: RequestHandler;
}

const productIdOf = (res: Response): ObjectId => inputOf<{ productId: ObjectId }>(res, 'params').productId;

/**
 * Translates HTTP into {@link StoreTrackingService} calls. The store principal and the group access come from the locals set by the route builder, never from the request. The lots answer `{ data: [lots], unassigned: [...] }`, as the lots of the backoffice (what belongs to no
 * lot is a sibling of the data, not a lot).
 *
 * @param service The reads of the store.
 */
export function createStoreTrackingController(service: StoreTrackingService): StoreTrackingController {
  return {
    lots: async (_req, res) => {
      const result = await service.lots(res.locals.store!, res.locals.groupAccess!, productIdOf(res), inputOf<StoreLotsQuery>(res, 'query'));
      res.status(200).json({ data: result.lots, unassigned: result.unassigned });
    },
    serials: async (_req, res) => {
      sendData(res, await service.serials(res.locals.store!, res.locals.groupAccess!, productIdOf(res), inputOf<StoreSerialsQuery>(res, 'query')));
    },
    scan: async (_req, res) => {
      sendData(res, await service.scan(res.locals.store!, res.locals.groupAccess!, inputOf<StoreScanQuery>(res, 'query').code));
    },
  };
}
