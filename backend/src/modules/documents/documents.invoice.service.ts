import { ObjectId } from 'mongodb';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Databases } from '../../db/databases.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { salesPerimeter } from '../sales/sales.filters.ts';
import type { SalesWriteService } from '../sales/sales.write.service.ts';
import type { SaleExtras } from '../sales/sales.write.service.ts';
import { invoiceChecker, problemsOf, saleBodyOf, timestampIdOf } from './documents.invoice.ts';
import type { PreparedDocument, PreparedInvoice } from './documents.prepare.ts';
import { deliveryNotesOf } from './documents.sources.ts';
import { CONVERTIBLE_TYPES, SOURCE_FIELDS } from './documents.sources.service.ts';
import type { InvoiceSources } from './documents.sources.service.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentsWriteRepository, GatherCriteria } from './documents.write.repository.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/**
 * The creation of the invoice made by hand (`doc/Tasks.md` step DOC4a): the sale and the document it is made of are written by the service of the sales (step VS4/VS5), with the user as the operator, so the number, the document, the send queue, the warehouse and the
 * check of the sale are the ones of that road, in one transaction of the group. What this service adds is the body of the sale (from the result of the engine of the documents) and the options of the invoice.
 *
 * @module
 */

/** The creation of an invoice. */
export interface DocumentsInvoiceService {
  /**
   * Makes the invoice: its sale (idempotent on a `timestampId` made from the `Idempotency-Key` and the user: a retry gives back the invoice it made, even after the record of the key expired) and its document. Before the document is saved, the electronic invoice is built and
   * validated with the shared FatturaPA package: with errors and a hub that sends it, nothing is made.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body (an invoice).
   * @param prepared What was prepared for it (an invoice, with its payments).
   * @param key The `Idempotency-Key` of the request.
   * @param client The client of the request.
   * @param sources What the invoice is made from (step DOC4b), as the reader of the sources read it; `null` for an invoice that gathers nothing. In the same transaction as the sale, the estimate or pro forma invoice it converts and the delivery notes it gathers are marked as invoiced
   * (`status: 'invoiced'`, and `toDocumentId` for the estimate), and the sales it gathers are marked by the road of the sale; the warehouse is moved for the invoice of an estimate and for no other.
   * @returns The id of the document and whether it was created now (`false` for a retry).
   * @throws {AppError} `CONFLICT` (`409`) when a source is not available any more (`deliveryIds.N`, `fromDocumentId` or `saleIds.N`, `invoiced`/`invalid`): another invoice took it or it changed since it was read, and nothing is made (no sale, no document, no number); `VALIDATION_ERROR` (`422`) for the payments that are missing or do not add up to the amount due (`payments.details` `required`, `amountRequired`, `exceedsTotal`, `underTotal`), for the anomalies of the electronic invoice (a field and the code of the rule), and for what the road of the sale refuses; `CONFLICT` (`timestampId` `deleted`) for a key of a sale that was deleted;
   * `SERVICE_UNAVAILABLE` when the indexes of the sales or of the numbering are not available.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: DocumentBody, prepared: PreparedDocument, key: string, client: ClientContext, sources?: InvoiceSources | null): Promise<{ readonly created: boolean; readonly id: ObjectId }>;
}

/** Collaborators of {@link createDocumentsInvoiceService}. */
export interface DocumentsInvoiceDeps {
  /** The writes of the sales: the creation of the sale of an invoice. */
  readonly sales: Pick<SalesWriteService, 'create'>;
  /** Clock in epoch milliseconds: the day the electronic invoice is validated on. */
  readonly now: () => number;
  /** Builds the repository of the writes of the documents over the databases of a transaction (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => DocumentsWriteRepository;
}

/** The fields of the body that name one source, as the details of an error say them. */
const fieldOf = (kind: InvoiceSources['kind'], index: number): string => (kind === 'fromDocument' ? 'fromDocumentId' : `${SOURCE_FIELDS[kind]}.${String(index)}`);

/** The documents of a source that an invoice cannot gather any more, as `409` details: they were invoiced by another one (or changed) since they were read. */
const unavailable = (sources: InvoiceSources, open: ReadonlySet<string>): ErrorDetail[] =>
  sources.documents.flatMap((document, index) => (open.has((document['_id'] as ObjectId).toHexString()) ? [] : [{ field: fieldOf(sources.kind, index), issue: 'invoiced' }]));

/**
 * Builds the service of the creation of the invoices made by hand.
 *
 * @param deps The service of the sales and the clock.
 */
export function createDocumentsInvoiceService(deps: DocumentsInvoiceDeps): DocumentsInvoiceService {
  const { sales } = deps;
  const checker = invoiceChecker(deps.now);
  const repositoryOver = deps.repositoryOver ?? createDocumentsWriteRepository;

  /**
   * What the invoice asks of the road of the sale for its sources (step DOC4b). The estimate and the delivery notes are marked in the transaction of the sale, with a conditional write on the version that was read, so two invoices of the same source at once give one winner and a
   * `409` (the loser is undone whole); the sales are gathered by the road of the sale itself.
   */
  const extrasOf = (principal: AuthPrincipal, access: GroupAccess, body: DocumentBody, sources: InvoiceSources | null, timeZone: string): Partial<SaleExtras> => {
    if (sources === null) {
      return {};
    }
    const ids = sources.documents.map((document) => document['_id'] as ObjectId);
    if (sources.kind === 'sales') {
      return { noWarehouse: true, gatherCustomerless: true };
    }
    const criteria: GatherCriteria = {
      types: sources.kind === 'deliveries' ? ['delivery'] : CONVERTIBLE_TYPES,
      companyId: body.companyId,
      perimeter: salesPerimeter(principal.scope),
      guards: new Map(sources.documents.map((document) => [(document['_id'] as ObjectId).toHexString(), { updateDate: document['updateDate'], revision: (document['floodCloud'] as { readonly revision?: unknown } | undefined)?.revision }])),
    };
    return {
      ...(sources.kind === 'deliveries' ? { noWarehouse: true as const, deferred: true as const, deliveryNotes: deliveryNotesOf(sources.documents, timeZone), gathered: { deliveryIds: ids.map((id) => id.toHexString()) } } : { gathered: { fromDocumentId: ids[0]!.toHexString() } }),
      afterInvoice: async ({ databases, documentId, at }) => {
        const repository = repositoryOver(databases);
        const open = new Set((await repository.findGatherable(principal, access, ids, criteria)).map((id) => id.toHexString()));
        const missing = unavailable(sources, open);
        if (missing.length > 0) {
          throw new AppError('CONFLICT', { details: missing });
        }
        const marked = await repository.markInvoiced(principal, access, ids, criteria, { at, ...(sources.kind === 'fromDocument' ? { toDocumentId: documentId } : {}) });
        if (marked !== ids.length) {
          throw new AppError('CONFLICT', { details: unavailable(sources, new Set()) });
        }
      },
    };
  };
  return {
    create: async (principal, access, body, prepared, key, client, sources = null) => {
      // The payments must add up exactly to what the customer has to pay: the preview warns, the creation refuses (the legacy blocked the invoice).
      const wrong = (prepared.invoice as PreparedInvoice).warnings;
      if (wrong.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: wrong.map(({ field, issue }) => ({ field, issue })) });
      }
      const invoice = prepared.invoice as PreparedInvoice & { readonly payments: NonNullable<PreparedInvoice['payments']> };
      const extras: SaleExtras = {
        totalsBy: 'server',
        ...(invoice.splitPayment ? { splitPayment: true as const } : {}),
        beforeInvoice: checker,
        ...(body.prefixSuffix === undefined ? {} : { prefixSuffix: body.prefixSuffix }),
        ...(prepared.warehouse === null ? {} : { warehouse: { storageId: prepared.warehouse.storageId, ruleId: prepared.warehouse.ruleId } }),
        ...extrasOf(principal, access, body, sources, prepared.moment.timeZone),
      };
      let made: Awaited<ReturnType<SalesWriteService['create']>>;
      try {
        made = await sales.create({ caller: principal, access, companyId: body.companyId, placeId: body.placeId, request: client, store: null }, saleBodyOf(body, { ...prepared, invoice }, timestampIdOf(principal.userId, key), sources), extras);
      } catch (error) {
        // What the road of the sale refuses (a problem of the body, a sale it could not gather) is said in the names of the body of the invoice.
        throw error instanceof AppError && (error.code === 'VALIDATION_ERROR' || error.code === 'CONFLICT') && error.details !== undefined ? new AppError(error.code, { details: problemsOf(error.details) }) : error;
      }
      if ('status' in made.result) {
        throw new AppError('CONFLICT', { details: [{ field: 'Idempotency-Key', issue: 'deleted' }] });
      }
      if (made.result.invoice === null) {
        throw new Error('The sale of an invoice made by hand has no document');
      }
      return { created: made.created, id: ObjectId.createFromHexString(made.result.invoice.documentId) };
    },
  };
}
