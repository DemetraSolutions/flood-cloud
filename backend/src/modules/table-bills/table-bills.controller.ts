import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { BillBody } from './table-bills.schemas.ts';
import type { TableBillsService } from './table-bills.service.ts';

/** The HTTP handler of the read of a bill on the partner surface. */
export interface TableBillsController {
  read: RequestHandler;
}

/**
 * Translates the partner request into a {@link TableBillsService} call. The answer is `Cache-Control: no-store` and carries the `ETag` of the bill (`"<ref>.<rev>"`) when there is a bill of the new store: any change of the bill, the moves and the merges too, changes it.
 *
 * @param service The service of the bills.
 */
export function createTableBillsController(service: TableBillsService): TableBillsController {
  return {
    read: async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const { view, etag } = await service.read(res.locals.integrator!, inputOf<BillBody>(res, 'body').code);
      if (etag !== null) {
        res.setHeader('ETag', etag);
      }
      sendData(res, view);
    },
  };
}
