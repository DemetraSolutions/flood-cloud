import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { StoreDocumentsController } from './store-documents.controller.ts';
import { STORE_CREDIT_NOTE_BODY_LIMIT, createCreditNoteBody, invoiceIdParams } from './store-documents.schemas.ts';

/** The path of the credit notes of a store, under `/v1`. */
export const STORE_CREDIT_NOTES_PATH = '/store-context/credit-notes';

/** The path of the invoices of a store, under `/v1`. */
export const STORE_INVOICES_PATH = '/store-context/invoices';

/**
 * The routes of the credit notes for the server of a point of sale (`doc/Store-API.md`, step DOC5), on `/v1` and only for a store key (`403 FORBIDDEN` to a user): the read of an invoice of its point of sale with what its credit notes took back, and the creation of the
 * credit note of such an invoice. No other document is opened to the key. The write declares the `operator` check (the write flag of the documents of the operator), which the builder runs before the body is read, and has the budget of the writes of the sales.
 *
 * @param controller Handlers.
 * @param operator The check of the operator of a write (the permission `documents` of the point of sale).
 * @param writeLimit The rate limit of the writes per store key.
 * @returns The route definitions to mount on `/v1`.
 */
export function createStoreDocumentsRoutes(controller: StoreDocumentsController, operator: RequestHandler, writeLimit: RateLimitRule): RouteDefinition[] {
  const read = { kind: 'store' as const, group: true as const };
  return [
    defineRoute({ method: 'GET', path: `${STORE_INVOICES_PATH}/:documentId`, auth: { ...read, params: ['documentId'] as const }, middleware: [validateParams(invoiceIdParams)], handler: controller.getInvoice }),
    defineRoute({ method: 'POST', path: STORE_CREDIT_NOTES_PATH, auth: { ...read, operator }, rateLimit: [writeLimit], bodyLimit: STORE_CREDIT_NOTE_BODY_LIMIT, middleware: [validateBody(createCreditNoteBody)], handler: controller.createCreditNote }),
  ];
}
