import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { ClearParams, TableStateParams, TableStatesQuery, TableStatesSummaryQuery } from './table-states.schemas.ts';
import type { TableStatesService } from './table-states.service.ts';

/** HTTP handlers of the state of the tables routes. */
export interface TableStatesController {
  list: RequestHandler;
  summary: RequestHandler;
  get: RequestHandler;
  clear: RequestHandler;
}

/**
 * Translates HTTP into {@link TableStatesService} calls. The cleaning answers `204` with no body: the number of bills deleted is only in the activity log.
 *
 * @param service The service of the state of the tables.
 */
export function createTableStatesController(service: TableStatesService): TableStatesController {
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<TableStatesQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    summary: async (_req, res) => {
      sendData(res, await service.summary(res.locals.auth!, res.locals.groupAccess!, inputOf<TableStatesSummaryQuery>(res, 'query')));
    },
    get: async (_req, res) => {
      sendData(res, await service.get(res.locals.auth!, res.locals.groupAccess!, inputOf<TableStateParams>(res, 'params').tableStateId));
    },
    clear: async (req, res) => {
      await service.clear(res.locals.auth!, res.locals.groupAccess!, inputOf<ClearParams>(res, 'params').placeId, clientContextOf(req, res));
      res.status(204).end();
    },
  };
}
