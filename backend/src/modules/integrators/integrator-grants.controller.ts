import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { toAvailableIntegratorResponse, toGrantResponse } from './integrators.mapper.ts';
import type { AvailableIntegratorsQuery, CreateGrantBody, GrantsQuery, PatchGrantBody, RevokeGrantBody } from './integrators.schemas.ts';
import type { IntegratorGrantsService, NamedGrant } from './integrator-grants.service.ts';

/** HTTP handlers of the routes of the grants of a group. */
export interface IntegratorGrantsController {
  list: RequestHandler;
  available: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
  revoke: RequestHandler;
  acknowledge: RequestHandler;
}

const grantIdOf = (res: Response): ObjectId => inputOf<{ grantId: ObjectId }>(res, 'params').grantId;
const grantResponse = (result: NamedGrant) => toGrantResponse(result.grant, result.integratorName);

/**
 * Translates HTTP into {@link IntegratorGrantsService} calls.
 *
 * @param service The service.
 */
export function createIntegratorGrantsController(service: IntegratorGrantsService): IntegratorGrantsController {
  return {
    list: async (_req, res) => {
      const { grants, page, names } = await service.list(res.locals.auth!, res.locals.groupAccess!, inputOf<GrantsQuery>(res, 'query'));
      sendPage(res, grants.map((grant) => toGrantResponse(grant, names.get(grant.integratorId.toHexString()) ?? null)), page);
    },
    available: async (_req, res) => {
      const { integrators, page } = await service.available(res.locals.auth!, res.locals.groupAccess!, inputOf<AvailableIntegratorsQuery>(res, 'query'));
      sendPage(res, integrators.map(toAvailableIntegratorResponse), page);
    },
    create: async (req, res) => {
      const created = await service.create(res.locals.auth!, res.locals.groupAccess!, inputOf<CreateGrantBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.grant.id.toHexString()}`);
      sendData(res, grantResponse(created), 201);
    },
    update: async (req, res) => {
      sendData(res, grantResponse(await service.update(res.locals.auth!, res.locals.groupAccess!, grantIdOf(res), inputOf<PatchGrantBody>(res, 'body'), clientContextOf(req, res))));
    },
    revoke: async (req, res) => {
      sendData(res, grantResponse(await service.revoke(res.locals.auth!, res.locals.groupAccess!, grantIdOf(res), inputOf<RevokeGrantBody>(res, 'body'), clientContextOf(req, res))));
    },
    acknowledge: async (req, res) => {
      sendData(res, grantResponse(await service.acknowledge(res.locals.auth!, res.locals.groupAccess!, grantIdOf(res), clientContextOf(req, res))));
    },
  };
}
