import type { RequestHandler, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { PosRecordWrite, StorePosRecordsContext, StorePosRecordsService } from './store-pos-records.service.ts';
import type { ClosureBody, ShiftBody, WorkshiftBody } from './store-pos-records.schemas.ts';

/** HTTP handlers of the closures, shifts and work shifts routes of the server of a point of sale. */
export interface StorePosRecordsController {
  createClosure: RequestHandler;
  putShift: RequestHandler;
  putWorkshift: RequestHandler;
}

/** The context of an operation: the store key and the group access the route builder verified, never anything of the request. */
function contextOf(res: Response): StorePosRecordsContext {
  return { store: res.locals.store!, access: res.locals.groupAccess! };
}

/** Sends the record: `201` when this request made it, `200` when it changed it or found it as it says. */
function sendWrite(res: Response, written: PosRecordWrite<unknown>): void {
  sendData(res, written.record, written.outcome === 'created' ? 201 : 200);
}

/**
 * Translates HTTP into {@link StorePosRecordsService} calls. The principal of the store and the group access come from the locals set by the route builder, never from the request; the id of a shift or a work shift is the one of the path.
 *
 * @param service The writes of the closures, shifts and work shifts.
 */
export function createStorePosRecordsController(service: StorePosRecordsService): StorePosRecordsController {
  return {
    createClosure: async (req, res) => {
      sendWrite(res, await service.createClosure(contextOf(res), inputOf<ClosureBody>(res, 'body'), clientContextOf(req, res)));
    },
    putShift: async (req, res) => {
      sendWrite(res, await service.putShift(contextOf(res), inputOf<{ readonly shiftId: string }>(res, 'params').shiftId, inputOf<ShiftBody>(res, 'body'), clientContextOf(req, res)));
    },
    putWorkshift: async (req, res) => {
      sendWrite(res, await service.putWorkshift(contextOf(res), inputOf<{ readonly workshiftId: string }>(res, 'params').workshiftId, inputOf<WorkshiftBody>(res, 'body'), clientContextOf(req, res)));
    },
  };
}
