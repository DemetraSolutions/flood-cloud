import type { ObjectId } from 'mongodb';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import type { CreatedCreditNote, CreditInvoiceView } from '../documents/documents.credit.ts';
import type { DocumentsCreditService } from '../documents/documents.credit.service.ts';
import type { DocumentBody } from '../documents/documents.write.schemas.ts';
import type { StoreOperator } from '../product-catalog/caller.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import type { CreateCreditNoteBody } from './store-documents.schemas.ts';

/**
 * The credit notes for the server of a point of sale (`doc/Store-API.md`, step DOC5): the store key makes the credit note of an invoice of **its own point of sale** (in whole or in part) and reads that invoice to choose what to take back. Everything else about documents stays
 * closed to it: no other type, no free credit note, no invoice of another point of sale (always `404`). The rules are the ones of the backoffice (it is the same service), with the key and its operator instead of a user.
 *
 * @module
 */

/** The credit notes of a store. */
export interface StoreDocumentsService {
  /**
   * Makes the credit note of an invoice of the point of sale of the key.
   *
   * @param store The verified store principal: the company, the point of sale and the perimeter come from it.
   * @param operator The operator the check of the route verified (he holds the write flag of the documents).
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @returns The credit note, and whether it was made now (`false`: the same `timestampId` was made before and this is that credit note).
   * @throws {AppError} `NOT_FOUND` for an invoice that is not of the point of sale of the key; `VALIDATION_ERROR` (`422`) for a quantity above what the invoice sold (`creditLines.N.qt` `exceedsInvoiced`) and for the anomalies of the electronic invoice.
   */
  createCreditNote(store: StorePrincipal, operator: StoreOperator, access: GroupAccess, body: CreateCreditNoteBody, client: ClientContext): Promise<{ readonly created: boolean; readonly creditNote: CreatedCreditNote }>;
  /**
   * An invoice of the point of sale of the key with its lines and what its credit notes took back.
   *
   * @param store The verified store principal.
   * @param access The verified group access.
   * @param id The invoice.
   * @throws {AppError} `NOT_FOUND` for an invoice that is not of the point of sale of the key.
   */
  getInvoice(store: StorePrincipal, access: GroupAccess, id: ObjectId): Promise<CreditInvoiceView>;
}

/** Collaborators of {@link createStoreDocumentsService}. */
export interface StoreDocumentsDeps {
  readonly credit: Pick<DocumentsCreditService, 'create' | 'invoiceView'>;
  /** Clock in epoch milliseconds: the date of a credit note that names none. */
  readonly now: () => number;
}

/**
 * Builds the credit notes of a store.
 *
 * @param deps The credit notes service and the clock.
 */
export function createStoreDocumentsService(deps: StoreDocumentsDeps): StoreDocumentsService {
  return {
    createCreditNote: async (store, operator, access, body, client) => {
      // The body of a credit note of an invoice, made of the key and of what the till named: the closed list of fields the till can send (the customer, the lines and the totals are the invoice's).
      const document: DocumentBody = {
        type: 'credit-note',
        companyId: store.companyId,
        placeId: store.placeId,
        date: body.date ?? new Date(deps.now()),
        fromDocumentId: body.fromDocumentId,
        ...(body.creditLines === undefined ? {} : { creditLines: body.creditLines }),
        ...(body.notes === undefined ? {} : { notes: body.notes }),
        ...(body.prefixSuffix === undefined ? {} : { prefixSuffix: body.prefixSuffix }),
        ...(body.loadStock === undefined ? {} : { loadStock: body.loadStock }),
      };
      const { created, creditNote } = await deps.credit.create(storeCallerOf(store, operator), access, document, body.timestampId, client, body.date === undefined);
      return { created, creditNote };
    },
    getInvoice: (store, access, id) => deps.credit.invoiceView(storeCallerOf(store, null), access, id),
  };
}
