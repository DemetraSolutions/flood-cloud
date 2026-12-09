import type { ObjectId } from 'mongodb';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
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
  return {
    reset: async (principal, access, id, expected, client) => {
      const perimeter = salesPerimeter(principal.scope);
      const sale = await repository.findOne(principal, access, { $and: [perimeter, { _id: id, receiptType: { $ne: 'partitioned' }, sType: { $in: [false, null] } }] });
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
      const at = new Date(now());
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
  };
}
