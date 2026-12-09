import type { Request, RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StoreOperator } from '../product-catalog/caller.ts';
import { STORE_WAREHOUSE_SEGMENT } from './store-warehouse.schemas.ts';
import type { StoreAdjustmentBody, StoreMovementBody, StoreMovementParams, StoreMovementsQuery, StoreStockQuery, StoreTransferBody } from './store-warehouse.schemas.ts';
import type { StoreOperationResult } from './store-warehouse.mapper.ts';
import type { StoreWarehouseService } from './store-warehouse.service.ts';

/** HTTP handlers of the warehouse routes of the server of a point of sale. */
export interface StoreWarehouseController {
  listStock: RequestHandler;
  listMovements: RequestHandler;
  getMovement: RequestHandler;
  createMovement: RequestHandler;
  adjust: RequestHandler;
  transfer: RequestHandler;
}

/** The operator the `operator` check of a write route verified (the builder guarantees it ran). */
const operatorOf = (res: Response): StoreOperator => res.locals.storeOperator!;
const movementIdOf = (res: Response): ObjectId => inputOf<StoreMovementParams>(res, 'params').movementId;

/** The URL of a movement of the store. */
const locationOf = (req: Request, id: string): string => `${req.baseUrl}/store-context/${STORE_WAREHOUSE_SEGMENT}/movements/${id}`;

/** Sends what an operation wrote: `201` with the `Location` of its first movement, or `200` when there was nothing to write. */
function sendOperation(req: Request, res: Response, result: StoreOperationResult): void {
  const first = result.movements[0];
  if (first !== undefined) {
    res.setHeader('Location', locationOf(req, first.id));
  }
  sendData(res, result, first === undefined ? 200 : 201);
}

/**
 * Translates HTTP into {@link StoreWarehouseService} calls. The principal of the store, the group access and the operator come from the locals set by the route builder, never from the request. A creation answers `201` with the `Location` of the movement; a correction that has
 * nothing to write answers `200` with no movement.
 *
 * @param service The warehouse of the store.
 */
export function createStoreWarehouseController(service: StoreWarehouseService): StoreWarehouseController {
  return {
    listStock: async (_req, res) => {
      const { items, page } = await service.listStock(res.locals.store!, res.locals.groupAccess!, inputOf<StoreStockQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    listMovements: async (_req, res) => {
      const { items, page } = await service.listMovements(res.locals.store!, res.locals.groupAccess!, inputOf<StoreMovementsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    getMovement: async (_req, res) => {
      sendData(res, await service.getMovement(res.locals.store!, res.locals.groupAccess!, movementIdOf(res)));
    },
    createMovement: async (req, res) => {
      const created = await service.createMovement(res.locals.store!, operatorOf(res), res.locals.groupAccess!, inputOf<StoreMovementBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', locationOf(req, created.id));
      sendData(res, created, 201);
    },
    adjust: async (req, res) => {
      sendOperation(req, res, await service.adjust(res.locals.store!, operatorOf(res), res.locals.groupAccess!, inputOf<StoreAdjustmentBody>(res, 'body'), clientContextOf(req, res)));
    },
    transfer: async (req, res) => {
      sendOperation(req, res, await service.transfer(res.locals.store!, operatorOf(res), res.locals.groupAccess!, inputOf<StoreTransferBody>(res, 'body'), clientContextOf(req, res)));
    },
  };
}
