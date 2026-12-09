import type { RequestHandler } from 'express';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { IntegrationOrderParams, IntegrationOrdersQuery } from './integration-orders.schemas.ts';
import type { IntegrationOrdersService } from './integration-orders.service.ts';

/** HTTP handlers of the orders of the integrations routes. */
export interface IntegrationOrdersController {
  list: RequestHandler;
  get: RequestHandler;
}

/**
 * Translates HTTP into {@link IntegrationOrdersService} calls. Both answers hold personal data of customers, so no cache may keep them.
 *
 * @param service The service of the orders of the integrations.
 */
export function createIntegrationOrdersController(service: IntegrationOrdersService): IntegrationOrdersController {
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<IntegrationOrdersQuery>(res, 'query'));
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, items, page);
    },
    get: async (_req, res) => {
      const order = await service.get(res.locals.auth!, res.locals.groupAccess!, inputOf<IntegrationOrderParams>(res, 'params').orderId);
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, order);
    },
  };
}
