import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { SearchQuery } from './search.schemas.ts';
import type { SearchService } from './search.service.ts';

/** HTTP handlers of the global search of the data. */
export interface SearchController {
  /** `GET /v1/groups/:groupId/search`. */
  group: RequestHandler;
  /** `GET /v1/search`. */
  all: RequestHandler;
}

/**
 * Translates HTTP into {@link SearchService} calls. Every answer is `Cache-Control: no-store`: it can hold personal data. The searched text is read from the validated query and goes nowhere but the service (never a log, an error or a header).
 *
 * @param service The service.
 */
export function createSearchController(service: SearchService): SearchController {
  return {
    group: async (_req, res) => {
      const result = await service.searchGroup(res.locals.auth!, res.locals.groupAccess!, inputOf<SearchQuery>(res, 'query').q);
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, result);
    },
    all: async (_req, res) => {
      const result = await service.searchAll(res.locals.auth!, inputOf<SearchQuery>(res, 'query').q);
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, result);
    },
  };
}
