import type { Document, Filter, ObjectId } from 'mongodb';
import type { Scope } from '../../shared/security/scope/scope.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import type { PosRecordSpec } from './pos-records.kinds.ts';

/** The filters a list of closures, shifts or work shifts may carry, after validation (each kind has the ones that mean something for it). */
export interface PosRecordFilters {
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly companyId?: ObjectId | undefined;
  readonly placeId?: ObjectId | undefined;
  readonly userId?: ObjectId | undefined;
  /** Shifts: `true` only the closed ones, `false` only the others. */
  readonly closed?: 'true' | 'false' | undefined;
  /** Work shifts: `true` only the ones still open, `false` only the ended ones. */
  readonly open?: 'true' | 'false' | undefined;
}

/**
 * The whole condition of a read of a list: the perimeter of the caller (decided by the server from the authentication, the one of the sales), the filters of the request, which can only narrow it, and, for a page after the first, the position after the cursor (older, or the same
 * instant with a smaller id). A record with no valid date, or an `_id` that is not an `ObjectId`, is never read: the lists are ordered by date and a detail is asked by id.
 *
 * @param scope Scope of the caller.
 * @param spec The kind of record.
 * @param filters The validated filters.
 * @param after Where the page continues from, `null` for the first page.
 */
export function recordsFilter(scope: Scope, spec: PosRecordSpec, filters: PosRecordFilters, after: SalesCursor | null): Filter<Document> {
  const conditions: Filter<Document>[] = [
    salesPerimeter(scope),
    { _id: { $type: 'objectId' } },
    { [spec.dateField]: { $type: 'date', ...(filters.from === undefined ? {} : { $gte: filters.from }), ...(filters.to === undefined ? {} : { $lt: filters.to }) } },
  ];
  if (filters.companyId !== undefined) {
    conditions.push({ companyId: either(filters.companyId) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.userId !== undefined) {
    conditions.push({ userId: either(filters.userId) });
  }
  if (filters.closed !== undefined) {
    conditions.push({ closed: filters.closed === 'true' ? true : { $ne: true } });
  }
  if (filters.open !== undefined) {
    conditions.push({ end: filters.open === 'true' ? { $not: { $type: 'date' } } : { $type: 'date' } });
  }
  if (after !== null) {
    conditions.push({ $or: [{ [spec.dateField]: { $lt: after.date } }, { [spec.dateField]: after.date, _id: { $lt: after.id } }] });
  }
  return { $and: conditions };
}
