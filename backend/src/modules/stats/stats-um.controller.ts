import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { StatsUmBody } from './stats.schemas.ts';
import type { StatsUmService } from './stats-um.service.ts';

/** HTTP handlers of the UM routes. */
export interface StatsUmController {
  enable: RequestHandler;
  disable: RequestHandler;
}

/**
 * Translates HTTP into {@link StatsUmService} calls: the elevation belongs to the session of the request, never to a session the client names.
 *
 * @param service The UM service.
 */
export function createStatsUmController(service: StatsUmService): StatsUmController {
  return {
    enable: async (req, res) => {
      sendData(res, await service.enable(res.locals.auth!, res.locals.sessionId!, inputOf<StatsUmBody>(res, 'body'), clientContextOf(req, res)));
    },
    disable: async (req, res) => {
      await service.disable(res.locals.auth!, res.locals.sessionId!, clientContextOf(req, res));
      res.status(204).end();
    },
  };
}
