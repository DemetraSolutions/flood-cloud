import type { Request, RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StoreIntegrationOrdersContext, StoreIntegrationOrdersService } from './store-integration-orders.service.ts';
import { STORE_ORDERS_MAX_LIMIT } from './store-integration-orders.schemas.ts';
import type { OrderIdParams, PutOrderBody, ReceiptBody, StatusBody, StoreOrdersQuery } from './store-integration-orders.schemas.ts';

/** HTTP handlers of the orders of the integrations for the server of a point of sale. */
export interface StoreIntegrationOrdersController {
  list: RequestHandler;
  get: RequestHandler;
  put: RequestHandler;
  receipt: RequestHandler;
  status: RequestHandler;
  remove: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StoreIntegrationOrdersContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

const orderIdOf = (res: Response): string => inputOf<OrderIdParams>(res, 'params').orderId;

/**
 * Translates HTTP into {@link StoreIntegrationOrdersService} calls. Every answer that holds an order says no cache may keep it (it holds data of customers); a write answers `201` on creation and `200` otherwise, the receipt, the change of state and the deletion `204`.
 *
 * @param service The service of the orders of the integrations.
 */
export function createStoreIntegrationOrdersController(service: StoreIntegrationOrdersService): StoreIntegrationOrdersController {
  return {
    list: async (_req: Request, res) => {
      const query = inputOf<StoreOrdersQuery>(res, 'query');
      const page = await service.list(contextOf(res), query);
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, page.items, { limit: query.limit ?? STORE_ORDERS_MAX_LIMIT, next: page.next === null ? null : page.next.toHexString() });
    },
    get: async (_req, res) => {
      const item = await service.get(contextOf(res), orderIdOf(res));
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, item);
    },
    put: async (_req, res) => {
      const { item, created } = await service.put(contextOf(res), orderIdOf(res), inputOf<PutOrderBody>(res, 'body'));
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, item, created ? 201 : 200);
    },
    receipt: async (_req, res) => {
      await service.receipt(contextOf(res), orderIdOf(res), inputOf<ReceiptBody>(res, 'body'));
      res.status(204).end();
    },
    status: async (_req, res) => {
      await service.setStatus(contextOf(res), orderIdOf(res), inputOf<StatusBody>(res, 'body'));
      res.status(204).end();
    },
    remove: async (_req, res) => {
      await service.remove(contextOf(res), orderIdOf(res));
      res.status(204).end();
    },
  };
}
