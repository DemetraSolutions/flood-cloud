import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import type { HomeService } from './home.service.ts';

/** HTTP handlers of the counters of the home page. */
export interface HomeController {
  /** `GET /home/counters`. */
  counters: RequestHandler;
  /** `GET /groups/:groupId/counters`. */
  groupCounters: RequestHandler;
}

/**
 * Translates HTTP into {@link HomeService} calls. Nothing is cached: a counter is a live count.
 *
 * @param service The service.
 */
export function createHomeController(service: HomeService): HomeController {
  return {
    counters: async (_req, res) => {
      sendData(res, await service.counters(res.locals.auth!));
    },
    groupCounters: async (_req, res) => {
      sendData(res, await service.groupCounters(res.locals.auth!, res.locals.groupAccess!));
    },
  };
}
