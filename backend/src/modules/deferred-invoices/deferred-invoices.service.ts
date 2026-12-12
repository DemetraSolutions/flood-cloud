import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { ExportFormat, ExportRow, ExportSheet } from '../../shared/export/export-table.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorCode, ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { clearText } from '../contacts/contacts.document.ts';
import { PAYMENT_CONDITIONS, PAYMENT_METHODS } from '../documents/documents.write.schemas.ts';
import type { DocumentBody } from '../documents/documents.write.schemas.ts';
import type { DocumentsWriteService } from '../documents/documents.write.service.ts';
import type { SalesRepository } from '../sales/sales.repository.ts';
import { INVOICEABLE_RECEIPT_TYPES, either, salesConditions, salesPerimeter } from '../sales/sales.filters.ts';
import { idOf } from '../sales/sales.mapper.ts';
import { CANDIDATES_EXPORT_COLUMNS, CUSTOMERS_SHEET, NO_CUSTOMER_LABEL, candidateExportRow } from './deferred-invoices.export.ts';
import { decodeGroupCursor, encodeGroupCursor } from './deferred-invoices.cursor.ts';
import type { CandidateRow, DeferredInvoicesRepository, SourceHead } from './deferred-invoices.repository.ts';
import { CANDIDATES_DEFAULT_LIMIT, MAX_BATCH_GROUPS } from './deferred-invoices.schemas.ts';
import type { CandidatesExportQuery, CandidatesQuery, DeferredInvoiceGroup, DeferredInvoicesBody, DeferredSource, FromSalesBody } from './deferred-invoices.schemas.ts';

/**
 * The tool of the deferred and summary invoices (`doc/Tasks.md` step DOC12a, the legacy "Strumenti > Fatture riepilogative"): the receipts and the charges that were not collected and the delivery notes still to be invoiced, grouped by company and customer, and the creation in one request of one `TD24`
 * invoice for each group. The invoices are made by the service of the documents (step DOC4b), one transaction each: this service only reads the candidates, completes what the invoice needs that the group did not say (the point of sale and how the customer pays) and reports, for each group,
 * what happened. It never writes anything itself.
 *
 * @module
 */

/** The customer of a group, as the copy in the sources says it. */
export interface CandidateCustomer {
  readonly id: string;
  /** The company name, else the surname and the name; `null` when the copy has neither in clear. */
  readonly name: string | null;
  readonly type: 'company' | 'private' | null;
}

/** A group of sources that one invoice can gather. */
export interface CandidateGroup {
  readonly company: { readonly id: string; readonly name: string | null };
  readonly customer: CandidateCustomer;
  readonly count: number;
  /** The total of the sources: of the delivery notes, or of the receipts and the charges. */
  readonly total: number;
  /** What the sales left unpaid; `null` for the delivery notes. */
  readonly unpaid: number | null;
  /** The points of sale of the sources: the invoice needs one (`placeId` of the group), the only one the sources have when there is a single one. */
  readonly placeIds: readonly string[];
  readonly firstDate: string;
  readonly lastDate: string;
  /** The ids of the oldest sources, at most 100 (what one invoice gathers); `truncated` says there are more. */
  readonly ids: readonly string[];
  readonly truncated: boolean;
}

/** The sources of a company that have no customer: they cannot be invoiced until a customer is chosen, and then only receipts and charges (a delivery note always has one). */
export interface CandidateOrphans {
  readonly company: { readonly id: string; readonly name: string | null };
  readonly count: number;
  readonly total: number;
  readonly unpaid: number | null;
  readonly ids: readonly string[];
  readonly truncated: boolean;
  /** Whether a customer can be chosen for them (`false` for the delivery notes). */
  readonly assignable: boolean;
}

/** A page of candidates. */
export interface CandidatesResult {
  readonly source: DeferredSource;
  readonly from: string;
  readonly to: string;
  readonly groups: readonly CandidateGroup[];
  /** The sources with no customer, one entry per company (at most 50). */
  readonly withoutCustomer: readonly CandidateOrphans[];
  readonly page: { readonly limit: number; readonly next: string | null };
}

