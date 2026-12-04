import type { Document, ObjectId } from 'mongodb';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { NumberingService } from '../document-numbering/numbering.service.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import type { CalcAnomaly, CalcLine, CalcSummary, CalcTotals } from './documents.calc.ts';
import type { CreditChoice, CreditedLine, CreditNoteSummary, CreditOverview } from './documents.credit.ts';
import type { DocumentsCreditService } from './documents.credit.service.ts';
import { draftInvoiceOf, previewXmlOf } from './documents.invoice.ts';
import type { InvoiceXmlPreview } from './documents.invoice.ts';
import { amountOf, recordOf } from '../sales/sales.document.ts';
import { dateOf } from '../groups/catalogs/kit.ts';
import type { DocumentPreparer, PreparedInvoice } from './documents.prepare.ts';
import { SOURCE_FIELDS } from './documents.sources.service.ts';
import type { DocumentsSources, InvoiceSources } from './documents.sources.service.ts';
import { CREDIT_NOTE_DOCUMENT_TYPE } from './documents.write.schemas.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/**
 * The calculation preview of a document written by hand (`doc/Tasks.md` step DOC3a): it reads what the document would be made of and calculates it, and writes **nothing**: no number is consumed, no document, counter or log is written. The result is what the
 * creation (step DOC3b) will save, so the form shows the user the real prices, totals and number before he saves.
 *
 * @module
 */

/** A line of the preview: what the user sees of the line the engine calculated. */
export interface PreviewLine {
  readonly index: number;
  readonly productId: string | null;
  readonly timestampId: string | null;
  readonly code: string | null;
  /** The name in the language of the user. */
  readonly name: string | null;
  /** The quantity applied, and the one asked for when a limit of the price list cut it. */
  readonly quantity: number;
  readonly requestedQuantity: number;
  /** The quantity in the unit of load of an order that uses it, `null` otherwise. */
  readonly loadQuantity: number | null;
  /** Where the price comes from: the price list or the request. */
  readonly source: 'list' | 'explicit';
  readonly netPrice: number;
  readonly grossPrice: number;
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly discount: number;
  readonly netTotal: number;
  readonly grossTotal: number;
  /** A line that is not a product of the catalog. */
  readonly free: boolean;
}

/** The number a document would be given if it were saved now. */
export interface PreviewNumber {
  readonly value: number;
  /** The sectional, `''` for none. */
  readonly prefixSuffix: string;
  readonly prefixSuffixPosition: 'prefix' | 'suffix' | null;
  /** The number as printed (with the sectional where the company puts it). */
  readonly displayNumber: string;
  readonly year: number;
  /** Always `true`: the number is not reserved, another document may take it before this one is saved. */
  readonly indicative: true;
  readonly anomalies: readonly { readonly code: string }[];
}

/** The answer of the preview. */
export interface DocumentPreview {
  readonly type: DocumentBody['type'];
  readonly date: string;
  /** `private` or `company`; `null` when the document has no customer and the body did not say. */
  readonly customerType: 'private' | 'company' | null;
  /** The price list the prices come from; `null` when the group has none. */
  readonly priceListId: string | null;
  readonly lines: readonly PreviewLine[];
  readonly summary: readonly CalcSummary[];
  readonly totals: CalcTotals;
  readonly anomalies: readonly CalcAnomaly[];
  readonly number: PreviewNumber;
  /** The copy of the company the document would keep. */
  readonly company: Document;
  /** The copy of the customer the document would keep; `null` for none. */
  readonly counterpart: Document | null;
  /** What an invoice decided besides its lines (the document type, the split payment, whether it goes to the send queue, how the sale is paid); `null` for any other type. */
  readonly invoice: PreviewInvoice | null;
  /** What the invoice is made from; `null` when it gathers nothing. The lines of `lines` are the ones the server would copy (delivery notes, sales) or the ones of the request (estimate). */
  readonly sources: PreviewSources | null;
  /** What a credit note of an invoice takes back and what the invoice has credited already (step DOC5); `null` for any other document, and for a free credit note. */
  readonly credit: PreviewCredit | null;
  /** The anomalies of the electronic invoice of an invoice, as the detail of the saved document would show them (decisions 2 and 13 of 9-terdecies.2); `null` for any other type. */
  readonly xml: InvoiceXmlPreview | null;
}

