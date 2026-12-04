import type { Request, RequestHandler, Response } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StoreTableStatesContext, StoreTableStatesService } from './store-table-states.service.ts';
import type { PutTableStateBody, TableStatesQuery } from './store-table-states.schemas.ts';
import { TABLE_STATES_MAX_LIMIT } from './store-table-states.schemas.ts';

/** HTTP handlers of the state of the tables for the server of a point of sale. */
export interface StoreTableStatesController {
  put: RequestHandler;
  list: RequestHandler;
  remove: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StoreTableStatesContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

const tableIdOf = (res: Response): string => inputOf<{ readonly tableId: string }>(res, 'params').tableId;

/**
 * Translates HTTP into {@link StoreTableStatesService} calls. A write answers `200` with `{ status: 'saved' }` or `{ status: 'stale' }` (a bill that is not newer than the saved one is never an error: the queue of the till must go on), a deletion `204`, the recovery a
 * page that no cache may keep (it holds the open bills, with their customers and payments).
 *
 * @param service The service of the state of the tables.
 */
export function createStoreTableStatesController(service: StoreTableStatesService): StoreTableStatesController {
  return {
    put: async (_req: Request, res) => {
      sendData(res, { status: await service.put(contextOf(res), tableIdOf(res), inputOf<PutTableStateBody>(res, 'body')) });
    },
    list: async (_req: Request, res) => {
      const query = inputOf<TableStatesQuery>(res, 'query');
      const page = await service.list(contextOf(res), query);
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, page.items, { limit: query.limit ?? TABLE_STATES_MAX_LIMIT, next: page.next === null ? null : page.next.toHexString() });
    },
    remove: async (_req: Request, res) => {
      await service.remove(contextOf(res), tableIdOf(res));
      res.status(204).end();
    },
  };
}
