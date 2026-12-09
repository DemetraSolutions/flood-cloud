import type { Request, RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { WAREHOUSE_RESETS_SEGMENT } from './warehouse-reset.schemas.ts';
import type { CreateResetBody, ResetParams, ResetsQuery } from './warehouse-reset.schemas.ts';
import type { ResetService } from './warehouse-reset.service.ts';

/** HTTP handlers of the resets of a storage. */
export interface ResetController {
  create: RequestHandler;
  get: RequestHandler;
  list: RequestHandler;
}

const principalOf = (res: Response) => res.locals.auth!;
const accessOf = (res: Response) => res.locals.groupAccess!;
const locationOf = (req: Request, res: Response, id: string): string => `${req.baseUrl}/groups/${accessOf(res).groupId.toHexString()}/${WAREHOUSE_RESETS_SEGMENT}/${id}`;

/**
 * Translates HTTP into {@link ResetService} calls. The creation answers `202 Accepted` with the job (`queued`) and its `Location`: the work goes on in the background and the backoffice reads the job to show the progress. The user and the group access come from the locals
 * set by the authentication, never from the request.
 *
 * @param service The service of the resets.
 */
export function createResetController(service: ResetService): ResetController {
  return {
    create: async (req, res) => {
      const created = await service.create(principalOf(res), accessOf(res), inputOf<CreateResetBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', locationOf(req, res, created.id));
      sendData(res, created, 202);
    },
    get: async (_req, res) => {
      sendData(res, await service.get(principalOf(res), accessOf(res), inputOf<ResetParams>(res, 'params').resetId));
    },
    list: async (_req, res) => {
      const { items, page } = await service.list(principalOf(res), accessOf(res), inputOf<ResetsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
  };
}