/** What a group that was invoiced says of its invoice. */
export interface InvoiceOutcome {
  readonly id: string;
  readonly number: number | null;
  readonly displayNumber: string | null;
  readonly documentType: string | null;
  readonly date: string | null;
  readonly total: number;
}

/** What went wrong with a group: the code and status of the error the creation of its invoice answered, with the details named after the group (`ids.2`). */
export interface GroupFailure {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: readonly ErrorDetail[];
}

/** The outcome of one group of the request. */
export interface GroupOutcome {
  /** The position of the group in the request. */
  readonly index: number;
  readonly companyId: string;
  readonly contactId: string;
  /** `created` (a new invoice), `existing` (the invoice an earlier attempt with the same key made) or `failed` (nothing was written for the group). */
  readonly status: 'created' | 'existing' | 'failed';
  readonly invoice: InvoiceOutcome | null;
  readonly error: GroupFailure | null;
}

/** The outcome of a request: one entry for each group, in order, and the counts. */
export interface BatchResult {
  readonly source: DeferredSource;
  readonly results: readonly GroupOutcome[];
  readonly summary: { readonly requested: number; readonly created: number; readonly existing: number; readonly failed: number };
}

/** Why a sale of a selection was not invoiced: it is not there for the caller (`notFound`, also another group, outside the perimeter or not fiscal), it is not a receipt or a charge (`notInvoiceable`), it was canceled or returned (`canceled`), it is already gathered in an invoice (`alreadyInvoiced`), it is paid (`collected`), it has no customer (`noCustomer`), or the invoice of its group could not be made (`failed`, the reason is in the group). */
export type SelectionIssue = 'notFound' | 'notInvoiceable' | 'canceled' | 'alreadyInvoiced' | 'collected' | 'noCustomer' | 'failed';

/** What became of one sale of a selection. */
export type SelectionResultItem = { readonly id: string; readonly outcome: 'invoiced'; readonly invoiceId: string } | { readonly id: string; readonly outcome: 'skipped'; readonly issue: SelectionIssue };

/** The invoice of one group of a selection: the outcome of the creation plus the kind of source and the sales it gathers. */
export interface SelectionGroupOutcome extends Omit<GroupOutcome, 'index'> {
  readonly source: Exclude<DeferredSource, 'deliveries'>;
  readonly saleIds: readonly string[];
}

/** The outcome of the creation from a selection: one result for each sale, in order, and one entry for each invoice attempted. */
export interface SelectionResult {
  readonly results: readonly SelectionResultItem[];
  readonly groups: readonly SelectionGroupOutcome[];
  readonly summary: { readonly requested: number; readonly invoiced: number; readonly skipped: number; readonly invoices: number };
}

/** Most customer rows one export holds; more is `413`. */
export const MAX_EXPORT_GROUPS = 20_000;

/** Groups read by the database at a time while an export is written. */
export const EXPORT_BATCH_GROUPS = 200;

/** An export that passed its checks: how many customer rows it has and its tables (one for the CSV, with the rows without a customer at the end; two for the XLSX), which read the database as they are consumed. */
export interface CandidatesExport {
  readonly total: number;
  readonly sheets: readonly ExportSheet[];
}

