import type { Document, Filter } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { xlsxChunks } from '../../shared/xlsx/writer.ts';
import { recordsFilter } from '../pos-records/pos-records.filters.ts';
import { POS_RECORD_SPECS } from '../pos-records/pos-records.kinds.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import { CLOSURE_REPORT_PROJECTION, classifyClosure, deviceKey, parseClosure } from './receipts-invoices.closures.ts';
import type { ParsedClosure } from './receipts-invoices.closures.ts';
import { computeReport } from './receipts-invoices.compute.ts';
import type { PlaceInfo, Report } from './receipts-invoices.compute.ts';
import { DEFAULT_TIME_ZONE, monthWindow, timeZoneOf } from './receipts-invoices.days.ts';
import { parseDocument, receiptReferences } from './receipts-invoices.documents.ts';
import type { ParsedDocument } from './receipts-invoices.documents.ts';
import { placeVariants } from './receipts-invoices.repository.ts';
import type { ReceiptsInvoicesRepository } from './receipts-invoices.repository.ts';
import type { ReceiptsInvoicesQuery } from './receipts-invoices.schemas.ts';
import { addSaleReceipt, addSaleRefunds } from './receipts-invoices.sales.ts';
import type { ZStore } from './receipts-invoices.sales.ts';
import { reportSheets } from './receipts-invoices.xlsx.ts';

/** Most closures a report reads: more is `413` (narrow the company or the place). */
export const MAX_REPORT_CLOSURES = 20_000;

/** Most sales a report reads with their lines (only the printers whose closures carry the amount alone). */
export const MAX_REPORT_SALES = 300_000;

/** Most invoices and credit notes a report reads, and most receipts the invoices gathered. */
export const MAX_REPORT_DOCUMENTS = 50_000;

/** Receipts are read from this long before the month: the closure of the first days may hold the receipts of the days before. */
const RECEIPTS_LOOKBACK_MS = 3 * 86_400_000;

/** A refund is looked for on sales up to this long before the month: a receipt refunded after more than two weeks is not found. */
export const REFUND_LOOKBACK_MS = 14 * 86_400_000;

/** The limits of the reads (tests lower them). */
export interface ReceiptsInvoicesLimits {
  readonly closures?: number;
  readonly sales?: number;
  readonly documents?: number;
}

/** Dependencies of {@link createReceiptsInvoicesService}. */
export interface ReceiptsInvoicesDeps {
  readonly repository: ReceiptsInvoicesRepository;
  readonly limits?: ReceiptsInvoicesLimits;
}

/** A workbook ready to be sent. */
export interface ReportWorkbook {
  readonly fileName: string;
  readonly chunks: AsyncGenerator<Buffer>;
}

/** The report "receipts and invoices" of a group (step DOC11a). */
export interface ReceiptsInvoicesService {
  /**
   * The report of a month, calculated by the server from the closures, the receipts and the documents of the group within the perimeter of the caller.
   *
   * @param principal The authenticated caller (the route requires `documents:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when a read holds more than its limit (narrow the company or the place); `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  report(principal: AuthPrincipal, access: GroupAccess, query: ReceiptsInvoicesQuery): Promise<Report>;
  /**
   * The same report as an `.xlsx` workbook, one worksheet per place. The workbook is built only from the calculated report.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} As {@link ReceiptsInvoicesService.report}.
   */
  workbook(principal: AuthPrincipal, access: GroupAccess, query: ReceiptsInvoicesQuery): Promise<ReportWorkbook>;
}

/** Throws `413` when a read holds more than it may. */
function within(count: number, limit: number, what: string): void {
  if (count > limit) {
    throw new AppError('PAYLOAD_TOO_LARGE', { message: `The report reads more than ${String(limit)} ${what}: narrow the company or the place` });
  }
}

/**
 * Reads the receipts and refunds (with their lines) of the printers whose closures carry the amount alone, which are the only ones whose breakdown is rebuilt.
 *
 * @param repository The reads.
 * @param limits The limits of the reads.
 * @param principal The caller.
 * @param access Verified access to the group.
 * @param closures The closures of the month, read.
 * @param window The period read.
 * @throws {AppError} `PAYLOAD_TOO_LARGE` when a read holds more than its limit; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
 */
