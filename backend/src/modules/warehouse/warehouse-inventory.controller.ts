import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { WAREHOUSE_INVENTORIES_SEGMENT } from './warehouse-inventory.schemas.ts';
import type { ConfirmBody, CountsBody, CreateInventoryBody, DifferencesQuery, InventoriesQuery, InventoryParams, LinesQuery } from './warehouse-inventory.schemas.ts';
import type { InventoryService, VersionedInventory } from './warehouse-inventory.service.ts';

/** HTTP handlers of the inventory sessions. */
export interface InventoryController {
  create: RequestHandler;
  list: RequestHandler;
  get: RequestHandler;
  lines: RequestHandler;
  putCounts: RequestHandler;
  differences: RequestHandler;
  confirm: RequestHandler;
  cancel: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const idOf = (res: Response) => inputOf<InventoryParams>(res, 'params').inventoryId;

const locationOf = (req: Request, res: Response, id: string): string => `${req.baseUrl}/groups/${accessOf(res).groupId.toHexString()}/${WAREHOUSE_INVENTORIES_SEGMENT}/${id}`;

/** Sends a session with the tag the next write must carry in `If-Match`. */
function sendSession(res: Response, found: VersionedInventory, status: number): void {
  res.setHeader('ETag', found.etag);
  sendData(res, found.detail, status);
}

/**
 * Translates HTTP into {@link InventoryService} calls. The detail has a weak `ETag` the confirmation must send back in `If-Match`; the creation answers `201` with a `Location`; the confirmation answers `200` when the corrections are all written and `202` when the rest goes on in the
 * background (the session is `confirming` and is read again for the progress). The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the inventory sessions.
 */
export function createInventoryController(service: InventoryService): InventoryController {
  return {
    create: async (req, res) => {
      const created = await service.create(principalOf(res), accessOf(res), inputOf<CreateInventoryBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', locationOf(req, res, created.detail.id));
      sendSession(res, created, 201);
    },
    list: async (_req, res) => {
      const { items, page } = await service.list(principalOf(res), accessOf(res), inputOf<InventoriesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    get: async (_req, res) => {
      // The tag is the one of the document (what `If-Match` of the confirmation checks), while the body carries live figures: a `304` would hide them, so the detail is always sent.
      sendSession(res, await service.get(principalOf(res), accessOf(res), idOf(res)), 200);
    },
    lines: async (_req, res) => {
      const { items, page } = await service.lines(principalOf(res), accessOf(res), idOf(res), inputOf<LinesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    putCounts: async (_req, res) => {
      sendData(res, await service.putCounts(principalOf(res), accessOf(res), idOf(res), inputOf<CountsBody>(res, 'body')));
    },
    differences: async (_req, res) => {
      const { items, page } = await service.differences(principalOf(res), accessOf(res), idOf(res), inputOf<DifferencesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    confirm: async (req, res) => {
      const result = await service.confirm(principalOf(res), accessOf(res), idOf(res), inputOf<ConfirmBody>(res, 'body'), res.locals.ifMatch as string, clientContextOf(req, res));
      sendSession(res, result, result.finished ? 200 : 202);
    },
    cancel: async (req, res) => {
      sendSession(res, await service.cancel(principalOf(res), accessOf(res), idOf(res), clientContextOf(req, res)), 200);
    },
  };
}
