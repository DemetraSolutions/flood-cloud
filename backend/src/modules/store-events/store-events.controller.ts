import type { Request, RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { STORE_EVENTS_MAX_LIMIT } from './store-events.document.ts';
import { STORE_STREAM_HEADERS } from './store-events.hub.ts';
import type { StoreStreamHub } from './store-events.hub.ts';
import type { StoreEventsQuery, PutPositionBody } from './store-events.schemas.ts';
import type { StoreEventsContext, StoreEventsService } from './store-events.service.ts';

/** HTTP handlers of the events of the stores. */
export interface StoreEventsController {
  list: RequestHandler;
  position: RequestHandler;
  acknowledge: RequestHandler;
  stream: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StoreEventsContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

/**
 * Translates HTTP into {@link StoreEventsService} calls. Every answer says no cache may keep it (the events carry the current state of orders and reservations of customers); the confirmation answers `204`.
 *
 * @param service The service of the events of the stores.
 * @param hub The streams of this instance. The stream of a point of sale is only a bell, with no data of orders, customers or reservations: the events are read from `list`.
 */
export function createStoreEventsController(service: StoreEventsService, hub: StoreStreamHub): StoreEventsController {
  return {
    list: async (_req: Request, res) => {
      const query = inputOf<StoreEventsQuery>(res, 'query');
      const page = await service.list(contextOf(res), query);
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, page.items, { limit: query.limit ?? STORE_EVENTS_MAX_LIMIT, next: page.next === null ? null : String(page.next) });
    },
    position: async (_req, res) => {
      const position = await service.position(contextOf(res));
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, position);
    },
    acknowledge: async (_req, res) => {
      await service.acknowledge(contextOf(res), inputOf<PutPositionBody>(res, 'body').acknowledged);
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    },
    stream: async (req, res) => {
      if (req.method === 'HEAD') {
        // Express routes a HEAD to the GET handler: it only says what the stream is, and opens nothing.
        res.writeHead(200, STORE_STREAM_HEADERS).end();
        return;
      }
      await hub.open(contextOf(res), res);
    },
  };
}
