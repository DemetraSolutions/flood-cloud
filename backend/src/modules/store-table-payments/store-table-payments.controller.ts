import type { Request, RequestHandler, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { STORE_TABLE_PAYMENTS_MAX_LIMIT } from './store-table-payments.schemas.ts';
import type { CapabilityBody, OutcomeBody, PendingPaymentsQuery, StorePaymentParams } from './store-table-payments.schemas.ts';
import type { StoreTablePaymentsContext, StoreTablePaymentsService } from './store-table-payments.service.ts';

/** HTTP handlers of the payments of the tables for the server of a point of sale. */
export interface StoreTablePaymentsController {
  capability: RequestHandler;
  setCapability: RequestHandler;
  get: RequestHandler;
  list: RequestHandler;
  outcome: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StoreTablePaymentsContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

const idOf = (res: Response): ObjectId => inputOf<StorePaymentParams>(res, 'params').paymentId;

/**
 * Translates HTTP into {@link StoreTablePaymentsService} calls. Every answer is `Cache-Control: no-store`: a payment holds amounts and references of a bill.
 *
 * @param service The service of the payments of the tables for the store.
 */
export function createStoreTablePaymentsController(service: StoreTablePaymentsService): StoreTablePaymentsController {
  return {
    capability: async (_req: Request, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.capability(contextOf(res)));
    },
    setCapability: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.setCapability(contextOf(res), inputOf<CapabilityBody>(res, 'body').enabled));
    },
    get: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.get(contextOf(res), idOf(res)));
    },
    list: async (_req, res) => {
      const query = inputOf<PendingPaymentsQuery>(res, 'query');
      const page = await service.listPending(contextOf(res), query);
      res.setHeader('Cache-Control', 'no-store');
      sendPage(res, page.items, { limit: query.limit ?? STORE_TABLE_PAYMENTS_MAX_LIMIT, next: page.next === null ? null : page.next.toHexString() });
    },
    outcome: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.setOutcome(contextOf(res), idOf(res), inputOf<OutcomeBody>(res, 'body')));
    },
  };
}
