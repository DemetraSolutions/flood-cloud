import type { Request, RequestHandler, Response } from 'express';
import { ObjectId } from 'mongodb';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { sendData, sendPage } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import { billPreconditionOf } from './table-payments.schemas.ts';
import type { ConfirmationBody, HoldBody, PaymentParams, PaymentsQuery } from './table-payments.schemas.ts';
import type { TablePaymentsService } from './table-payments.service.ts';

/** The HTTP handlers of the payments of the tables on the partner surface. */
export interface TablePaymentsController {
  hold: RequestHandler;
  /** Answers a repeated hold (the same `Idempotency-Key` and body): the payment as it is now. */
  replayHold: (paymentId: unknown, req: Request, res: Response) => Promise<void>;
  confirm: RequestHandler;
  release: RequestHandler;
  get: RequestHandler;
  list: RequestHandler;
}

/**
 * Translates the partner request into {@link TablePaymentsService} calls. The integrator comes from the authentication, the group from the code or from the map of the payments, never from the request. Every answer is `Cache-Control: no-store`.
 *
 * @param service The service of the payments.
 */
export function createTablePaymentsController(service: TablePaymentsService): TablePaymentsController {
  const principal = (res: Response) => res.locals.integrator!;
  const idOf = (res: Response): ObjectId => inputOf<PaymentParams>(res, 'params').id;
  return {
    hold: async (req, res) => {
      const precondition = billPreconditionOf(req);
      const created = await service.hold(principal(res), { body: inputOf<HoldBody>(res, 'body'), idempotencyKey: idempotencyKeyOf(req), precondition });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', `${req.baseUrl}/table-payments/${created.id}`);
      sendData(res, created, 201);
    },
    replayHold: async (paymentId, _req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.get(principal(res), ObjectId.createFromHexString(paymentId as string)), 201);
    },
    confirm: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.confirm(principal(res), idOf(res), inputOf<ConfirmationBody>(res, 'body')));
    },
    release: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.release(principal(res), idOf(res)));
    },
    get: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      sendData(res, await service.get(principal(res), idOf(res)));
    },
    list: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const { items, page } = await service.list(principal(res), inputOf<PaymentsQuery>(res, 'query'));
      sendPage(res, items, page);
    },
  };
}
