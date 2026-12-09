import type { Document, Filter, ObjectId } from 'mongodb';
import type { Scope } from '../../shared/security/scope/scope.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';

/** The filters of the report of the meal vouchers, after validation. */
export interface TicketsFilters {
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly companyId?: ObjectId | undefined;
  readonly placeId?: ObjectId | undefined;
  readonly supplierId?: string | undefined;
}

/**
 * The sales the report of the meal vouchers counts: the ones of the perimeter of the caller (decided by the server from the authentication) and of the period (`from` included, `to` excluded) that were paid, in part at least, with meal vouchers (`ticketsAmount` above zero). The
 * sales that never happened for the fiscal records are left out, which the legacy page counted: the canceled ones, the ones that are not fiscal (`sType`, in doubt a sale is not fiscal) and the parent bill of a split table (its children carry the payment). A refunded sale is counted: the vouchers
 * were taken, and its refund is shown on its own.
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 * @param after Where the page continues from, `null` for the first page and for the summary.
 */
export function ticketsFilter(scope: Scope, filters: TicketsFilters, after: SalesCursor | null = null): Filter<Document> {
  const conditions: Filter<Document>[] = [
    salesPerimeter(scope),
    { date: { $type: 'date', ...(filters.from === undefined ? {} : { $gte: filters.from }), ...(filters.to === undefined ? {} : { $lt: filters.to }) } },
    { receiptType: { $ne: 'partitioned' } },
    { fiscalState: { $ne: 'canceled' } },
    { sType: { $in: [false, null] } },
    { ticketsAmount: { $gt: 0 } },
  ];
  if (filters.companyId !== undefined) {
    conditions.push({ companyId: either(filters.companyId) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.supplierId !== undefined) {
    conditions.push({ 'tickets.id': filters.supplierId });
  }
  if (after !== null) {
    conditions.push({ $or: [{ date: { $lt: after.date } }, { date: after.date, _id: { $lt: after.id } }] });
  }
  return { $and: conditions };
}
