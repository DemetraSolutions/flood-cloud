import type { RequestHandler } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { TicketsQuery, TicketsSummaryQuery } from './tickets.schemas.ts';
import type { TicketsService } from './tickets.service.ts';

/** HTTP handlers of the report of the meal vouchers. */
export interface TicketsController {
  summary: RequestHandler;
  list: RequestHandler;
}

/**
 * Translates HTTP into {@link TicketsService} calls.
 *
 * @param service The report of the meal vouchers.
 */
export function createTicketsController(service: TicketsService): TicketsController {
  return {
    summary: async (_req, res) => {
      sendData(res, await service.summary(res.locals.auth!, res.locals.groupAccess!, inputOf<TicketsSummaryQuery>(res, 'query')));
    },
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<TicketsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
  };
}