/** One document or sale an invoice is made from, as the preview shows it. */
export interface PreviewSource {
  readonly id: string;
  /** The type of the document, or the type of receipt of a sale (`receipt`, `charge`). */
  readonly type: string | null;
  /** The number as printed: with the sectional of a document, `RRRR-NNNN` for the fiscal receipt of a sale; `null` for none. */
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly total: number;
  /** An invoice already gathered it: the invoice cannot be made while it is so. */
  readonly invoiced: boolean;
}

/** What an invoice is made from (step DOC4b), as the preview shows it. */
export interface PreviewSources {
  /** The field of the request that names the sources: `fromDocumentId`, `deliveryIds` or `saleIds`. */
  readonly field: 'fromDocumentId' | 'deliveryIds' | 'saleIds';
  /** The sources, in the order of the request. */
  readonly items: readonly PreviewSource[];
  /** What blocks the invoice now (`invoiced`, with the field of the request and the index of the source): the creation answers `409` for it. The other problems are the `422` of the preview itself. */
  readonly blocking: readonly ErrorDetail[];
}

/** What the preview says of a credit note of an invoice. */
export interface PreviewCredit {
  /** The invoice it corrects. */
  readonly fromDocumentId: string;
  /** The note the credit note gets: the one of the body, or the default `Riferimento fattura N del dd-mm-yyyy`. */
  readonly note: string;
  /** The lines of the invoice it takes back, with the quantity (all of them, in full, for a total credit note). */
  readonly selection: readonly CreditChoice[];
  /** For each line the invoice sold: the quantity invoiced, the quantity credited by the credit notes made already and the quantity still to credit. */
  readonly lines: readonly CreditedLine[];
  /** The credit notes the invoice has already (the newest first), each with its number, date and total. */
  readonly existing: readonly CreditNoteSummary[];
  /** `alreadyCredited` when the invoice has credit notes already: the creation is allowed all the same (two credit notes may be made at once), the warning is for the user. */
  readonly warnings: readonly 'alreadyCredited'[];
}

/** What the preview says of the choices of the server for an invoice. */
export type PreviewInvoice = Omit<PreparedInvoice, 'hub'>;

