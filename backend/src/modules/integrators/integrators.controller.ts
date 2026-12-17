import type { RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { toIntegratorResponse, toKeyResponse } from './integrators.mapper.ts';
import type { AddIntegratorKeyBody, CreateIntegratorBody, IntegratorsQuery, PasswordBody, PatchIntegratorBody } from './integrators.schemas.ts';
import type { IntegratorsService } from './integrators.service.ts';

/** HTTP handlers of the routes of the platform integrators. */
export interface IntegratorsController {
  list: RequestHandler;
  get: RequestHandler;
  create: RequestHandler;
  update: RequestHandler;
  addKey: RequestHandler;
  revokeKey: RequestHandler;
  suspend: RequestHandler;
  reactivate: RequestHandler;
  revoke: RequestHandler;
}

const integratorIdOf = (res: Response): ObjectId => inputOf<{ integratorId: ObjectId }>(res, 'params').integratorId;

/**
 * Translates HTTP into {@link IntegratorsService} calls. Nothing secret is in a response: the keys are public JWKs and the request, with the password, is never echoed.
 *
 * @param service The service.
 */
export function createIntegratorsController(service: IntegratorsService): IntegratorsController {
  return {
    list: async (_req, res) => {
      const { integrators, page } = await service.list(res.locals.auth!, inputOf<IntegratorsQuery>(res, 'query'));
      sendPage(res, integrators.map(toIntegratorResponse), page);
    },
    get: async (_req, res) => {
      sendData(res, toIntegratorResponse(await service.get(res.locals.auth!, integratorIdOf(res))));
    },
    create: async (req, res) => {
      const created = await service.create(res.locals.auth!, inputOf<CreateIntegratorBody>(res, 'body'), clientContextOf(req, res));
      res.setHeader('Location', `${req.baseUrl}${req.path.replace(/\/$/, '')}/${created.id.toHexString()}`);
      sendData(res, toIntegratorResponse(created), 201);
    },
    update: async (req, res) => {
      sendData(res, toIntegratorResponse(await service.update(res.locals.auth!, integratorIdOf(res), inputOf<PatchIntegratorBody>(res, 'body'), clientContextOf(req, res))));
    },
    addKey: async (req, res) => {
      const { key } = await service.addKey(res.locals.auth!, integratorIdOf(res), inputOf<AddIntegratorKeyBody>(res, 'body'), clientContextOf(req, res));
      sendData(res, toKeyResponse(key), 201);
    },
    revokeKey: async (req, res) => {
      const { kid } = inputOf<{ kid: string }>(res, 'params');
      sendData(res, toIntegratorResponse(await service.revokeKey(res.locals.auth!, integratorIdOf(res), kid, clientContextOf(req, res))));
    },
    suspend: async (req, res) => {
      sendData(res, toIntegratorResponse(await service.suspend(res.locals.auth!, integratorIdOf(res), inputOf<PasswordBody>(res, 'body').password, clientContextOf(req, res))));
    },
    reactivate: async (req, res) => {
      sendData(res, toIntegratorResponse(await service.reactivate(res.locals.auth!, integratorIdOf(res), inputOf<PasswordBody>(res, 'body').password, clientContextOf(req, res))));
    },
    revoke: async (req, res) => {
      sendData(res, toIntegratorResponse(await service.revoke(res.locals.auth!, integratorIdOf(res), inputOf<PasswordBody>(res, 'body').password, clientContextOf(req, res))));
    },
  };
}
