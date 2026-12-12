import type { ObjectId } from 'mongodb';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { bulkEach } from '../../shared/bulk/bulk.ts';
import type { BulkResults } from '../../shared/bulk/bulk.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import { amountOf, versionOf } from './sales.document.ts';
import { INVOICEABLE_RECEIPT_TYPES, salesPerimeter } from './sales.filters.ts';
import type { SalesRepository } from './sales.repository.ts';
import type { SalesWriteRepository } from './sales.write.repository.ts';

/** The answer to the reset of the "invoiced" state of a sale. */
export interface SaleInvoicingReset {
  readonly id: string;
  /** The sale is no longer gathered in an invoice: it can be gathered again. */
  readonly invoiced: false;
  /** The new version of the sale (its `ETag`). */
  readonly version: string;
}

/** The reset of the "invoiced" state of the sales (step DOC9a, decision 12 of step DOC). */
export interface SalesInvoicingService {
  /**
   * Resets the "invoiced" state of a receipt or of a charge that a summary invoice gathered, so it can be gathered again (the way out of a mistake, or of an invoice that was refused). Nothing else of the sale changes, and the invoice that gathered it is not touched. The
   * sale is read inside the perimeter of the caller and the write is conditional on the version the caller read and on the sale still being gathered, so two resets never both win. A sale that is not fiscal is never found here: it cannot be gathered.
   *
   * @param principal The authenticated caller (the route already requires `documents:write`).
   * @param access Verified access to the group.
   * @param id Id of the sale.
   * @param expected The version of the sale the caller read (`If-Match`).
   * @param client The request context, for the activity log.
   * @throws {AppError} `NOT_FOUND` when the sale does not exist, is of another group, is outside the perimeter of the caller, is the parent bill of a split table or is not fiscal; `PRECONDITION_FAILED` when the version is not the current one (also when the
   * sale changed while it was being reset); `CONFLICT` (`receiptType`/`notAllowed` for an invoice, `status`/`notInvoiced` for a sale that is not gathered); `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  reset(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<SaleInvoicingReset>;
  /**
   * Resets the "invoiced" state of several sales, each exactly as {@link SalesInvoicingService.reset} does (perimeter, kind, state, conditional write, activity entry), with the version read just now instead of an `If-Match` (the write still checks it
   * atomically, so a sale changed in between is `conflict`). A refusal skips the item and never aborts the others.
   *
   * @param ids 1 to 100 sales; repeated ids are processed once.
   * @returns One result per distinct id, in order: `reset`, or `skipped` with an issue ({@link SaleResetIssue}).
   * @throws {AppError} `SERVICE_UNAVAILABLE` on a read that exceeds its time limit (a fault, not a refusal of one item).
   */
  resetMany(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[], client: ClientContext): Promise<BulkResults<'reset', SaleResetIssue>>;
}

/** Why a sale of the bulk reset was skipped. */
export type SaleResetIssue = 'notFound' | 'forbidden' | 'notAllowed' | 'notInvoiced' | 'conflict';

/**
 * The reason an error of the single reset means that a sale is skipped, or `null` for a fault.
 *
 * @param error What the single reset threw.
 */
export function resetIssueOf(error: unknown): SaleResetIssue | null {
  if (!(error instanceof AppError)) {
    return null;
  }
  switch (error.code) {
    case 'NOT_FOUND':
      return 'notFound';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'PRECONDITION_FAILED':
      return 'conflict';
    case 'CONFLICT':
      return error.details?.[0]?.field === 'receiptType' ? 'notAllowed' : error.details?.[0]?.field === 'status' ? 'notInvoiced' : null;
    default:
      return null;
  }
}

/** Collaborators of {@link createSalesInvoicingService}. */
export interface SalesInvoicingDeps {
  /** The read of the sale. */
  readonly repository: Pick<SalesRepository, 'findOne'>;
  /** The conditional write. */
  readonly writer: Pick<SalesWriteRepository, 'resetInvoiced'>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the service of the reset of the "invoiced" state of the sales. The activity log entry (`sale.invoicingReset`, with the kind of the sale and its total) is written after the change; a failure to write it is logged and never undoes the reset.
 *
 * @param deps Reads, write, activity log, logger and clock.
 */
export function createSalesInvoicingService(deps: SalesInvoicingDeps): SalesInvoicingService {
  const { repository, writer, activityLog, logger, now } = deps;
  /** The sale as the single reset reads it (same filter, so the same `404` for what it never finds). */
  const findSale = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId) =>
    repository.findOne(principal, access, { $and: [salesPerimeter(principal.scope), { _id: id, receiptType: { $ne: 'partitioned' }, sType: { $in: [false, null] } }] });
  const service: SalesInvoicingService = {
    reset: async (principal, access, id, expected, client) => {
      const perimeter = salesPerimeter(principal.scope);
      const sale = await findSale(principal, access, id);
      if (sale === null) {
        throw new AppError('NOT_FOUND');
      }
      if (versionOf(sale) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      if (!(INVOICEABLE_RECEIPT_TYPES as readonly unknown[]).includes(sale['receiptType'])) {
        throw new AppError('CONFLICT', { details: [{ field: 'receiptType', issue: 'notAllowed' }] });
      }
      if (sale['status'] !== 'invoiced') {
        throw new AppError('CONFLICT', { details: [{ field: 'status', issue: 'notInvoiced' }] });
      }
      // The version follows `updateDate`: a reset in the same millisecond as the last write must still give a new one.
      const previous = sale['updateDate'] instanceof Date ? sale['updateDate'].getTime() : Number.NEGATIVE_INFINITY;
      const at = new Date(Math.max(now(), previous + 1));
      if (!(await writer.resetInvoiced(principal, access, perimeter, id, sale['updateDate'], at))) {
        throw new AppError('PRECONDITION_FAILED');
      }
      try {
        await recordDataChange(activityLog, {
          action: 'sale.invoicingReset',
          actor: actorOfCaller(principal),
          groupId: access.groupId,
          resource: { type: 'sale', id: id.toHexString() },
          before: undefined,
          after: undefined,
          requestId: client.requestId,
          ...(client.ip === null ? {} : { ip: client.ip }),
          metadata: { receiptType: String(sale['receiptType']), total: amountOf(sale['finalTotalCheckout']) },
        });
      } catch (error) {
        logger.error('recording the activity of a sale failed', { error });
      }
      return { id: id.toHexString(), invoiced: false, version: versionOf({ ...sale, updateDate: at }) };
    },

    resetMany: (principal, access, ids, client) =>
      bulkEach(
        ids,
        'reset',
        async (id) => {
          const sale = await findSale(principal, access, id);
          if (sale === null) {
            throw new AppError('NOT_FOUND');
          }
          await service.reset(principal, access, id, versionOf(sale), client);
        },
        resetIssueOf,
      ),
  };
  return service;
}
