import type { Request, RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { ConsentBody } from './oauth-consent.schemas.ts';
import type { OAuthConsentService } from './oauth-consent.service.ts';

/** HTTP handlers of the consent routes. */
export interface OAuthConsentController {
  describe: RequestHandler;
  decide: RequestHandler;
}

/** The identifier of the request, from the path (a string, whatever it holds: the service looks it up by its hash and an unknown one is a `404`). */
const requestIdOf = (req: Request): string => String(req.params['request']);

/**
 * Translates HTTP into {@link OAuthConsentService} calls. Every response is `no-store` (the decision carries the authorization code in the URL it returns), and nothing of the request is ever logged.
 *
 * @param service The service.
 */
export function createOAuthConsentController(service: OAuthConsentService): OAuthConsentController {
  return {
    describe: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      sendData(res, await service.describe(res.locals.auth!, requestIdOf(req)));
    },
    decide: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      sendData(res, await service.decide(res.locals.auth!, res.locals.sessionId!, requestIdOf(req), inputOf<ConsentBody>(res, 'body'), clientContextOf(req, res)));
    },
  };
}
