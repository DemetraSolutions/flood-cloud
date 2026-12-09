import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { UploadedFile } from '../documents/documents.passive.service.ts';
import type { ReorderOrderBody, ReorderQuery } from './warehouse-supply.schemas.ts';
import type { WarehouseSupplyService } from './warehouse-supply.service.ts';

/** HTTP handlers of the supply side of the warehouse. */
export interface WarehouseSupplyController {
  loadPreview: RequestHandler;
  reorderProposals: RequestHandler;
  createOrder: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;

/** The file of the upload (the middleware of the upload refused a request without one). */
const uploadOf = (req: Request): UploadedFile => ({ name: req.file!.originalname, bytes: req.file!.buffer });

/**
 * Translates HTTP into {@link WarehouseSupplyService} calls. The preview answers `200` and writes nothing; the order answers `201` with the `Location` and the `ETag` of the document it made (`200` for a retry that gives back the order the first request made). The user and the group
 * access come from the locals set by the authentication, never from the request.
 *
 * @param service The supply side of the warehouse.
 */
export function createWarehouseSupplyController(service: WarehouseSupplyService): WarehouseSupplyController {
  return {
    loadPreview: async (req, res) => {
      sendData(res, await service.loadPreview(principalOf(res), accessOf(res), uploadOf(req)));
    },
    reorderProposals: async (_req, res) => {
      const { items, page } = await service.reorderProposals(principalOf(res), accessOf(res), inputOf<ReorderQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    createOrder: async (req, res) => {
      const made = await service.createOrder(principalOf(res), accessOf(res), inputOf<ReorderOrderBody>(res, 'body'), clientContextOf(req, res), idempotencyKeyOf(req));
      res.setHeader('Location', `${req.baseUrl}/groups/${accessOf(res).groupId.toHexString()}/documents/${made.detail.id}`);
      res.setHeader('ETag', made.etag);
      sendData(res, made.detail, made.created ? 201 : 200);
    },
  };
}
