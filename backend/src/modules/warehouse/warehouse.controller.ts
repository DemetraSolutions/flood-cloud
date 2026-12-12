import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { sendRevalidatedWith } from '../../shared/http/etag.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { OperationResult } from './warehouse.operations.ts';
import { WAREHOUSE_MOVEMENTS_SEGMENT } from './warehouse.schemas.ts';
import type { AdjustmentBody, CancelManyBody, ManualMovementBody, MovementParams, MovementsQuery, ProductionBody, TransferBody } from './warehouse.schemas.ts';
import type { VersionedMovement, WarehouseService } from './warehouse.service.ts';

/** HTTP handlers of the movements of the warehouse. */
export interface WarehouseController {
  list: RequestHandler;
  get: RequestHandler;
  create: RequestHandler;
  cancel: RequestHandler;
  /** `POST …/movements/cancellation`, the bulk cancellation. */
  cancelMany: RequestHandler;
  adjust: RequestHandler;
  transfer: RequestHandler;
  produce: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const movementIdOf = (res: Response) => inputOf<MovementParams>(res, 'params').movementId;

/** The URL of a movement of the group of the request. */
const locationOf = (req: Request, res: Response, id: string): string => `${req.baseUrl}/groups/${accessOf(res).groupId.toHexString()}/${WAREHOUSE_MOVEMENTS_SEGMENT}/${id}`;

/** Sends a movement as the detail shows it, with the tag `If-Match` of the next write carries. */
function sendMovement(res: Response, written: VersionedMovement, status: number): void {
  res.setHeader('ETag', written.etag);
  sendData(res, written.detail, status);
}

/** Sends what an operation wrote: `201` with the `Location` of its first movement, or `200` when there was nothing to write. */
function sendOperation(req: Request, res: Response, result: OperationResult): void {
  const first = result.movements[0];
  if (first !== undefined) {
    res.setHeader('Location', locationOf(req, res, first.id));
  }
  sendData(res, result, first === undefined ? 200 : 201);
}

/**
 * Translates HTTP into {@link WarehouseService} calls. The detail has a weak `ETag` (the content tag) the cancellation must send back in `If-Match`; the creation answers `201` with a `Location` and the cancellation `201` with the `Location` of the reversal movement
 * and the cancelled movement as its body. A correction, a transfer and a production answer `201` with the movements they wrote (and the `Location` of the first), a correction that has nothing to write `200` with no movement. The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service of the warehouse movements.
 */
export function createWarehouseController(service: WarehouseService): WarehouseController {
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(principalOf(res), accessOf(res), inputOf<MovementsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    get: async (req, res) => {
      const found = await service.get(principalOf(res), accessOf(res), movementIdOf(res));
      sendRevalidatedWith(req, res, found.detail, found.etag);
    },
    create: async (req, res) => {
      const written = await service.create(principalOf(res), accessOf(res), inputOf<ManualMovementBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', locationOf(req, res, written.detail.id));
      sendMovement(res, written, 201);
    },
    cancel: async (req, res) => {
      const cancelled = await service.cancel(principalOf(res), accessOf(res), movementIdOf(res), res.locals.ifMatch as string, clientContextOf(req, res));
      res.setHeader('Location', locationOf(req, res, cancelled.reversalId));
      sendMovement(res, cancelled, 201);
    },
    cancelMany: async (req, res) => {
      sendData(res, await service.cancelMany(principalOf(res), accessOf(res), inputOf<CancelManyBody>(res, 'body').ids, clientContextOf(req, res)));
    },
    adjust: async (req, res) => {
      sendOperation(req, res, await service.adjust(principalOf(res), accessOf(res), inputOf<AdjustmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    transfer: async (req, res) => {
      sendOperation(req, res, await service.transfer(principalOf(res), accessOf(res), inputOf<TransferBody>(res, 'body'), clientContextOf(req, res)));
    },
    produce: async (req, res) => {
      sendOperation(req, res, await service.produce(principalOf(res), accessOf(res), inputOf<ProductionBody>(res, 'body'), clientContextOf(req, res)));
    },
  };
}