export async function loadZStore(repository: ReceiptsInvoicesRepository, limits: Required<ReceiptsInvoicesLimits>, principal: AuthPrincipal, access: GroupAccess, closures: readonly ParsedClosure[], window: { readonly from: Date; readonly to: Date }): Promise<ZStore> {
  const zStore: ZStore = new Map();
  const rebuilt = new Set(closures.map((closure) => classifyClosure(closure)).filter((closure) => closure.state === 'amountOnly').map((closure) => deviceKey(closure.placeId, closure.serial)));
  if (rebuilt.size === 0) {
    return zStore;
  }
  const receiptsFrom = new Date(window.from.getTime() - RECEIPTS_LOOKBACK_MS);
  const devices = [...rebuilt].map((key) => {
    const [place, ...serial] = key.split('|');
    return { place: place!, serial: serial.join('|') };
  });
  const serials = [...new Set(devices.flatMap((device) => (device.serial === '' ? [null, ''] : [device.serial])))];
  const condition: Filter<Document> = {
    $and: [
      salesPerimeter(principal.scope),
      { placeId: { $in: placeVariants([...new Set(devices.map((device) => device.place))]) } },
      { 'device.settings.serialNumber': { $in: serials } },
      { date: { $type: 'date', $gte: new Date(window.from.getTime() - REFUND_LOOKBACK_MS), $lt: window.to } },
    ],
  };
  let count = 0;
  for await (const sale of repository.sales(principal, access, condition, limits.sales)) {
    count += 1;
    within(count, limits.sales, 'sales');
    if (rebuilt.has(deviceKey(sale.p, sale.s))) {
      addSaleReceipt(zStore, sale, receiptsFrom);
      addSaleRefunds(zStore, sale, { from: receiptsFrom, to: window.to });
    }
  }
  return zStore;
}

/** The limits of the reads of the report, by default. */
export const DEFAULT_LIMITS: Required<ReceiptsInvoicesLimits> = { closures: MAX_REPORT_CLOSURES, sales: MAX_REPORT_SALES, documents: MAX_REPORT_DOCUMENTS };

/**
 * Builds the service of the report.
 *
 * @param deps The repository and, for the tests, the limits.
 */
export function createReceiptsInvoicesService(deps: ReceiptsInvoicesDeps): ReceiptsInvoicesService {
  const { repository } = deps;
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };

  const report = async (principal: AuthPrincipal, access: GroupAccess, query: ReceiptsInvoicesQuery): Promise<Report> => {
    const window = monthWindow(query.month);
    const filters = { from: window.from, to: window.to, companyId: query.companyId, placeId: query.placeId };
    const closureDocuments = await repository.closures(principal, access, recordsFilter(principal.scope, POS_RECORD_SPECS.closure, filters, null), CLOSURE_REPORT_PROJECTION, limits.closures);
    within(closureDocuments.length, limits.closures, 'closures');
    const closures = closureDocuments.flatMap((document) => parseClosure(document) ?? []);
    // The perimeter of the caller and the filters of the request, which only narrow it (the same for the invoices of the month and for the ones that refer to receipts).
    const scope: Filter<Document>[] = [
      salesPerimeter(principal.scope),
      ...(query.companyId === undefined ? [] : [{ companyId: either(query.companyId) }]),
      ...(query.placeId === undefined ? [] : [{ placeId: either(query.placeId) }]),
    ];
    const documentRows = await repository.documents(principal, access, { $and: [...scope, { type: { $in: ['invoice', 'credit-note'] } }, { date: { $type: 'date', $gte: window.from, $lt: window.to } }] }, limits.documents);
    within(documentRows.length, limits.documents, 'invoices');
    const documents: ParsedDocument[] = documentRows.flatMap((document) => parseDocument(document) ?? []);
    const zStore = await loadZStore(repository, limits, principal, access, closures, window);
    // The receipts an invoice gathers are told by its lines: the invoices issued from the start of the month (the ones of the next months included) are read.
    const referenceRows = await repository.receiptReferences(principal, access, { $and: [...scope, { type: 'invoice' }, { date: { $type: 'date', $gte: window.from } }] }, limits.documents);
    within(referenceRows.length, limits.documents, 'invoices');
    const gathered = referenceRows.flatMap((row) => receiptReferences(row));
    const placeIds = [...new Set([...closures.map((closure) => closure.placeId), ...documents.flatMap((document) => document.placeId ?? [])])];
    const found = placeIds.length === 0 ? new Map() : await repository.places(principal, access, placeIds);
    const places = new Map<string, PlaceInfo>(placeIds.map((id) => [id, { id, name: found.get(id)?.name ?? null, timeZone: timeZoneOf(found.get(id)?.timezone ?? DEFAULT_TIME_ZONE) }]));
    return computeReport({ month: query.month, places, closures, zStore, gathered, documents });
  };

  return {
    report,
    workbook: async (principal, access, query) => {
      const calculated = await report(principal, access, query);
      return { fileName: `receipts-invoices_${query.month}.xlsx`, chunks: xlsxChunks(reportSheets(calculated)) };
    },
  };
}
