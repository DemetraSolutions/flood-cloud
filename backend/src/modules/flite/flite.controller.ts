import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { entityTag } from '../../shared/http/if-match.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CreateFliteAccountBody, FliteAccountsCountQuery, FliteAccountsQuery, PatchFliteAccountBody } from './flite.schemas.ts';
import type { FliteResult, FliteService } from './flite.service.ts';

/** HTTP handlers of the fLite account routes. */
export interface FliteController {
  list: RequestHandler;
  count: RequestHandler;
  get: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
}

const accountIdOf = (res: Response): ObjectId => inputOf<{ accountId: ObjectId }>(res, 'params').accountId;

/** The account in the `{ data }` envelope with the `ETag` of its version, which is the `If-Match` of the next write. */
function sendAccount(res: Response, result: FliteResult, status = 200): void {
  res.setHeader('ETag', entityTag(result.version));
  sendData(res, result.account, status);
}

/**
 * Translates HTTP into {@link FliteService} calls.
 *
 * @param service The service.
 */
export function createFliteController(service: FliteService): FliteController {
  return {
    list: async (_req, res) => {
      const { items, page } = await service.list(res.locals.auth!, inputOf<FliteAccountsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
    count: async (_req, res) => {
      sendData(res, await service.count(res.locals.auth!, inputOf<FliteAccountsCountQuery>(res, 'query')));
    },
    get: async (_req, res) => {
      sendAccount(res, await service.get(res.locals.auth!, accountIdOf(res)));
    },
    create: async (req, res) => {
      const created = await service.create(res.locals.auth!, inputOf<CreateFliteAccountBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.account.id}`);
      sendAccount(res, created, 201);
    },
    update: async (req, res) => {
      sendAccount(res, await service.update(res.locals.auth!, accountIdOf(res), res.locals.ifMatch!, inputOf<PatchFliteAccountBody>(res, 'body'), clientContextOf(req, res)));
    },
  };
}
