import type { Request, RequestHandler, Response } from 'express';
import { ObjectId } from 'mongodb';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PublicOrdersService } from './public-orders.service.ts';
import type { CancellationBody, PublicOrderBody, PublicOrdersQuery } from './public-orders.schemas.ts';

/** HTTP handlers of the order routes of the public API. */
export interface PublicOrdersController {
  getOrdering: RequestHandler;
  createOrder: RequestHandler;
  /** Answers a repeated creation: the order as it is now, with the perimeter the key has now. */
  replayOrder: (orderId: unknown, req: Request, res: Response) => Promise<void>;
  getOrder: RequestHandler;
  listOrders: RequestHandler;
  cancelOrder: RequestHandler;
}

const paramOf = (res: Response, name: string): ObjectId => inputOf<Record<string, ObjectId>>(res, 'params')[name]!;

/**
 * Translates HTTP into {@link PublicOrdersService} calls. The key and the group access come from the locals set by the authentication and the route builder, never from the request. An order is never cached (`Cache-Control: no-store`): its state changes under the integrator.
 *
 * @param service The orders service of the public API.
 */
export function createPublicOrdersController(service: PublicOrdersService): PublicOrdersController {
  const key = (res: Response) => res.locals.apiKey!;
  const access = (res: Response) => res.locals.groupAccess!;
  return {
    getOrdering: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.ordering(key(res), access(res), paramOf(res, 'placeId')));
    },
    createOrder: async (req, res) => {
      const created = await service.create(key(res), access(res), inputOf<PublicOrderBody>(res, 'body'));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.id!}`);
      sendData(res, created, 201);
    },
    replayOrder: async (orderId, _req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.get(key(res), access(res), ObjectId.createFromHexString(orderId as string)), 201);
    },
    getOrder: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.get(key(res), access(res), paramOf(res, 'orderId')));
    },
    listOrders: async (_req, res) => {
      const { items, page } = await service.list(key(res), access(res), inputOf<PublicOrdersQuery>(res, 'query'));
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, items, page);
    },
    cancelOrder: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const order = await service.cancel(key(res), access(res), paramOf(res, 'orderId'), inputOf<CancellationBody>(res, 'body'));
      // `orders:write` does not include `orders:read`: a key that may not read gets the outcome, never the customer.
      const { id, status, canceledBy, updatedAt } = order;
      sendData(res, key(res).permissions.has('orders:read') ? order : { id, status, canceledBy, updatedAt });
    },
  };
}