/** The tool of the deferred invoices. */
export interface DeferredInvoicesService {
  /**
   * The sources an invoice can gather, grouped by company and customer, inside the perimeter of the caller. A receipt or a charge must be fiscal, not canceled or returned, still to be paid and not invoiced (the rules of the `invoiceable` filter of the sales); a delivery note must not be invoiced.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param query The validated query.
   * @returns A page of groups, ordered by company and customer.
   * @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`); `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  candidates(principal: AuthPrincipal, access: GroupAccess, query: CandidatesQuery): Promise<CandidatesResult>;
  /**
   * The table of the candidates as a file: the same groups, in the same order and inside the same perimeter as {@link DeferredInvoicesService.candidates}, without pagination, a row for each customer and company. The CSV is one table with the sales without a customer at the end (customer
   * "Senza cliente", one row for each company); the XLSX has the worksheet "Clienti" and the worksheet "Senza cliente" with the same columns. The count and the perimeter are checked here, before the first byte.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param query The validated query.
   * @param format The format of the file: it only decides how the tables are cut.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when there are more than {@link MAX_EXPORT_GROUPS} customer rows; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  exportCandidates(principal: AuthPrincipal, access: GroupAccess, query: CandidatesExportQuery, format: ExportFormat): Promise<CandidatesExport>;
  /**
   * Makes one `TD24` invoice for each group, one after the other, each by the creation of the documents (its own transaction: a group that fails changes nothing and never stops the others). The point of sale is the one of the group, else the only one its sources have; the date is now unless
   * the group has one; the payments are the ones of the group, else a single payment with the conditions and the way of payment of the customer, for the whole amount due. A group whose invoice cannot be made is reported with the code and the details of the error.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request.
   * @param key The `Idempotency-Key` of the request: each group is made with a key derived from it and from its position, so a repetition after the record of the key expired finds the invoices already made and makes none.
   * @returns The outcome of every group.
   * @throws {AppError} `FORBIDDEN` without `sales:write` (an invoice is also a sale); nothing else: what goes wrong for a group is in its outcome.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: DeferredInvoicesBody, client: ClientContext, key: string): Promise<BatchResult>;
  /**
   * Makes the `TD24` invoices of a selection of receipts and charges: the sales are read inside the perimeter of the caller and judged one by one by the rules of the candidates (fiscal, a receipt or a charge, not canceled or returned, still to be paid, not gathered
   * yet, with a customer), the ones that pass are grouped by company, customer and kind, and each group is made by {@link DeferredInvoicesService.create} (one transaction each, a group that fails changes nothing and never stops the others). A sale that does not
   * pass is skipped with its reason; nothing about it is written. A selection that makes more than {@link MAX_BATCH_GROUPS} invoices is refused whole before anything is written.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request.
   * @param key The `Idempotency-Key` of the request: each group is made with a key derived from it, the kind and the position of the group, so a repetition finds the invoices already made.
   * @returns What became of each sale and of each group.
   * @throws {AppError} `FORBIDDEN` without `sales:write`; `VALIDATION_ERROR` (`ids`/`maximum`) when the sales that pass make more than {@link MAX_BATCH_GROUPS} invoices; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  createFromSales(principal: AuthPrincipal, access: GroupAccess, body: FromSalesBody, client: ClientContext, key: string): Promise<SelectionResult>;
}

/** Collaborators of {@link createDeferredInvoicesService}. */
export interface DeferredInvoicesDeps {
  readonly repository: DeferredInvoicesRepository;
  /** The names of the companies. */
  readonly sales: Pick<SalesRepository, 'names'>;
  /** The creation of an invoice (step DOC4b): the transaction, the numbering, the queue and the marks of the sources. */
  readonly documents: Pick<DocumentsWriteService, 'create'>;
  readonly logger: Logger;
  /** Clock in epoch milliseconds: the date of an invoice whose group has none. */
  readonly now: () => number;
  /** Limits of the export (tests lower them). */
  readonly limits?: { readonly maxExportGroups?: number; readonly batchGroups?: number };
}

/** The kind each source is read as: the `receiptType` of a sale, the `type` of a delivery note. */
const KIND_OF: Readonly<Record<DeferredSource, string>> = Object.freeze({ receipts: 'receipt', charges: 'charge', deliveries: 'delivery' });

const money = (value: number): number => Math.round(value * 100) / 100;

/** The filter of the candidates: the perimeter of the caller (the server decides it), the period, the narrowing of the request and what an invoice can gather. */
function candidatesFilter(scope: Scope, query: CandidatesQuery): Filter<Document> {
  const narrow = { ...(query.companyId === undefined ? {} : { companyId: query.companyId }), ...(query.placeId === undefined ? {} : { placeId: query.placeId }), ...(query.contactId === undefined ? {} : { contactId: query.contactId }) };
  if (query.source === 'deliveries') {
    const conditions: Filter<Document>[] = [{ type: 'delivery', status: { $ne: 'invoiced' } }, { date: { $type: 'date', $gte: query.from, $lt: query.to } }];
    if (narrow.companyId !== undefined) {
      conditions.push({ companyId: either(narrow.companyId) });
    }
    if (narrow.placeId !== undefined) {
      conditions.push({ placeId: either(narrow.placeId) });
    }
    if (narrow.contactId !== undefined) {
      conditions.push({ 'counterpart._id': either(narrow.contactId) });
    }
    return { $and: [salesPerimeter(scope), ...conditions] };
  }
  return { $and: [salesPerimeter(scope), ...salesConditions({ ...narrow, from: query.from, to: query.to, receiptType: KIND_OF[query.source] as 'receipt' | 'charge', invoiceable: 'true' })] };
}

/** The name of the customer from the copy the first source has. */
function customerNameOf(copy: CandidateRow['customerCopy']): string | null {
  const company = clearText(copy.companyName);
  const person = `${clearText(copy.surname)} ${clearText(copy.name)}`.trim();
  return company !== '' ? company : person === '' ? null : person;
}

/** The key one group is made with: derived from the key of the request and the position of the group, shaped like the keys of the clients. */
export function groupKeyOf(key: string, index: number): string {
  const hex = createHash('sha256').update(`deferred-invoices|${key}|${String(index)}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The details of an error as the group says them: the ids of the sources are `ids.N` whatever the kind of source. */
const detailsOfGroup = (details: readonly ErrorDetail[] | undefined): ErrorDetail[] => (details ?? []).map(({ field, issue }) => ({ field: field.replace(/^(?:saleIds|deliveryIds)(?=\.|$)/, 'ids'), issue }));

const invalid = (...details: ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details });

/**
 * Builds the tool of the deferred invoices.
 *
 * @param deps The reads, the creation of the documents and the clock.
 */
export function createDeferredInvoicesService(deps: DeferredInvoicesDeps): DeferredInvoicesService {
  const { repository, sales, documents, logger } = deps;
  const maxExport = deps.limits?.maxExportGroups ?? MAX_EXPORT_GROUPS;
  const batchSize = deps.limits?.batchGroups ?? EXPORT_BATCH_GROUPS;

  const companyNames = async (principal: AuthPrincipal, access: GroupAccess, rows: readonly CandidateRow[]): Promise<Map<string, string>> => {
    const ids = [...new Set(rows.map((row) => row.company))].map((id) => ObjectId.createFromHexString(id));
    return (await sales.names(principal, access, { companies: ids, places: [], categories: [] })).companies;
  };

  /** The point of sale of the invoice: the one the group names, else the only one its sources have. */
  const placeOf = (group: DeferredInvoiceGroup, heads: readonly SourceHead[]): ObjectId => {
    if (group.placeId !== undefined) {
      return group.placeId;
    }
    const places = new Set(heads.map((head) => idOf(head.placeId)));
    const [only] = places;
    if (places.size !== 1 || only === null || only === undefined) {
      throw invalid({ field: 'placeId', issue: 'required' });
    }
    return ObjectId.createFromHexString(only);
  };

  /** How the customer pays when the group does not say: one payment for the whole amount due, with the conditions and the way of payment of the contact. */
  const paymentsOf = async (principal: AuthPrincipal, access: GroupAccess, group: DeferredInvoiceGroup): Promise<NonNullable<DocumentBody['payments']>> => {
    if (group.payments !== undefined) {
      return group.payments;
    }
    const terms = await repository.paymentTerms(principal, access, group.contactId);
    if (terms === null) {
      throw invalid({ field: 'contactId', issue: 'incorrect' });
    }
    if (typeof terms.conditions !== 'string' || !PAYMENT_CONDITIONS.includes(terms.conditions) || typeof terms.method !== 'string' || !PAYMENT_METHODS.includes(terms.method)) {
      throw invalid({ field: 'payments', issue: 'required' });
    }
    return { conditions: terms.conditions, details: [{ method: terms.method }] };
  };

  /** Makes the invoice of one group: the sources are checked for what the invoice cannot tell (their kind, their point of sale), then the creation of the documents judges and writes everything else. */
  const invoiceOf = async (principal: AuthPrincipal, access: GroupAccess, source: DeferredSource, group: DeferredInvoiceGroup, client: ClientContext, key: string): Promise<{ readonly created: boolean; readonly invoice: InvoiceOutcome }> => {
    // A sale that is not fiscal is never read here: the creation of the documents answers `404` for it, and a kind or a point of sale judged first would tell that it exists (the UM mode shows none of them).
    const fiscal: Filter<Document>[] = source === 'deliveries' ? [] : [{ sType: { $in: [false, null] } }];
    const heads = await repository.heads(principal, access, source, { $and: [salesPerimeter(principal.scope), { _id: { $in: [...group.ids] } }, ...fiscal] }, group.ids.length);
    // The same answer whether a source does not exist, is of another group, is outside the perimeter of the caller or is a sale that is not fiscal.
    if (heads.length !== group.ids.length) {
      throw new AppError('NOT_FOUND');
    }
    const kinds = new Map(heads.map((head) => [head.id.toHexString(), head.kind]));
    const wrong = group.ids.flatMap((id, index) => (kinds.get(id.toHexString()) === KIND_OF[source] ? [] : [{ field: `ids.${String(index)}`, issue: 'incorrect' }]));
    if (wrong.length > 0) {
      throw invalid(...wrong);
    }
    const placeId = placeOf(group, heads);
    const payments = await paymentsOf(principal, access, group);
    const body: DocumentBody = {
      type: 'invoice',
      companyId: group.companyId,
      placeId,
      date: group.date ?? new Date(deps.now()),
      contactId: group.contactId,
      documentType: 'TD24',
      payments,
      ...(source === 'deliveries' ? { deliveryIds: [...group.ids] } : { saleIds: [...group.ids] }),
      ...(group.prefixSuffix === undefined ? {} : { prefixSuffix: group.prefixSuffix }),
    };
    const made = await documents.create(principal, access, body, client, key);
    const { detail } = made;
    return { created: made.created, invoice: { id: detail.id, number: detail.number, displayNumber: detail.displayNumber, documentType: detail.documentType, date: detail.date, total: detail.totals.total } };
  };

  const service: DeferredInvoicesService = {
    candidates: async (principal, access, query) => {
      const limit = query.limit ?? CANDIDATES_DEFAULT_LIMIT;
      const after = query.cursor === undefined ? null : decodeGroupCursor(query.cursor);
      const read = await repository.candidates(principal, access, query.source, candidatesFilter(principal.scope, query), after, limit + 1);
      const page = read.groups.slice(0, limit);
      const names = await companyNames(principal, access, [...page, ...read.withoutCustomer]);
      const last = read.groups[limit - 1]!;
      const companyOf = (row: CandidateRow) => ({ id: row.company, name: names.get(row.company) ?? null });
      const unpaidOf = (row: CandidateRow): number | null => (query.source === 'deliveries' ? null : money(row.unpaid));
      return {
        source: query.source,
        from: query.from.toISOString(),
        to: query.to.toISOString(),
        groups: page.map((row) => ({
          company: companyOf(row),
          customer: { id: row.customer as string, name: customerNameOf(row.customerCopy), type: row.customerCopy.type === 2 ? 'company' : row.customerCopy.type === 1 ? 'private' : null },
          count: row.count,
          total: money(row.total),
          unpaid: unpaidOf(row),
          placeIds: [...row.placeIds].sort(),
          firstDate: row.firstDate.toISOString(),
          lastDate: row.lastDate.toISOString(),
          ids: row.ids.map((id) => id.toHexString()),
          truncated: row.count > row.ids.length,
        })),
        withoutCustomer: read.withoutCustomer.map((row) => ({
          company: companyOf(row),
          count: row.count,
          total: money(row.total),
          unpaid: unpaidOf(row),
          ids: row.ids.map((id) => id.toHexString()),
          truncated: row.count > row.ids.length,
          assignable: query.source !== 'deliveries',
        })),
        page: { limit, next: read.groups.length > limit ? encodeGroupCursor({ company: last.company, customer: last.customer as string }) : null },
      };
    },

    exportCandidates: async (principal, access, query, format) => {
      const filter = candidatesFilter(principal.scope, query);
      const total = await repository.countGroups(principal, access, query.source, filter, maxExport);
      if (total > maxExport) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExport)} customers: narrow the filters` });
      }
      /** The rows of a batch, with the names of its companies and points of sale read together. */
      const rowsOf = async (rows: readonly CandidateRow[], label: (row: CandidateRow) => string | null): Promise<ExportRow[]> => {
        const companies = [...new Set(rows.map((row) => row.company))].map((id) => ObjectId.createFromHexString(id));
        const places = [...new Set(rows.flatMap((row) => row.placeIds))].map((id) => ObjectId.createFromHexString(id));
        const names = await sales.names(principal, access, { companies, places, categories: [] });
        return rows.map((row) => candidateExportRow(row, query.source, label(row), names));
      };
      // One aggregation read as the file is written (the count was made before: groups added since then must not make the file larger than the limit).
      const customers = async function* (): AsyncGenerator<ExportRow[]> {
        for await (const kept of repository.streamGroups(principal, access, query.source, filter, maxExport, batchSize)) {
          yield await rowsOf(kept, (row) => customerNameOf(row.customerCopy));
        }
      };
      /** The sales without a customer: one row for each company (the read gives them with any page, so one group is asked for). */
      const orphans = async function* (): AsyncGenerator<ExportRow[]> {
        const { withoutCustomer } = await repository.candidates(principal, access, query.source, filter, null, 1);
        if (withoutCustomer.length > 0) {
          yield await rowsOf(withoutCustomer, () => NO_CUSTOMER_LABEL);
        }
      };
      const columns = CANDIDATES_EXPORT_COLUMNS;
      if (format === 'xlsx') {
        return { total, sheets: [{ name: CUSTOMERS_SHEET, columns, batches: customers }, { name: NO_CUSTOMER_LABEL, columns, batches: orphans }] };
      }
      return {
        total,
        sheets: [
          {
            name: CUSTOMERS_SHEET,
            columns,
            batches: async function* () {
              yield* customers();
              yield* orphans();
            },
          },
        ],
      };
    },

    create: async (principal, access, body, client, key) => {
      if (!hasPermission(principal, 'sales:write')) {
        throw new AppError('FORBIDDEN');
      }
      const results: GroupOutcome[] = [];
      for (const [index, group] of body.groups.entries()) {
        const named = { index, companyId: group.companyId.toHexString(), contactId: group.contactId.toHexString() };
        try {
          const made = await invoiceOf(principal, access, body.source, group, client, groupKeyOf(key, index));
          results.push({ ...named, status: made.created ? 'created' : 'existing', invoice: made.invoice, error: null });
        } catch (error) {
          if (!(error instanceof AppError)) {
            // Whatever it is, the groups already made are reported: the request answers, and the failure is in the log.
            logger.error('the invoice of a group of the deferred invoices failed', { error });
          }
          const failure: GroupFailure = error instanceof AppError ? { code: error.code, status: error.status, details: detailsOfGroup(error.details) } : { code: 'INTERNAL_ERROR', status: 500, details: [] };
          results.push({ ...named, status: 'failed', invoice: null, error: failure });
        }
      }
      const count = (status: GroupOutcome['status']): number => results.filter((result) => result.status === status).length;
      return { source: body.source, results, summary: { requested: results.length, created: count('created'), existing: count('existing'), failed: count('failed') } };
    },

    createFromSales: async (principal, access, body, client, key) => {
      if (!hasPermission(principal, 'sales:write')) {
        throw new AppError('FORBIDDEN');
      }
      const ids = [...new Map(body.ids.map((id) => [id.toHexString(), id])).values()];
      // The same filter the reset of the sales and the creation use: a sale that is not fiscal or the parent bill of a split table is never found, whatever its state.
      const found = new Map((await repository.selection(principal, access, { $and: [salesPerimeter(principal.scope), { _id: { $in: ids }, receiptType: { $ne: 'partitioned' }, sType: { $in: [false, null] } }] }, ids.length)).map((sale) => [sale.id.toHexString(), sale]));
      const issues = new Map<string, SelectionIssue>();
      const groups = new Map<string, { source: Exclude<DeferredSource, 'deliveries'>; company: string; customer: string; ids: ObjectId[] }>();
      for (const id of ids) {
        const sale = found.get(id.toHexString());
        const company = sale === undefined ? null : idOf(sale.company);
        const customer = sale === undefined ? null : idOf(sale.customer);
        const issue: SelectionIssue | null =
          sale === undefined
            ? 'notFound'
            : !(INVOICEABLE_RECEIPT_TYPES as readonly unknown[]).includes(sale.receiptType) || company === null
              ? 'notInvoiceable'
              : sale.fiscalState === 'canceled' || sale.fiscalState === 'refunded'
                ? 'canceled'
                : sale.status === 'invoiced'
                  ? 'alreadyInvoiced'
                  : typeof sale.unpaid !== 'number' || !(sale.unpaid > 0)
                    ? 'collected'
                    : customer === null
                      ? 'noCustomer'
                      : null;
        if (issue !== null) {
          issues.set(id.toHexString(), issue);
          continue;
        }
        const source = sale!.receiptType === 'charge' ? 'charges' : 'receipts';
        const groupKey = `${source}|${company!}|${customer!}`;
        const group = groups.get(groupKey) ?? { source, company: company!, customer: customer!, ids: [] };
        group.ids.push(id);
        groups.set(groupKey, group);
      }
      if (groups.size > MAX_BATCH_GROUPS) {
        throw invalid({ field: 'ids', issue: 'maximum' });
      }
      const outcomes: SelectionGroupOutcome[] = [];
      for (const source of ['receipts', 'charges'] as const) {
        const ofSource = [...groups.values()].filter((group) => group.source === source);
        if (ofSource.length === 0) {
          continue;
        }
        const made = await service.create(
          principal,
          access,
          {
            source,
            groups: ofSource.map((group) => ({
              companyId: ObjectId.createFromHexString(group.company),
              contactId: ObjectId.createFromHexString(group.customer),
              ids: group.ids,
              ...(body.placeId === undefined ? {} : { placeId: body.placeId }),
              ...(body.prefixSuffix === undefined ? {} : { prefixSuffix: body.prefixSuffix }),
              ...(body.date === undefined ? {} : { date: body.date }),
            })),
          },
          client,
          `${key}|${source}`,
        );
        for (const [position, result] of made.results.entries()) {
          const { index: _index, ...rest } = result;
          outcomes.push({ ...rest, source, saleIds: ofSource[position]!.ids.map((id) => id.toHexString()) });
        }
      }
      const invoiceOfSale = new Map<string, string>();
      for (const outcome of outcomes) {
        for (const id of outcome.saleIds) {
          if (outcome.invoice === null) {
            issues.set(id, 'failed');
          } else {
            invoiceOfSale.set(id, outcome.invoice.id);
          }
        }
      }
      const results: SelectionResultItem[] = ids.map((id) => {
        const hex = id.toHexString();
        const invoiceId = invoiceOfSale.get(hex);
        return invoiceId === undefined ? { id: hex, outcome: 'skipped', issue: issues.get(hex)! } : { id: hex, outcome: 'invoiced', invoiceId };
      });
      const invoiced = invoiceOfSale.size;
      return { results, groups: outcomes, summary: { requested: ids.length, invoiced, skipped: ids.length - invoiced, invoices: outcomes.filter((outcome) => outcome.invoice !== null).length } };
    },
  };
  return service;
}
