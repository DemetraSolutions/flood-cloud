import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CreateCreditNoteBody, InvoiceIdParams } from './store-documents.schemas.ts';
import type { StoreDocumentsService } from './store-documents.service.ts';

/** HTTP handlers of the credit notes routes of the server of a point of sale. */
export interface StoreDocumentsController {
  createCreditNote: RequestHandler;
  getInvoice: RequestHandler;
}

/**
 * Translates HTTP into {@link StoreDocumentsService} calls. The principal of the store, the group access and the operator come from the locals set by the route builder, never from the request. A creation answers `201` the first time and `200` when
 * the `timestampId` was made before.
 *
 * @param service The credit notes of the store.
 */
export function createStoreDocumentsController(service: StoreDocumentsService): StoreDocumentsController {
  return {
    createCreditNote: async (req, res) => {
      const { created, creditNote } = await service.createCreditNote(res.locals.store!, res.locals.storeOperator!, res.locals.groupAccess!, inputOf<CreateCreditNoteBody>(res, 'body'), clientContextOf(req, res));
      sendData(res, creditNote, created ? 201 : 200);
    },
    getInvoice: async (_req, res) => {
      sendData(res, await service.getInvoice(res.locals.store!, res.locals.groupAccess!, inputOf<InvoiceIdParams>(res, 'params').documentId));
    },
  };
}
