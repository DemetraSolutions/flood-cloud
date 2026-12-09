import type { Document, Filter } from 'mongodb';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import type { MovementFilters } from './warehouse.schemas.ts';

/**
 * The part of the warehouse the caller may read, decided by the server from the authentication (never from the request): the whole group for a group administrator, a dealer and the platform administrator, the movements of his companies for a company
 * administrator and those of his points of sale for a place administrator, and the movements of the one point of sale of the key for the server of a point of sale (step MG8). It is the perimeter of the sales (the same `companyId` and `placeId` on the document), and it is always combined with the filters of the request, which can only narrow it.
 *
 * @param scope Scope of the caller.
 * @returns A MongoDB filter on `companyId` and `placeId`.
 */
export const movementsPerimeter = (scope: Scope): Filter<Document> => (scope.kind === 'store' ? { placeId: either(scope.placeId) } : salesPerimeter(scope));

/**
 * The conditions a movement must meet to be listed: the filters of the request. A movement with no valid date is never read (the list is ordered by date). `origin` is the kind of the origin a movement of this backend has, and `legacy`
 * the movements that have none.
 *
 * @param filters The validated filters.
 * @returns The conditions, to be combined with {@link movementsPerimeter}.
 */
export function movementsConditions(filters: MovementFilters): Filter<Document>[] {
  const conditions: Filter<Document>[] = [{ date: { $type: 'date', ...(filters.dateFrom === undefined ? {} : { $gte: filters.dateFrom }), ...(filters.dateTo === undefined ? {} : { $lt: filters.dateTo }) } }];
  if (filters.type !== undefined) {
    conditions.push({ type: filters.type });
  }
  if (filters.ruleId !== undefined) {
    conditions.push({ 'rule.id': filters.ruleId });
  }
  for (const field of ['companyId', 'placeId', 'storageId', 'supplierId'] as const) {
    const id = filters[field];
    if (id !== undefined) {
      conditions.push({ [field]: either(id) });
    }
  }
  if (filters.productId !== undefined) {
    conditions.push({ 'records.product._id': either(filters.productId) });
  }
  if (filters.origin !== undefined) {
    conditions.push(filters.origin === 'legacy' ? { origin: { $exists: false } } : { 'origin.kind': filters.origin });
  }
  if (filters.inventoryId !== undefined) {
    conditions.push({ 'floodCloud.inventory.id': filters.inventoryId });
  }
  return conditions;
}

/**
 * The whole condition of a read: the perimeter of the caller, the filters of the request and, for a page after the first, the position after the cursor (older, or the same instant with a smaller id).
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 * @param after Where the page continues from, `null` for the first page.
 */
export function movementsFilter(scope: Scope, filters: MovementFilters, after: SalesCursor | null): Filter<Document> {
  const conditions = [movementsPerimeter(scope), ...movementsConditions(filters)];
  if (after !== null) {
    conditions.push({ $or: [{ date: { $lt: after.date } }, { date: after.date, _id: { $lt: after.id } }] });
  }
  return { $and: conditions };
}
