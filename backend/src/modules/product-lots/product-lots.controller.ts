import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CreateLotBody, PatchLotBody } from './product-lots.schemas.ts';
import type { LotResult, ProductLotsService } from './product-lots.service.ts';

/** HTTP handlers of the lot routes. */
export interface ProductLotsController {
  list: RequestHandler;
  serials: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
  remove: RequestHandler;
}

const productIdOf = (res: Response): ObjectId => inputOf<{ productId: ObjectId }>(res, 'params').productId;
const lotIdOf = (res: Response): ObjectId => inputOf<{ lotId: ObjectId }>(res, 'params').lotId;

/** The lot in the `{ data }` envelope with the `ETag` of the new version of its product. */
function sendLot(res: Response, result: LotResult, status = 200): void {
  res.setHeader('ETag', entityTag(result.version));
  sendData(res, result.lot, status);
}

/**
 * Translates HTTP into {@link ProductLotsService} calls. Every response has the `ETag` of the version of the product, which is the `If-Match` of the next write.
 *
 * @param service The service of the lots.
 */
export function createProductLotsController(service: ProductLotsService): ProductLotsController {
  return {
    list: async (_req, res) => {
      const result = await service.list(res.locals.auth!, res.locals.groupAccess!, productIdOf(res));
      res.setHeader('ETag', entityTag(result.version));
      // What belongs to no lot is a sibling of the data, not a lot: `{ data: [lots], unassigned: [...] }`.
      res.status(200).json({ data: result.items, ...(result.unassigned === undefined ? {} : { unassigned: result.unassigned }) });
    },
    serials: async (_req, res) => {
      sendData(res, await service.serials(res.locals.auth!, res.locals.groupAccess!, productIdOf(res)));
    },
    create: async (req, res) => {
      const created = await service.create(res.locals.auth!, res.locals.groupAccess!, productIdOf(res), res.locals.ifMatch!, inputOf<CreateLotBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.lot.id}`);
      sendLot(res, created, 201);
    },
    update: async (req, res) => {
      sendLot(res, await service.update(res.locals.auth!, res.locals.groupAccess!, productIdOf(res), lotIdOf(res), res.locals.ifMatch!, inputOf<PatchLotBody>(res, 'body'), clientContextOf(req, res)));
    },
    remove: async (req, res) => {
      const version = await service.remove(res.locals.auth!, res.locals.groupAccess!, productIdOf(res), lotIdOf(res), res.locals.ifMatch!, clientContextOf(req, res));
      res.setHeader('ETag', entityTag(version));
      res.status(204).end();
    },
  };
}
