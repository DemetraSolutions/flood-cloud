import type { RequestHandler } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { TableReservationParams, TableReservationsQuery, TableReservationsSummaryQuery } from './table-reservations.schemas.ts';
import type { TableReservationsService } from './table-reservations.service.ts';

/** HTTP handlers of the table reservations routes. */
export interface TableReservationsController {
  list: RequestHandler;
  summary: RequestHandler;
  get: RequestHandler;
}

/**
 * Translates HTTP into {@link TableReservationsService} calls.
 *
 * @param service The service of the table reservations.
 */
export function createTableReservationsController(service: TableReservationsService): TableReservationsController {
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<TableReservationsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    summary: async (_req, res) => {
      sendData(res, await service.summary(res.locals.auth!, res.locals.groupAccess!, inputOf<TableReservationsSummaryQuery>(res, 'query')));
    },
    get: async (_req, res) => {
      sendData(res, await service.get(res.locals.auth!, res.locals.groupAccess!, inputOf<TableReservationParams>(res, 'params').reservationId));
    },
  };
}
