import type { RequestHandler } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { OAuthGrantsService } from './oauth-grants.service.ts';

/** HTTP handlers of the routes of the connected apps. */
export interface OAuthGrantsController {
  list: RequestHandler;
  revoke: RequestHandler;
}

/**
 * Translates HTTP into {@link OAuthGrantsService} calls.
 *
 * @param service The service.
 */
export function createOAuthGrantsController(service: OAuthGrantsService): OAuthGrantsController {
  return {
    list: async (_req, res) => {
      res.set('Cache-Control', 'no-store');
      sendData(res, await service.list(res.locals.auth!));
    },
    revoke: async (req, res) => {
      await service.revoke(res.locals.auth!, inputOf<{ grantId: ObjectId }>(res, 'params').grantId, clientContextOf(req, res));
      res.status(204).end();
    },
  };
}