/** The preview of a document. */
export interface DocumentsPreviewService {
  /**
   * Calculates a document without saving it.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body. An invoice may name what it is made from (`fromDocumentId`, `deliveryIds`, `saleIds`).
   * @returns The calculated lines, the summary by tax rate and nature, the totals, the anomalies, the number the document would get (indicative) and the copies of the company and of the customer.
   * @throws {AppError} `VALIDATION_ERROR` (`422`): `companyId`, `placeId` or `contactId` `incorrect` (the same answer whether it does not exist, is of another group, is in the trash or is outside the perimeter of the caller); `priceListId` or `prefixSuffix`
   * `incorrect`; a source that is not of the type, company or customer of the invoice (`fromDocumentId`, `deliveryIds.N`, `saleIds.N`: `incorrect`, `companyMismatch`, `customerMismatch`, `canceled`, `refunded`, `paid`) and the lines the server could not copy (`records`, `adjustment`, `adjustmentMismatch`, `tooManyLines`); `NOT_FOUND` for a source that is not in the group or the perimeter of the caller; the problems of the lines (`lines.N.productId` `incorrect`, `priceMissing`…) and of the payments (`payments.details.N.iban` `incorrect`). `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  preview(principal: AuthPrincipal, access: GroupAccess, body: DocumentBody): Promise<DocumentPreview>;
}

/** Collaborators of {@link createDocumentsPreviewService}: the preparer that judges and calculates the body, and the numbering that says which number the document would get. */
export interface DocumentsPreviewDeps {
  readonly preparer: DocumentPreparer;
  /** The credit notes (step DOC5): prepared with the invoice they correct. */
  readonly credit: Pick<DocumentsCreditService, 'prepare'>;
  /** The reader of what an invoice is made from. */
  readonly sources: Pick<DocumentsSources, 'resolve'>;
  readonly numbering: Pick<NumberingService, 'previewNumber'>;
  /** Clock in epoch milliseconds: the day the electronic invoice is validated on. */
  readonly now: () => number;
}

/** The line as the preview shows it. */
function previewLineOf(line: CalcLine): PreviewLine {
  return {
    index: line.index,
    productId: line.product === null ? null : line.product.id.toHexString(),
    timestampId: line.timestampId,
    code: line.product !== null && typeof line.product.code === 'string' ? line.product.code : null,
    name: line.displayName,
    quantity: line.quantity,
    requestedQuantity: line.requestedQuantity,
    loadQuantity: line.loadQuantity,
    source: line.source,
    netPrice: line.price.price,
    grossPrice: line.price.taxed,
    taxRate: line.price.tax,
    taxNature: line.price.taxData.natura,
    discount: line.price.discount,
    netTotal: line.netTotal,
    grossTotal: line.grossTotal,
    free: line.product === null,
  };
}

/** The sources of an invoice as the preview shows them. */
function previewSourcesOf(sources: InvoiceSources): PreviewSources {
  return {
    field: SOURCE_FIELDS[sources.kind],
    items: sources.documents.map((source): PreviewSource => {
      const sale = sources.kind === 'sales';
      const receipt = recordOf(source['fiscalReceiptInfo']);
      const printed = [receipt['reportNumber'], receipt['number']].map((part) => (typeof part === 'number' || (typeof part === 'string' && part !== '') ? String(part).padStart(4, '0') : null));
      return {
        id: (source['_id'] as ObjectId).toHexString(),
        type: typeof (sale ? source['receiptType'] : source['type']) === 'string' ? ((sale ? source['receiptType'] : source['type']) as string) : null,
        displayNumber: sale ? (printed[0] !== null && printed[1] !== null ? `${printed[0]}-${printed[1]}` : null) : displayNumber(source['number'], source['prefixSuffix'], recordOf(source['company'])['invoicesPS']),
        date: dateOf(source['date']),
        total: amountOf(sale ? source['finalTotalCheckout'] : source['total']),
        invoiced: source['status'] === 'invoiced',
      };
    }),
    blocking: sources.blocking,
  };
}

/** The credit note of an invoice as the preview shows it. */
function previewCreditOf(invoice: Document, body: DocumentBody, chosen: readonly CreditChoice[], overview: CreditOverview): PreviewCredit {
  return {
    fromDocumentId: (invoice['_id'] as ObjectId).toHexString(),
    note: body.notes!,
    selection: chosen,
    lines: overview.lines,
    existing: overview.creditNotes,
    warnings: overview.creditNotes.length === 0 ? [] : ['alreadyCredited'],
  };
}

/**
 * Builds the preview service.
 *
 * @param deps The preparer and the numbering preview.
 */
export function createDocumentsPreviewService(deps: DocumentsPreviewDeps): DocumentsPreviewService {
  const { preparer, credit, numbering, now } = deps;
  const resolver = deps.sources;
  return {
    preview: async (principal, access, body) => {
      const isCredit = body.type === CREDIT_NOTE_DOCUMENT_TYPE;
      const sources = isCredit ? null : await resolver.resolve(principal, access, body);
      const made = isCredit ? await credit.prepare(principal, access, body) : null;
      const prepared = made === null ? await preparer.prepare(principal, access, body, sources) : made.prepared;
      const reservation = await numbering.previewNumber(principal, access, { companyId: body.companyId, placeId: body.placeId, series: body.type, date: body.date, ...(body.prefixSuffix === undefined ? {} : { prefixSuffix: body.prefixSuffix }) });
      const value = prepared.calculated;
      return {
        type: body.type,
        date: body.date.toISOString(),
        customerType: prepared.customerType,
        priceListId: prepared.priceListId,
        lines: value.lines.map(previewLineOf),
        summary: value.summary,
        totals: value.totals,
        anomalies: value.anomalies,
        number: {
          value: reservation.number,
          prefixSuffix: reservation.prefixSuffix,
          prefixSuffixPosition: reservation.prefixSuffixPosition,
          displayNumber: displayNumber(reservation.number, reservation.prefixSuffix, reservation.prefixSuffixPosition)!,
          year: reservation.year,
          indicative: true,
          anomalies: reservation.anomalies.map((anomaly) => ({ code: anomaly.code })),
        },
        company: prepared.company,
        counterpart: prepared.counterpart,
        invoice: prepared.invoice === null ? null : { documentType: prepared.invoice.documentType, splitPayment: prepared.invoice.splitPayment, queued: prepared.invoice.queued, payments: prepared.invoice.payments, amountDue: prepared.invoice.amountDue, warnings: prepared.invoice.warnings },
        credit: made === null || made.invoice === null ? null : previewCreditOf(made.invoice, made.body, made.chosen, made.overview!),
        sources: sources === null ? null : previewSourcesOf(sources),
        xml: prepared.invoice === null ? null : previewXmlOf(draftInvoiceOf(made === null ? body : made.body, prepared, { value: reservation.number, prefixSuffix: reservation.prefixSuffix }), now, made === null ? null : made.invoice),
      };
    },
  };
}
