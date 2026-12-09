import type { Request, RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PutTableReservationBody, StoreTableReservationsQuery } from './store-table-reservations.schemas.ts';
import { STORE_TABLE_RESERVATIONS_MAX_LIMIT } from './store-table-reservations.schemas.ts';
import type { StoreTableReservationsContext, StoreTableReservationsService } from './store-table-reservations.service.ts';

/** HTTP handlers of the table reservations for the server of a point of sale. */
export interface StoreTableReservationsController {
  put: RequestHandler;
  list: RequestHandler;
  remove: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StoreTableReservationsContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

const timestampIdOf = (res: Response): string => inputOf<{ readonly timestampId: string }>(res, 'params').timestampId;

/**
 * Translates HTTP into {@link StoreTableReservationsService} calls. A write answers the reservation saved, `201` when it created it and `200` otherwise, a deletion `204` (also when there was nothing to delete), the reading a page that no cache may keep (it holds the
 * contact data of the customers).
 *
 * @param service The service of the table reservations.
 */
export function createStoreTableReservationsController(service: StoreTableReservationsService): StoreTableReservationsController {
  return {
    put: async (_req: Request, res) => {
      const { item, created } = await service.put(contextOf(res), timestampIdOf(res), inputOf<PutTableReservationBody>(res, 'body'));
      sendData(res, item, created ? 201 : 200);
    },
    list: async (_req: Request, res) => {
      const query = inputOf<StoreTableReservationsQuery>(res, 'query');
      const page = await service.list(contextOf(res), query);
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, page.items, { limit: query.limit ?? STORE_TABLE_RESERVATIONS_MAX_LIMIT, next: page.next === null ? null : page.next.toHexString() });
    },
    remove: async (_req: Request, res) => {
      await service.remove(contextOf(res), timestampIdOf(res));
      res.status(204).end();
    },
  };
}
