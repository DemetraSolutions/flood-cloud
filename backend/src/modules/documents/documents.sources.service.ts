import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { amountOf, recordOf } from '../sales/sales.document.ts';
import { isNonFiscalSale, salesPerimeter } from '../sales/sales.filters.ts';
import { idOf } from '../sales/sales.mapper.ts';
import type { DocumentsRepository } from './documents.repository.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/**
 * The documents and sales an invoice is made from (`doc/Tasks.md` step DOC4b): the estimate or pro forma invoice it converts (`fromDocumentId`), the delivery notes a deferred invoice gathers (`deliveryIds`) or the receipts and charges a summary invoice gathers (`saleIds`).
 * They are read with the access of the user to the group, inside the perimeter of his role, and judged before anything is written; the transaction of the invoice then marks them as invoiced only if they are still what was read here.
 *
 * @module
 */

/** Where an invoice comes from: an estimate or a pro forma invoice, delivery notes, or sales. */
export type InvoiceSourceKind = 'fromDocument' | 'deliveries' | 'sales';

/** The name of the field of the body for each kind of source. */
export const SOURCE_FIELDS: Readonly<Record<InvoiceSourceKind, 'fromDocumentId' | 'deliveryIds' | 'saleIds'>> = Object.freeze({ fromDocument: 'fromDocumentId', deliveries: 'deliveryIds', sales: 'saleIds' });

/** The types of document an invoice converts (`fromDocumentId`). */
export const CONVERTIBLE_TYPES: readonly string[] = ['estimate', 'proforma'];

/** What an invoice is made from, as read: the documents or sales in the order of the request, and what already stops the invoice. */
export interface InvoiceSources {
  readonly kind: InvoiceSourceKind;
  /** The sources as stored, in the order of the request (one element for `fromDocument`). */
  readonly documents: readonly Document[];
  /** The sources an invoice already gathered (`status: 'invoiced'`), as the fields of the request name them (`deliveryIds.2`, `fromDocumentId`) and the issue `invoiced`: the creation answers `409` (the transaction decides, so the repetition of a request that succeeded is not refused), the preview shows them. */
  readonly blocking: readonly ErrorDetail[];
}

/** The reads of the sources of an invoice. */
export interface DocumentsSources {
  /**
   * Reads and judges the sources the body names.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body (an invoice).
   * @returns What the invoice is made from; `null` when the body names no source.
   * @throws {AppError} `NOT_FOUND` when a source does not exist in the group, is outside the perimeter of the caller or (a sale) is not fiscal: the same answer for all, nothing of why; `VALIDATION_ERROR` (`422`) for a source of a type that cannot be invoiced this way
   * (`incorrect`), of another company (`companyMismatch`) or of another customer (`customerMismatch`), a sale that was canceled (`canceled`), returned (`refunded`) or paid (`paid`), and, for the sales and the delivery notes, a field with the index of the id; `SERVICE_UNAVAILABLE`
   * on a read that exceeds its time limit.
   */
  resolve(principal: AuthPrincipal, access: GroupAccess, body: DocumentBody): Promise<InvoiceSources | null>;
}

/** Collaborators of {@link createDocumentsSources}. */
export interface DocumentsSourcesDeps {
  readonly repository: Pick<DocumentsRepository, 'findMany' | 'salesOf'>;
}

const hasCustomer = (document: Document): string | null => idOf(recordOf(document['counterpart'])['_id']);

/** The id of the customer of a sale. */
const saleCustomerOf = (sale: Document): string | null => idOf(recordOf(sale['customer'])['_id']);

/**
 * Builds the reader of the sources of an invoice.
 *
 * @param deps The reads of the documents and sales.
 */
export function createDocumentsSources(deps: DocumentsSourcesDeps): DocumentsSources {
  const { repository } = deps;
  return {
    resolve: async (principal, access, body) => {
      const kind: InvoiceSourceKind | null = body.fromDocumentId !== undefined ? 'fromDocument' : body.deliveryIds !== undefined ? 'deliveries' : body.saleIds !== undefined ? 'sales' : null;
      if (kind === null) {
        return null;
      }
      const ids: readonly ObjectId[] = body.fromDocumentId !== undefined ? [body.fromDocumentId] : (body.deliveryIds ?? body.saleIds)!;
      const filter = { $and: [salesPerimeter(principal.scope), { _id: { $in: [...ids] } }] };
      const found = kind === 'sales' ? await repository.salesOf(principal, access, filter, ids.length) : await repository.findMany(principal, access, filter, ids.length);
      const byId = new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), document]));
      const documents = ids.map((id) => byId.get(id.toHexString()));
      // The same answer whether a source does not exist, is of another group, is outside the perimeter, or is a sale that is not fiscal (the UM mode shows none of them).
      if (documents.some((document) => document === undefined || (kind === 'sales' && isNonFiscalSale(document)))) {
        throw new AppError('NOT_FOUND');
      }
      const sources = documents as Document[];
      const company = body.companyId.toHexString();
      const customer = (body.contactId as ObjectId).toHexString();
      const problems: ErrorDetail[] = [];
      const blocking: ErrorDetail[] = [];
      sources.forEach((source, index) => {
        const field = kind === 'fromDocument' ? 'fromDocumentId' : `${SOURCE_FIELDS[kind]}.${String(index)}`;
        const issue = (name: string): void => {
          problems.push({ field, issue: name });
        };
        if (kind === 'sales') {
          if (source['receiptType'] === 'invoice' || source['receiptType'] === 'partitioned') {
            issue('incorrect');
          } else if (source['fiscalState'] === 'canceled') {
            issue('canceled');
          } else if (source['fiscalState'] === 'refunded') {
            issue('refunded');
          } else if (!(amountOf(source['unpaid']) > 0)) {
            issue('paid');
          }
        } else if (kind === 'deliveries' ? source['type'] !== 'delivery' : !CONVERTIBLE_TYPES.includes(source['type'] as string)) {
          issue('incorrect');
        }
        if (idOf(source['companyId']) !== company) {
          issue('companyMismatch');
        }
        // A delivery note always has a customer; an estimate, a pro forma invoice or a sale may have none, and then it goes to any customer.
        const own = kind === 'sales' ? saleCustomerOf(source) : hasCustomer(source);
        if ((own !== null && own !== customer) || (own === null && kind === 'deliveries')) {
          issue('customerMismatch');
        }
        if (source['status'] === 'invoiced') {
          blocking.push({ field, issue: 'invoiced' });
        }
      });
      if (problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: problems });
      }
      return { kind, documents: sources, blocking };
    },
  };
}
