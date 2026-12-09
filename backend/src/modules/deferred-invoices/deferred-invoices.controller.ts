import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CandidatesQuery, DeferredInvoicesBody } from './deferred-invoices.schemas.ts';
import type { DeferredInvoicesService } from './deferred-invoices.service.ts';

/** HTTP handlers of the tool of the deferred invoices. */
export interface DeferredInvoicesController {
  candidates: RequestHandler;
  create: RequestHandler;
}

/**
 * Translates HTTP into {@link DeferredInvoicesService} calls. The candidates answer `200` with the page of groups; the creation answers `200` with the outcome of every group (a partial success is a `200`: the body says which groups were made and which not, as the bulk operations of the
 * API do). The user and the group access come from the locals set by the authentication, never from the request.
 *
 * @param service The service.
 */
export function createDeferredInvoicesController(service: DeferredInvoicesService): DeferredInvoicesController {
  return {
    candidates: async (_req, res) => {
      sendData(res, await service.candidates(res.locals.auth!, res.locals.groupAccess!, inputOf<CandidatesQuery>(res, 'query')));
    },
    create: async (req, res) => {
      sendData(res, await service.create(res.locals.auth!, res.locals.groupAccess!, inputOf<DeferredInvoicesBody>(res, 'body'), clientContextOf(req, res), idempotencyKeyOf(req)));
    },
  };
}
